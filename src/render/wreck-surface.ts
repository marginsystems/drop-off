import * as THREE from 'three';

// The centre of a sponge may be far from all four vertices of its plank.
// Store a short list per 20 cm cell so the contact follows the actual root
// on small slats, underside faces and across plank boundaries.
export function shadeTimbers(map: THREE.DataTexture, roots: THREE.Vector4[], weeds: THREE.BufferGeometry) {
  const p = weeds.getAttribute('position');
  for (let i = 0; i < p.count; i += 49) {
    const centre = new THREE.Vector3();
    for (let j = i; j < i + 12; j++) centre.add(new THREE.Vector3().fromBufferAttribute(p, j));
    centre.divideScalar(12);
    const length = centre.distanceTo(new THREE.Vector3().fromBufferAttribute(p, i + 48));
    roots.push(new THREE.Vector4(centre.x, centre.y, centre.z, .01 + 1.15 * length));
  }
  const cells = new Map<number, THREE.Vector4[]>();
  let count = 120 * 45 * 75;
  for (const root of roots) {
    const { x, y, z, w: r } = root;
    for (let i = Math.max(0, Math.floor((x + 14 - r) * 5)); i <= Math.min(119, (x + 14 + r) * 5); i++)
      for (let j = Math.max(0, Math.floor((y + 16 - r) * 5)); j <= Math.min(44, (y + 16 + r) * 5); j++)
        for (let k = Math.max(0, Math.floor((z + 20 - r) * 5)); k <= Math.min(74, (z + 20 + r) * 5); k++) {
          const key = i + 120 * (j + 45 * k);
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key)!.push(root);
          count++;
        }
  }
  const height = Math.ceil(count / 1024);
  const data = new Float32Array(height * 1024 * 4);
  let end = 120 * 45 * 75;
  for (const [key, list] of cells) {
    data[4 * key] = end;
    data[4 * key + 1] = list.length;
    for (const root of list) root.toArray(data, 4 * end++);
  }
  map.type = THREE.FloatType;
  map.image = { data, width: 1024, height };
  map.needsUpdate = true;
}

// One frame of reference per hull. The deck and sides retain independent
// grain directions, even on the rounded transition near the bow.
export const wreckSurface = /* glsl */ `
  uniform sampler2D timber, driftSand;
  varying vec4 vPiece;
  uniform highp sampler2D sockets;
  vec4 socketAt(int i) {
    return texelFetch(sockets,ivec2(i%1024,i/1024),0);
  }
  float contact(vec3 p) {
    ivec3 c = ivec3(floor((p+vec3(14.,16.,20.))*5.));
    if (any(lessThan(c,ivec3(0))) || any(greaterThanEqual(c,ivec3(120,45,75)))) return 0.;
    ivec2 range = ivec2(socketAt(c.x+120*(c.y+45*c.z)).xy);
    float shade = 0.;
    for (int j = 0; j < range.y; j++) {
      vec4 r = socketAt(range.x+j);
      vec3 d = (r.xyz-p)/r.w;
      float reach = max(0.,1.-dot(d,d));
      shade = max(shade,reach*reach);
    }
    return shade;
  }
  uniform mat3 planks;
  varying float vSky, vCover;
  varying vec2 vPanel;

  vec3 laidBoards(vec3 p, vec3 w) {
    vec3 q = planks * p;
    vec3 a = pow(abs(planks * w), vec3(5.));
    a /= max(dot(a,vec3(1.)),.001);
    float mid = q.x < 0. ? -7.25 : 16.8;
    float rise = (q.x-mid)*(q.x-mid)*.013;
    // Curved sheer line on the sides. Use a separate projection for
    // transverse pieces to avoid stretching the grain around the ends.
    vec2 deck  = vec2(q.y, q.x) * vec2(.68,.49);
    vec2 side  = vec2(q.z-rise, q.x) * vec2(.59,.50);
    vec2 end   = vec2(q.z,q.y) * vec2(.71,.55);
    return texture2D(timber,deck).rgb*a.z +
           texture2D(timber,side+.362).rgb*a.y +
           texture2D(timber,end+.715).rgb*a.x;
  }
`;

