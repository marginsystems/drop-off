import { unpack } from './packed-assets.ts';
import { foundationShade } from './beacon-mounts.ts';
import { tableCoral } from './table-coral.ts';
import { CARBONATE, loadCarbonate } from './carbonate.ts';
import { lightSamples, setAccess } from './reef-light.ts';
import { REEF_WATER, COATING, BED_PROFILE, LIMESTONE } from './reef-coating.ts';
import * as THREE from 'three';
import {
  REEF_SHADOW_GLSL,
  SWIMMER_SHADOW_GLSL,
  OCEAN_OPTICS_GLSL,
  type OceanUniforms,
} from '../render/ocean-optics.ts';
import { REEF_BOUNCE_CUSTOM_GLSL, REEF_BOUNCE_UNIFORMS } from '../render/reef-bounce.ts';

// Indexed coral shells from scripts/reef_heads.py. Store the projected texture
// coordinates separately from the weight that fades into the unseen back.
export async function shell(name: string) {
  const response = await fetch('./reef/' + name + '.bin');
  if (!response.ok) throw Error('Could not load the ' + name + ' reef');
  const data = unpack(new Uint8Array(await response.arrayBuffer()));
  const [n, faces] = new Uint32Array(data, 0, 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(data, 8, n * 3), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(data, 8 + 12 * n, n * 2), 2));
  g.setAttribute('coverage', new THREE.BufferAttribute(new Float32Array(data, 8 + 20 * n, n), 1));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(data, 8 + 24 * n, faces * 3), 1));
  return g;
}