// All colour and relief changes happen before lighting. The film follows
// the three-dimensional wood surface, independent of the asset's UV islands.
export const wreckCoating = /* glsl */ `
  vec3 fibre = laidBoards(vUwWorldPos,wn);
  // The long axis of each slat, gunwale, rung and crossbeam has
  // its own grain. The second pair records edge exposure and root cover.
  vec3 cut = texture2D(timber,vPiece.xy*vec2(1.125,6.)).rgb;
  fibre = mix(fibre,cut,step(.001,vPiece.x));
  // The covers are individually cut boards with their own grain.
  vec2 shutter = vPanel*vec2(.176,.138)+.169+vec2(.13,.18)*(planks*vUwWorldPos).zz*.16;
  fibre = mix(fibre,texture2D(timber,shutter).rgb,step(.002,vPanel.x));
  float grain = dot(fibre,vec3(.24,.66,.10));
  float join = 1.-smoothstep(.009,.048,grain);
  float source = dot(diffuseColor.rgb,vec3(.26,.63,.11));
  vec3 wood = mix(fibre,vec3(grain),.41)*vec3(1.79,1.33,1.02);
  wood *= clamp(.63+1.6*source,.52,1.24);
  vec3 shell = oceanCrust(vUwWorldPos*2.83, wn);
  float chips = dot(shell,vec3(.28,.56,.16));
  float socket = contact(vUwWorldPos);
  float edge = vPiece.z, roots = max(vPiece.w,.71*socket);
  // Flow, light and actual proximity to fronds break up the colonies.
  vec3 q = vUwWorldPos;
  float band = sin(4.1*q.x+2.9*q.z)+cos(7.5*q.y-5.9*q.z)+.62*sin(12.4*q.x-8.7*q.y);
  float weather = .44*crust.g + .31*grit.g + .25*chips;
  float crest = .11*edge+.23*roots+.09*vCover;
  float colony = smoothstep(.31,.51,weather+.044*band+crest+.058*vSky);
  float russet = smoothstep(.165,.43,shell.r+.55*(crust.r-crust.g)+.044*band);
  vec3 growth = mix(vec3(.073,.069,.032),vec3(.16,.071,.032),russet);
  growth *= .18+1.18*grit.g+1.95*chips;
  // Fine carbonate dust settles on upward faces and collects in joints.
  vec3 dust = texture2D(driftSand,q.xz*1.15+.162).rgb;
  float settle = smoothstep(.48,.94,wn.y);
  float silt = settle*smoothstep(.205,.44,.55*dust.g+.62*crust.g+.12*grit.g
                                  +.081*join-.095*edge-.29*roots-.047*band);
  vec3 timberAlbedo = wood*(.59+.85*grit.g+.76*chips);
  timberAlbedo = mix(timberAlbedo,dust*vec3(.83,.82,.77),silt*.86);
  timberAlbedo = mix(timberAlbedo,growth,.06+.82*colony);
  timberAlbedo *= (.73+1.95*grain+.42*grit.g+.47*chips) *
                  (1.-.56*join)*(1.-.52*vCover)*(1.-.32*roots)*(1.-.81*socket);
  // Oxide runoff under the two raised straps and worn wood at the rim.
  float panelMask = step(.002,vPanel.x);
  float strap = abs(abs(vPanel.x-.50)-.32);
  float rust = (1.-smoothstep(.021,.134,strap+.038*(.3-grit.r))) *
               smoothstep(.035,.83,vPanel.y+.26*(grit.g-.24));
  float rim = min(min(vPanel.x,1.-vPanel.x),min(vPanel.y,1.-vPanel.y));
  float worn = 1.-smoothstep(.0,.086,rim+.045*(grit.r-.24));
  vec3 panelWood = timberAlbedo*vec3(.83,.71,.58);
  panelWood *= 1.-vec3(.29,.65,.76)*rust;
  panelWood *= 1.-.44*(1.-smoothstep(.028,.093,strap))*smoothstep(.32,.68,vPanel.y);
  panelWood += vec3(.099,.066,.035)*worn*(.15+grit.r*2.4);
  diffuseColor.rgb = mix(timberAlbedo,panelWood,panelMask);
  // The normal map carries fine slopes. Only broad grooves and raised
  // growth contribute height, to avoid faceted derivatives at grazing angles.
  float relief = .0001*colony - .00022*join + .00012*silt;
`;