export async function livingReef(ocean: OceanUniforms, floor: (x: number, z: number) => number) {
  const loader = new THREE.TextureLoader();
  const grown = async (name: string) => {
    const [mesh, access] = await Promise.all([shell(name + '-grown'), lightSamples(name)]);
    setAccess(mesh, access);
    return mesh;
  };
  const stone = loadCarbonate();
  const [tips, stack, bank, ridge, rampart, flynn, samoa, carbonate] = await Promise.all([
    stone.then((map) => tableCoral(ocean, map)),
    grown('flynn'),
    grown('samoa'),
    grown('shoal'),
    grown('rampart'),
    loader.loadAsync('./reef/flynn.webp'),
    loader.loadAsync('./reef/samoa.webp'),
    stone,
  ]);
  if (tips.canopy.count !== stack.getAttribute('position').count)
    throw Error('Rebuild the table coral for this surface');
  stack.setAttribute('canopy', tips.canopy);
  for (const map of [flynn, samoa]) {
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
  }
  // Filled after rasterizing these meshes into the seafloor contact maps.
  const ground = { value: null as THREE.Texture | null };
  const sand = { value: null as THREE.Texture | null };
  const turf = { value: null as THREE.Texture | null };
  const crag = { value: null as THREE.Texture | null };
  const bump = { value: null as THREE.Texture | null };
  const cavities = { value: null as THREE.Texture | null };
  const material = (crown: boolean) =>
    new THREE.ShaderMaterial({
      defines: crown ? { TABLE_CORAL: 1 } : {},
      uniforms: {
        ...REEF_BOUNCE_UNIFORMS,
        uOceanTime: ocean.uTime,
        uOceanSunDir: ocean.uSunDir,
        animals: ocean.visitors,
        uOceanCamDepth: ocean.uCamDepth,
        uReef: { value: crown ? flynn : samoa },
        uLimestone: { value: samoa },
        carbonate: { value: carbonate },
        turf,
        crag,
        bump,
        cavities,
        sunDepth: ocean.sunDepth,
        ground,
        sand,
      },
      vertexShader: `
      varying vec3 vP, vN, vMap;
      varying float density,openSky;
      #ifdef TABLE_CORAL
        attribute float canopy;
        varying float undergrowth;
      #endif
      attribute float coverage, texelArea, access;
      void main(){
        #ifdef TABLE_CORAL
          undergrowth=canopy;
        #endif
        openSky=access; vP = position; vN = normal; density = texelArea; vMap = vec3(uv,coverage);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
      fragmentShader: `
      ${OCEAN_OPTICS_GLSL}
      ${REEF_BOUNCE_CUSTOM_GLSL}
      ${SWIMMER_SHADOW_GLSL}
      ${REEF_SHADOW_GLSL}
      ${COATING}
      ${LIMESTONE}
      ${foundationShade('b1')}
      ${REEF_WATER}
      ${BED_PROFILE}
      ${CARBONATE}
      varying vec3 vP, vN, vMap;
      varying float density,openSky;
      #ifdef TABLE_CORAL
        varying float undergrowth;
      #endif
      uniform sampler2D uReef, uLimestone, ground, sand,crag,bump;
      // Stone on the side walls needs its own coordinates. Use a three-axis
      // projection of a small rubble patch wherever the original view grazes.
      vec3 encrust(vec2 st) {
        vec2 tile = abs(fract(st*.53)-.5);
        return texture2D(uLimestone,vec2(.54,.032)+tile*vec2(.85,.73)).rgb;
      }
      void main(){
        vec3 normal = normalize(vN);
        vec3 ray = vP - cameraPosition;
        float range = length(ray);
        vec3 albedo = texture2D(uReef, vMap.xy).rgb;
        // Keep the blend continuous across shared edges. The patch
        // density also penalises projections stretched on steep faces.
        vec3 axis=abs(normal);
        vec3 p=vP+.006*sin(6.1*vP.yzx+sin(vP.zxy*7.8));
        vec3 w=pow(axis,vec3(3.));
        w/=dot(w,vec3(1.));
        vec3 grit=encrust(p.zy)*w.x+encrust(p.xz)*w.y+encrust(p.xy)*w.z;
        vec3 uneven = oceanCrust(vP*.86,axis);
        // Use the scan's metre-scale normals for fresh breaks and pits.
        // The image projection can only supply pigment where the chart is
        // well conditioned along both tangents of the real surface.
        vec3 st=rockChart(vP);
        vec3 lime=texture2D(crag,st.zy).rgb*w.x+texture2D(crag,st.xz).rgb*w.y+texture2D(crag,st.xy).rgb*w.z;
        vec2 a=texture2D(bump,st.zy).rg*2.-1.;
        vec2 b=texture2D(bump,st.xz).rg*2.-1.;
        vec2 c=texture2D(bump,st.xy).rg*2.-1.;
        vec3 grainN=vec3(0.,a.yx)*w.x+vec3(b.x,0.,b.y)*w.y+vec3(c,0.)*w.z;
        vec3 r=vP*3.19+st*.46;
        vec3 mottling=texture2D(crag,r.zy).rgb*w.x+texture2D(crag,r.xz).rgb*w.y+texture2D(crag,r.xy).rgb*w.z;
        float algal=smoothstep(.06,.22,uneven.g*.6+grit.g*.29+mottling.g*.31);
        vec3 stain=mix(vec3(.123,.091,.089),vec3(.31,.36,.253),algal);
        vec3 pigment=mix(stain,uneven*.88+grit*.23,.42);
        float variation=clamp(.085+lime.g*1.39+mottling.g*1.46,.17,1.76);
        vec3 rock=(pigment*.71+lime*.27)*variation;
        rock*=mix(vec3(.48,.52,.57),vec3(.85,.79,.67),smoothstep(.13,.36,lime.g+.13*uneven.g));
        float purple=smoothstep(.058,.14,uneven.r-.85*uneven.g+.098*(mottling.g-.21));
        float moss=smoothstep(.06,.20,uneven.g+.19*grit.g-.45*uneven.r);
        rock=mix(rock,rock*vec3(1.59,.55,1.22)+.048*uneven,.52*purple);
        rock*=mix(vec3(.61,.74,.87),vec3(.52,.72,.49),moss*.45);
        rock*=.36+1.69*grit.g+.78*mottling.g;
        #ifndef TABLE_CORAL
          // Porous carbonate rubble beneath the living canopy. Use smaller
          // patches of the source material on slopes that carry no good UVs.
          vec3 rubble=oceanCrust(vP*2.89+vec3(1.81,-.6,.9),axis);
          float pits=dot(rubble,vec3(.27,.61,.12));
          float ridge=smoothstep(.032,.27,pits+.17*mottling.g);
          vec3 calcium=mix(vec3(.031,.030,.028),vec3(.33,.29,.22),ridge);
          vec3 shell=mix(rubble,calcium,.43)*(.28+1.41*lime.g+1.2*mottling.g);
          rock=mix(rock,shell,.58);
        #endif
        float accessLight=.19+.81*pow(openSky,3.);
        float shade=reefSun(vP,normal)*movingShade(vP);
        float diffuse=max(dot(normal,uOceanSunDir),0.);
        vec3 facets=normalize(normal+1.28*(grainN-normal*dot(grainN,normal)));
        vec3 slope;
        vec4 strata=carbonateLayers(vP,slope);
        float detail=1.-smoothstep(.23,3.18,range);
        vec3 mineral=carbonatePigment(strata,lime);
        // Keep the broad colour of natural reef growth. Rebuild its structure
        // from the solid where the photograph loses resolution.
        float blend=.82*detail;
        rock=mix(rock,mineral*(.23+.60*lime.g+.76*uneven.g+.72*grit.g),blend);
        float mapped=1.;
        #ifdef TABLE_CORAL
          vec3 crust = texture2D(uReef, vMap.xy, 2.2).rgb;
          float coverage = smoothstep(.04,.87,vMap.z)*smoothstep(.03,.19,vMap.y);
          float blue = smoothstep(.055,.16,albedo.b-albedo.r)*(1.-smoothstep(.02,.10,albedo.r));
          coverage *= 1.-.76*blue;
          coverage *= mix(.025,1.,smoothstep(.003,.017,density));
          vec3 slab=texture2D(uReef,vec2(.343,.381)+.34*abs(fract(p.xy*.486+p.z*.155)-.5)).rgb*w.z
            +texture2D(uReef,vec2(.35,.38)+.43*abs(fract(p.xz*.47)-.5)).rgb*w.y
            +texture2D(uReef,vec2(.40,.34)+.40*abs(fract(p.zy*.58)-.5)).rgb*w.x;
          vec3 underside=(rock*.57+slab*vec3(.36,.29,.27))*(.56+.43*max(0.,normal.y)+.14*normal.y);
          // Break up pigment on a heavily foreshortened patch with calcified
          // buds. Use the intrinsic chart scale so this holds around the rock.
          float worn=1.-smoothstep(.006,.016,density);
          float old=clamp(.16+.87*strata.g+.86*strata.b,.24,1.49);
          float luma=dot(albedo,vec3(.26,.63,.11));
          vec3 buds=mix(albedo,vec3(luma)*vec3(1.11,.96,.76),.57)*old;
          albedo=mix(albedo,buds,.34*detail+.44*worn);
          // Fractures and accretions break up the edges of large patches.
          // This depends on the rock texture and the local chart only.
          float fracture=clamp(.38+strata.r+.56*strata.g,.55,1.41);
          coverage=smoothstep(0.,1.,coverage*fracture);
          mapped=coverage;
          albedo = mix(underside,albedo*vec3(1.04,.95,.79),coverage);
        #else
          albedo *= vec3(1.18,1.,.89);
          float t = smoothstep(.08,.93,vMap.z)*smoothstep(.0009,.0045,density);
          t *= .98;
          // On sloping heads an enlarged patch of the source chart loses
          // the scale of the polyps. Fade to the solid crust before that point.
          float wellMapped=smoothstep(.0065,.015,density);
          mapped=t*wellMapped*smoothstep(.29,.79,normal.y);
          vec3 chips=mix(rock,rubble*(.37+1.13*lime.g+.84*mottling.g),.37);
          chips*=clamp(.24+1.36*strata.g+.48*strata.r+.57*mottling.g,.37,1.46);
          albedo = mix(chips,albedo,mapped);
          albedo *= .78+.37*sqrt(max(0.,normal.y));
        #endif
        // Crustose algae creep across both the photographed face and
        // limestone below the lip. Use the same solid for their relief.
        vec3 cups=corallites(vP+.002*strata.rgb,normal,strata,slope);
        vec3 microN=carbonateNormal(normal,slope);
        float patina=clamp(-.02+1.16*strata.b+1.01*strata.a,.28,1.52);
        albedo*=mix(1.,patina,.79*detail);
        albedo=mix(albedo,albedo*.48+rock*.57,detail*.52);
        facets=normalize(mix(facets,microN,.90*detail));
        #ifdef TABLE_CORAL
          vec3 tint=albedo*vec3(.93,.96,.88);
          float macro=1.-smoothstep(.54,1.87,range);
          vec3 tissue=(.42*tint+.11*uneven+.55*rock)*(.26+1.49*strata.g);
          albedo=mix(albedo,tissue,macro*.89);
        #endif
        // The photographs already include indirect lighting. Modulate the
        // direct component as sunlight moves across the actual surface.
        float faceSun = max(dot(normal,uOceanSunDir),0.);
        float cupLight=max(0.,dot(microN,uOceanSunDir));
        float focus = surfaceLight(sunFootprint(vP,uOceanSunDir),uOceanTime);
        vec3 light = vec3(.78+.28*faceSun+.23*focus) +
            computeOpticalCaustics(vP,normal,uOceanSunDir,uOceanTime,.81);
        // Balance the strobe-lit tips against the surrounding blue skylight.
        float grey = dot(albedo,vec3(.25,.64,.11));
        albedo = mix(vec3(grey),albedo,.90);
        vec3 lit = pow(albedo,vec3(1.12))*light*1.04*(.39+.61*movingShade(vP));
        lit*=1.+.63*detail*(cupLight-faceSun);
        float exposure=max(dot(facets,uOceanSunDir),0.);
        float lightIn = .26+.10*normal.y+1.06*exposure*shade*(.55+.67*focus);
        lightIn += .29*shade*computeOpticalCaustics(vP,facets,uOceanSunDir,uOceanTime,1.).g;
        float coverageMask=smoothstep(.04,.28,grit.g+.11*mottling.g-.18*uneven.r);
        vec3 polyp=uneven*vec3(.41,.59,.39)+rock*.28;
        vec3 diffuseLit=mix(albedo,polyp,.51*coverageMask*(1.-.81*detail))*lightIn*accessLight;
        diffuseLit*=clamp(.16+.79*strata.r+.97*strata.g,.29,1.59);
        diffuseLit*=1.+.51*(cupLight-diffuse);
        lit=mix(diffuseLit*vec3(.83,1.,1.04),lit*(.67+.33*accessLight)*(.82+.18*shade),mapped);
        #ifndef TABLE_CORAL
          float surfaceTone=clamp(.54+2.73*pits,.49,1.4);
          lit*=mix(1.,surfaceTone,(.87-.48*mapped)*(1.-.83*detail));
          lit*=1.+.29*shade*(cupLight-diffuse);
        #endif
        #ifdef TABLE_CORAL
          // Let light fall off between the actual stems and fissures.
          float sheltered=1.-pow(undergrowth,3.);
          vec3 root=mix(vec3(.235,.149,.12),vec3(.079,.066,.047),strata.r);
          vec3 shell=mix(rock,root,sheltered)*vec3(.87,1.13,1.1);
          float gum=smoothstep(.24,.53,.6*uneven.r+.33*strata.r+.21*strata.g);
          shell*=mix(vec3(.64,.93,.71),vec3(1.07,.89,1.13),gum);
          // Keep the colony's pigment as the sub-centimetre surface resolves.
          // Limit brightness from the baked sunlight on the original chart.
          float energy=dot(crust,vec3(.25,.64,.11));
          vec3 patches=mix(vec3(energy),crust,.86)*vec3(1.17,1.,.86)*(.52+.21/(.14+energy));
          float green=smoothstep(.01,.081,crust.g-max(crust.r,crust.b));
          float coat=(.39+.42*green)*mapped*(1.-sheltered)*smoothstep(-.34,.08,normal.y);
          shell=mix(shell,patches,coat);
          float ridges=clamp(-.36+1.2*strata.g+1.14*strata.b+.53*strata.r,.14,1.78);
          vec3 skin=shell*ridges*cups*lightIn*accessLight;
          skin+=shell*vec3(.038,.069,.092)*(.49+.51*strata.g);
          skin*=vec3(.76,.89,1.08);
          lit=mix(lit,skin,max((.56+.3*detail)*detail,.94*sheltered));
          lit*=.088+.912*pow(undergrowth,3.5);
        #else
          lit*=mix(vec3(1.),cups*(.11+.93*strata.g+.77*strata.b),detail*.84);
        #endif
        // Let the scan supply centimetre relief where the colour chart
        // runs out of resolution. Keep patches of pigment on the same skin.
        vec2 arm=exposureMap(st,w);
        vec3 substrate=encrustedStone(lime,mottling,uneven,strata,arm,1.-.64*smoothstep(14.,37.,-vP.y));
        vec3 abrasion=carbonateNormal(normal,.83*slope-grainN*1.46);
        float noon=max(0.,dot(abrasion,uOceanSunDir));
        float wash=.29+.125*abrasion.y+.98*noon*shade*(.52+.72*focus);
        vec3 crustLight=substrate*wash*(.27+.73*openSky*openSky);
        crustLight*=cups*clamp(.38+.67*strata.g+.58*strata.b,.37,1.33);
        #ifdef TABLE_CORAL
          float colony=clamp(.34+.31*green+.19*mapped,.31,.81);
          vec3 dye=clamp(patches/(energy+.069),vec3(.42),vec3(1.71));
          crustLight*=mix(vec3(1.),dye,colony);
          crustLight*=.11+.89*pow(undergrowth,3.);
          float resolve=(1.-smoothstep(.67,2.44,range))*(.89-.31*green);
          lit=mix(lit,crustLight,resolve);
        #else
          float resolve=(.85-.73*mapped)*(.30+.70*detail);
          lit=mix(lit,crustLight,resolve);
        #endif
        float glint=max(0.,dot(microN,normalize(uOceanSunDir-ray/range)));
        lit+=vec3(.019,.025,.023)*pow(glint,16.)*shade*accessLight*cupLight;
        lit += vec3(.0006,.003,.0045);
        float closeup=(1.-smoothstep(1.1,2.8,range));
        float micro=texture2D(sand,p.zy*4.31).g*w.x+texture2D(sand,p.xz*4.31).g*w.y+texture2D(sand,p.xy*4.31).g*w.z;
        lit*=1.+closeup*(.55*(rock.r-.2)+.77*(micro-.31));
        vec2 atlas=(vP.xz+vec2(48.,56.))/96.;
        vec4 bed=texture2D(ground,atlas);
        float height=vP.y+bedProfile(ground,atlas).y;
        float shelf=1.-smoothstep(.455,.495,max(abs(atlas.x-.5),abs(atlas.y-.5)));
        vec3 grain=texture2D(sand,vP.xz*.69).rgb;
        float skirt=1.-smoothstep(.003,.04+.12*grain.r+.15*rock.g,height);
        lit *= mix(1.,.51+.49*smoothstep(.01,.25,height),shelf);
        lit = mix(lit,grain*(vec3(.048,.091,.105)+bed.a*.68),shelf*skirt);
        lit += sampleReefBounce(vP,normal,facets,albedo)*(.72+.28*accessLight);
        gl_FragColor=vec4(reefWater(lit*seatShade(vP),ray,range),1.);
      }`,
    });
  const group = new THREE.Group();
  const plates = material(true),
    branches = material(false);
  function place(geom: THREE.BufferGeometry, mat: THREE.ShaderMaterial) {
    // Weight the shared vertices by physical area. A per-face derivative
    // switches materials along every triangle edge on steep shoulders.
    const idx = geom.index!.array,
      p = geom.getAttribute('position'),
      uv = geom.getAttribute('uv');
    const density = new Float32Array(p.count),
      area = new Float32Array(p.count);
    const a = new THREE.Vector3(),
      b = new THREE.Vector3(),
      c = new THREE.Vector3();
    for (let j = 0; j < idx.length; j += 3) {
      const i = idx[j],
        k = idx[j + 1],
        l = idx[j + 2];
      a.fromBufferAttribute(p, i);
      b.fromBufferAttribute(p, k);
      c.fromBufferAttribute(p, l);
      b.sub(a);
      c.sub(a);
      const du = uv.getX(k) - uv.getX(i),
        dv = uv.getY(k) - uv.getY(i);
      const su = uv.getX(l) - uv.getX(i),
        sv = uv.getY(l) - uv.getY(i);
      const trace =
        (du * du + dv * dv) * c.lengthSq() +
        (su * su + sv * sv) * b.lengthSq() -
        2 * b.dot(c) * (du * su + dv * sv);
      const size = b.cross(c).length();
      const patch = Math.min(
        size * 0.06,
        Math.abs(
          (uv.getX(k) - uv.getX(i)) * (uv.getY(l) - uv.getY(i)) -
            (uv.getX(l) - uv.getX(i)) * (uv.getY(k) - uv.getY(i)),
        ),
      );
      // Index distortion with the ratio of principal texture stretches.
      const ratio = (2 * size * patch) / Math.max(trace, 1e-14);
      const weight = THREE.MathUtils.smoothstep(ratio, 0.19, 0.64);
      for (let q = j; q < j + 3; q++) {
        density[idx[q]] += Math.min(size * 0.016, patch) * weight;
        area[idx[q]] += size;
      }
    }
    for (let j = 0; j < p.count; j++) density[j] /= Math.max(1e-10, area[j]);
    geom.setAttribute('texelArea', new THREE.BufferAttribute(density, 1));
    geom.computeVertexNormals();
    const m = new THREE.Mesh(geom, mat);
    m.name = 'Coral_Bommie';
    group.add(m);
  }
  // Fair the ridges left by the depth samples without flattening the
  // branch gaps. Vertices are shared across the entire closed shell.
  function weather(mesh: THREE.BufferGeometry, weights: number[], cap: number) {
    const points = mesh.getAttribute('position'),
      triangles = mesh.index!.array;
    const means = new Float32Array(points.count * 3),
      degree = new Uint16Array(points.count);
    for (const weight of weights) {
      means.fill(0);
      degree.fill(0);
      for (let j = 0; j < triangles.length; j += 3) {
        for (let t = 0; t < 3; t++) {
          const a = triangles[j + t],
            b = triangles[j + ((t + 1) % 3)];
          means[3 * a] += points.getX(b);
          means[3 * a + 1] += points.getY(b);
          means[3 * a + 2] += points.getZ(b);
          degree[a]++;
        }
      }
      for (let i = 0; i < points.count; i++) {
        if (!degree[i]) continue;
        const knuckle =
          mesh === stack
            ? 1
            : THREE.MathUtils.smoothstep(
                Math.hypot(
                  means[3 * i] / degree[i] - points.getX(i),
                  means[3 * i + 1] / degree[i] - points.getY(i),
                  means[3 * i + 2] / degree[i] - points.getZ(i),
                ),
                0.005,
                0.031,
              );
        if (!knuckle) continue;
        for (let k = 0; k < 3; k++) {
          const n = i * 3 + k;
          points.array[n] +=
            weight * knuckle * THREE.MathUtils.clamp(means[n] / degree[i] - points.array[n], -cap, cap);
        }
      }
    }
  }
  weather(stack, [0.37, 0.32, -0.16], 0.021);
  weather(rampart, [0.44, 0.36, 0.29], 0.073);
  weather(ridge, [0.64, 0.63, 0.61, 0.51, 0.47], 0.046);
  place(stack.rotateY(-0.635).translate(-8.28, -5.994, 6.25), plates);
  rampart.rotateY(0.349).translate(-8.28, -5.94, 6.25);
  const pos = rampart.getAttribute('position');
  const map = rampart.getAttribute('coverage');
  for (let i = 0; i < pos.count; i++) {
    const w = THREE.MathUtils.smoothstep(map.getX(i), 0.0, 0.63);
    pos.setY(i, THREE.MathUtils.lerp(floor(pos.getX(i), pos.getZ(i)) - 0.26, pos.getY(i), w));
  }
  rampart.userData.heightField = true;
  place(rampart, branches);
  // The apron follows the local bed right out to its buried edge.
  for (const [x, z, yaw, sx, sz, height, seat] of [
    [-6.92, 3.24, 1.64, 1.46, 1.23, 1.22, 0.02],
    [-8.02, -1.41, -0.32, 1.91, 1.49, 1.32, 0.035],
    [-12.84, -6.16, -0.34, 2.41, 2.36, 3.58, 0.07],
    [-15.51, -5.34, 2.45, 2.24, 2.76, 3.29, 0.04],
    [-7.26, -8.29, 2.35, 2.53, 1.38, 1.52, 0.03],
    [-11.02, -9.46, -0.29, 2.89, 2.04, 2.62, 0.06],
  ]) {
    const g = (z > 2 ? bank : ridge).clone().scale(sx, height, sz).rotateY(yaw).translate(x, seat, z);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + floor(p.getX(i), p.getZ(i)));
    // These open aprons terminate below the seabed. The occlusion grid
    // excludes boundary cells, cavities and folds in the upper surface.
    g.userData.heightField = true;
    place(g, branches);
  }
  return { group, tips: tips.mesh, ground, sand, samoa, turf, crag, bump, cavities, carbonate };
}