// Each shell has a tangent-plane profile. Positive Z identifies the open
// cups, negative Z the valves, and zero is reserved for the ironwork.
export const shellSurface = /* glsl */ `
  float moss = 1.-smoothstep(.12,.3,abs(vProfile.z-.32));
  float radial = length(vProfile.xy);
  float azimuth = atan(vProfile.y,vProfile.x+.00001);
  float ribs = sin(azimuth*19.+2.6*radial);
  float ridges = sin(azimuth*7.+radial*4.);
  float cup = smoothstep(.5,1.,vProfile.z);
  float metal = 1.-abs(vProfile.z);
  float fine = 1.-smoothstep(.05,.41,length(fwidth(vProfile.xy)));
  float rings = sin(radial*56.+ridges*.57+1.43*grit.g);
  float stripe = mix(.24*rings+.16*ridges,.32*ribs+.10*ridges,cup);
  float throat = 1.-cup*(1.-smoothstep(.25,.43,radial));
  float lip = smoothstep(.29,.48,radial)*(1.-smoothstep(.48,.62,radial));
  vec3 chalk = vec3(1.04,.91,.74)*(.68+.41*lip+fine*stripe);
  vec3 oxide = mix(vec3(.15,.14,.14),vec3(1.33,.85,.61),smoothstep(.122,.31,grit.r));
  diffuseColor.rgb *= mix(chalk*throat,oxide,metal)*(.35+2.07*grit.g+.47*crust.g);
  diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.305,.233,.202)*(.17+1.83*grit.r+1.1*crust.g),moss);
  vec3 q = vUwWorldPos*vec3(203.,275.,319.);
  float pitting = sin(q.x+1.2*sin(q.y*1.5+q.z))*sin(q.y+.78*sin(2.54*q.z+q.x));
  float textureWeight = 1.-smoothstep(.62,2.3,length(fwidth(q)));
  diffuseColor.rgb *= 1.+.57*pitting*textureWeight;
  float relief = .00057*pitting*textureWeight+.003*grit.g + (1.-metal)*stripe*fine*.00054;
`;

// The loose cargo still has its own continuous UVs and material masks.
// Keep salt stains and grains at a consistent scale across all three objects.
export const cargoCoating = `
  vec3 arm = vec3(1.,.8,0.);
  #ifdef USE_METALNESSMAP
    arm=texture2D(metalnessMap,vMetalnessMapUv).rgb;
  #elif defined(USE_ROUGHNESSMAP)
    arm=texture2D(roughnessMap,vRoughnessMapUv).rgb;
  #endif
  float hardware = smoothstep(.36,.72,arm.b);
  vec3 film = oceanCrust(vUwWorldPos*1.68,wn);
  float colony = dot(film,vec3(.27,.60,.13));
  float wear = .47*crust.g + .52*grit.g + .36*colony;
  float oxide = smoothstep(.28,.48,wear+.093*arm.g);
  vec3 iron = mix(vec3(.019,.014,.011),vec3(.118,.045,.019),oxide);
  vec3 oak = diffuseColor.rgb * vec3(.99,1.05,1.16);
  oak = mix(oak,vec3(dot(oak,vec3(.21,.67,.12))),.24);
  vec3 finish = mix(oak,iron*.68+.13*diffuseColor.rgb,hardware);
  float scale = smoothstep(.402,.555,wear+.078*(1.-arm.r));
  finish = mix(finish,film*vec3(.86,.73,.59),.025+.43*scale);
  vec3 silt = texture2D(cargoSand,vUwWorldPos.xz*3.61).rgb;
  float settle = smoothstep(.06,.87,wn.y)*smoothstep(.34,.54,wear+.12*(1.-arm.r));
  finish = mix(finish,silt*vec3(1.02,1.03,.97),.275*settle);
  diffuseColor.rgb = finish*(.40+.60*arm.r)*(.64+.72*grit.g+.62*colony);
  float relief = .00061*scale+.0011*colony+.00025*oxide*hardware+.00052*settle;
`;
