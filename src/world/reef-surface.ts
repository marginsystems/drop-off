import { foundationShade } from './beacon-mounts.ts';
import { CARBONATE } from './carbonate.ts';
import { COATING, BED_PROFILE, LIMESTONE } from './reef-coating.ts';
import * as THREE from 'three';
import { REEF_SHADOW_GLSL, SWIMMER_SHADOW_GLSL, OCEAN_OPTICS_GLSL, type OceanUniforms } from '../render/ocean-optics.ts';
import { REEF_BOUNCE_CUSTOM_GLSL, REEF_BOUNCE_UNIFORMS } from '../render/reef-bounce.ts';

export function reefSurface(
  uniforms: OceanUniforms,
  contact: THREE.Texture,
  sand: THREE.Texture,
  sandNormal: THREE.Texture,
  stone: THREE.Texture,
  stoneNormal: THREE.Texture,
  stoneArm: THREE.Texture,
  lightmap: THREE.Texture,
  turf: THREE.Texture,
  carbonate: THREE.Data3DTexture,
  kind: 'sand' | 'stone' | 'gravel' | 'drum',
) {
  for (const t of [sand, sandNormal, stone, stoneNormal, stoneArm]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
  }
  sand.colorSpace = stone.colorSpace = THREE.SRGBColorSpace;
  return new THREE.ShaderMaterial({
    defines: { [kind.toUpperCase()]: 1 },
    uniforms: {
      ...REEF_BOUNCE_UNIFORMS,
      uOceanTime: uniforms.uTime,
      uOceanSunDir: uniforms.uSunDir,
      animals: uniforms.visitors,
      uOceanCamDepth: uniforms.uCamDepth,
      sunDepth: uniforms.sunDepth,
      ground: { value: contact },
      smallShade: { value: null },
      shadeOrigin: { value: new THREE.Vector2() },
      turf: { value: turf },
      coast: { value: sand },
      grain: { value: sandNormal },
      limestone: { value: stone },
      relief: { value: stoneNormal },
      cavities: { value: stoneArm },
      carbonate: { value: carbonate },
      baked: { value: lightmap },
    },
    vertexShader: `
    #ifdef STONE
      attribute float sunlit,access;
    #endif
    varying vec3 point,norm,tint;
    varying float sun,skyVisibility;
    void main(){
      vec4 p=vec4(position,1.);
      vec3 n=normal;
      tint=vec3(1.); sun=1.; skyVisibility=1.;
      #ifdef STONE
        sun=sunlit; skyVisibility=access;
      #endif
      #ifdef USE_INSTANCING
        p=instanceMatrix*p;
        n=transpose(inverse(mat3(instanceMatrix)))*n;
        tint=instanceColor;
      #endif
      norm=normalize(mat3(modelMatrix)*n);
      point=(modelMatrix*p).xyz;
      gl_Position=projectionMatrix*viewMatrix*vec4(point,1.);
    }`,
    fragmentShader: `
    varying vec3 point,norm,tint;
    varying float sun,skyVisibility;
    ${REEF_RADIANCE}
    void main(){
      gl_FragColor=vec4(reefRadiance(point,norm),1.);
    }`,
  });
}

// The same texels, wet minerals, ripples and illumination reach the lower
// centimetres of the coral. This is evaluated in world space on either mesh.
export const REEF_RADIANCE = `
    #if defined(SAND) || defined(STONE)
      ${foundationShade('b2','b4','b5')}
    #endif
    uniform highp sampler2D ground;
    uniform sampler2D coast, grain, limestone, relief, baked;
    #ifdef SAND
      uniform sampler2D smallShade;
      uniform vec2 shadeOrigin;
    #endif
    ${CARBONATE}
      ${OCEAN_OPTICS_GLSL}
      ${REEF_BOUNCE_CUSTOM_GLSL}
      ${SWIMMER_SHADOW_GLSL}
    #ifdef DRUM
      ${REEF_SHADOW_GLSL}
    #endif
    ${COATING}
    ${LIMESTONE}
      ${BED_PROFILE}
    float hash(vec2 p){
      vec3 q=fract(p.xyx*vec3(.1031,.1023,.0973));
      q+=dot(q,q.yzx+33.33);
      return fract((q.x+q.y)*q.z);
    }
    float field(vec2 p){
      vec2 i=floor(p),f=fract(p);
      f=f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
    }
    vec3 tri(sampler2D tex,vec3 p,vec3 w){
      return texture2D(tex,p.zy).rgb*w.x+texture2D(tex,p.xz).rgb*w.y+texture2D(tex,p.xy).rgb*w.z;
    }
    vec3 rockRelief(vec3 p,vec3 w){
      vec2 x=texture2D(relief,p.zy).rg*2.-1.;
      vec2 y=texture2D(relief,p.xz).rg*2.-1.;
      vec2 z=texture2D(relief,p.xy).rg*2.-1.;
      return vec3(0.,x.y,x.x)*w.x+vec3(y.x,0.,y.y)*w.y+vec3(z,0.)*w.z;
    }
    vec3 reefRadiance(vec3 point, vec3 norm){
      vec2 p=point.xz;
      vec3 n=normalize(norm);
      vec2 atlas=(p+vec2(48.,56.))/96.;
      float shelf=1.-smoothstep(.455,.495,max(abs(atlas.x-.5),abs(atlas.y-.5)));
      vec4 bed=texture2D(ground,atlas);
      float above=point.y+dot(bed.rg,vec2(256.,1.))*255./1024.;
      float foot=bed.b*shelf;
      vec3 old=texture2D(baked,vec2(.02+.96*(p.x+44.)/88.,.98-.96*(p.y+52.)/78.)).rgb;
      float sunlight=mix(smoothstep(.06,.7,old.r),bed.a,shelf);
      float ao=mix(.5+.5*old.g,1.-.83*foot,shelf);
      float dist=distance(point,cameraPosition);
      float near=1.-smoothstep(5.,15.,dist);
      vec2 q=p+point.y*vec2(.53,-.79);
      float patchiness=field(q*1.17)*.58+field(q*4.7)*.29+field(q*18.)*.13;
      vec2 uv=p*.69;
      vec3 sand=mix(texture2D(coast,uv).rgb,texture2D(coast,p.yx*.185+.37).rgb,.28)*vec3(1.42,1.37,1.28);
      vec2 sandN=texture2D(grain,uv).rg*2.-1.;
      // Fine grains stay anchored to the slope as the diver passes.
      vec2 grit = mat2(.8,-.6,.6,.8)*p*6.13;
      vec2 rough = texture2D(grain,grit).rg*2.-1.;
      float fleck=texture2D(coast,grit).g;
      sandN+=.45*rough;
      sand*=.89+.56*fleck;
      float ripple=dot(p,vec2(8.8,19.5))+1.8*sin(p.x*2.2+p.y)+.55*sin(p.y*4.1-p.x*5.7);
      float ridge=near*(1.-foot)*(.63+.35*cos(p.x*1.7-p.y*.95));
      sandN+=vec2(.071,.191)*(sin(ripple)+.35*sin(2.*ripple-.87))*ridge;
      float sediment=.56*field(p*.29)+.29*field(p*1.12)+.15*field(p*.82+4.);
      sand*=.77+.137*ridge*cos(ripple)-.31*foot+.14*(patchiness-.5)+.37*sediment;
      sand=mix(sand,sand*vec3(.77,.78,.65),smoothstep(.58,.79,sediment));
      // Keep the same mineral fragments, slope, and grain on both sides of
      // the bed line. Projecting the bed normal upwards also shades the lip.
      vec3 bedN=n;
      #ifndef SAND
        if(above<.13 && shelf>0.){
          vec3 profile = bedProfile(ground,atlas);
          above = point.y + profile.y;
          bedN=normalize(vec3(profile.x,96./float(textureSize(ground,0).x),profile.z));
        }
      #endif
      vec3 albedo=sand;
      float rock=0.;
      vec3 N=normalize(bedN+vec3(sandN.x,0.,sandN.y));
      #ifndef GRAVEL
        float shelfLife=field(p*.32+field(q*1.34)*.55)*.69+patchiness*.31;
        float escarpment=smoothstep(.21,.47,1.-bedN.y+.138*smoothstep(10.,20.,-point.y));
        float pocket=smoothstep(.46,.68,shelfLife+.21*foot+.13*(1.-bedN.y));
        float apron=smoothstep(.09,.62,foot+.34*(shelfLife-.5));
        rock=max(escarpment,max(pocket*.89,apron*.84));
        rock*=1.-.87*smoothstep(37.,47.,-point.y)*smoothstep(.68,.95,bedN.y);
      #endif
        vec2 chips=p*1.85+vec2(.21,.17);
        float rubble=smoothstep(.03,.66,foot+patchiness*.47-.25);
        vec3 fragments=texture2D(limestone,chips).rgb;
        albedo=mix(sand,fragments*vec3(.81,.64,.54),rubble*.56);
        N=normalize(N+vec3(texture2D(relief,chips).r*2.-1.,0.,texture2D(relief,chips).g*2.-1.)*rubble*.74);
      #ifdef STONE
        float silt=field(q*16.)*.6+field(q*48.)*.4;
        float crest=.033+.064*patchiness+.054*silt;
        crest*=.75+.38*max(n.y,0.);
        // Height alone cannot describe an overhang. On steep walls the
        // bed above belongs to another ledge. Project from the rock face.
        float settling=smoothstep(.19,.74,bedN.y)*smoothstep(-.34,.35,n.y);
        float contact=shelf*settling*(1.-smoothstep(.01,.09,-above));
        float exposed=mix(1.,smoothstep(.003,crest,max(0.,above)*(.53+1.07*silt)),contact);
        // Carry the same sediment coverage and slope through the joint.
        // Let the normals, light and surface change together.
        rock=mix(rock,1.,exposed);
        n=mix(bedN,n,exposed);
        n=normalize(n+vec3(0.,.0001,0.));
        sunlight=mix(sunlight,sun,exposed);
        ao=mix(ao,1.-.49*settling*(1.-smoothstep(0.,.35,abs(above))),shelf*exposed);
        sunlight*=mix(1.,.56+.44*smoothstep(.02,.18,abs(above)),shelf*settling*exposed);
        ao=mix(ao,1.,1.-shelf);
      #endif
      #ifdef GRAVEL
        rock=smoothstep(.0008,.012,above);
        sunlight*=1.-.13*rock;
        ao*=1.-.32*rock;
      #endif
      #ifdef DRUM
        // Carry the exact bed grain and light up the buried side of the rim.
        float bare=smoothstep(.003,.006+.023*patchiness+.021*fleck,max(0.,above));
        rock=mix(rock,1.,bare);
        n=normalize(mix(bedN,n,bare));
        sunlight=mix(sunlight,reefSun(point,n),bare);
        ao=mix(ao,.19+.79*smoothstep(.012,.24,above),bare);
        sunlight*=mix(1.,.41+.42*smoothstep(.012,.19,above),bare);
      #endif
      if(rock>.001){
        vec3 weights=pow(abs(n),vec3(4.));
        weights/=dot(weights,vec3(1.));
        vec3 st=rockChart(point);
        vec3 crag=tri(limestone,st,weights);
        vec3 bump=rockRelief(st,weights);
        vec3 fine=tri(limestone,point*3.19+st*.46,weights);
        float crust=clamp(2.7*fine.g+.22,.32,1.47);
        vec3 mineral=mix(vec3(.124,.107,.097),vec3(.57,.56,.53),patchiness);
        vec3 stone=crag*mineral*crust;
        float algae=smoothstep(.44,.73,patchiness+.19*n.y-.61*crag.g+.35*fine.r);
        float rose=smoothstep(.65,.79,field(q*4.6+.67)*.46+field(q*15.5)*.27+.4*fine.g+.28*field(q*44.6));
        stone=mix(stone,stone*vec3(.52,.68,.36)+vec3(.006,.013,.005),algae*.61);
        stone=mix(stone,vec3(.14,.042,.062)*(.20+1.4*fine.g),rose*.52);
        stone+=vec3(.18,.15,.11)*smoothstep(.33,.69,fine.g)*smoothstep(.32,.72,patchiness);
        #ifdef GRAVEL
          vec3 mottled=tri(limestone,point*14.8,weights);
          stone=tint*(.22+.69*crag.g+.71*fine.g+.81*mottled.g);
          stone=mix(stone,vec3(.139,.124,.081)*(.63+2.*mottled.g),.35);
          stone*=.76+.24*smoothstep(.002,.024,above);
          sunlight=mix(sunlight,.27+.73*sunlight,.7*rock);
        #endif
        vec3 slope;
        vec4 strata=carbonateLayers(point,slope);
        #ifndef GRAVEL
          vec3 reef=oceanCrust(point*1.75,n);
          float live=1.-smoothstep(14.,37.,-point.y);
          vec2 arm=exposureMap(st,weights);
          vec3 base=encrustedStone(crag,fine,reef,strata,arm,.36+.64*live);
          float patches=smoothstep(.32,.62,patchiness+.14*n.y+.13*fine.g);
          vec3 tint=clamp(reef/(.065+dot(reef,vec3(.25,.61,.14))),vec3(.36),vec3(1.6));
          base*=mix(vec3(1.),tint,(.28+.47*patches)*live);
          stone=mix(stone*.77,base,.82);
          #ifdef STONE
            float deposit=(1.-smoothstep(.022,.18,max(above,.0)))*contact;
            float dust=deposit*smoothstep(.25,.75,silt+.14*n.y);
            stone=mix(stone,sand*.63,dust*.75);
          #endif
        #endif
        stone*=clamp(.22+.78*strata.g+.57*strata.b+.27*strata.a,.36,1.59);
        vec3 Nr=carbonateNormal(n,.76*slope-bump*1.36);
        #ifdef DRUM
          // Mottled oxide, exposed dark iron and patches of calcareous
          // growth. Sample the sides and end caps at the same scale.
          vec3 biofilm=oceanCrust(point*4.6,n);
          float pits=tri(limestone,point*19.8,weights).g;
          float deposit=.31*strata.r+.49*strata.g+.20*strata.b;
          float rust=smoothstep(.639,.77,deposit+.11*strata.a-.074*algae);
          float chalk=smoothstep(.47,.63,.51*strata.b+.23*strata.g+.23*strata.r+.27*pits);
          vec3 crusted=mix(vec3(.061,.043,.032),vec3(.21,.165,.125),chalk);
          crusted*=mix(vec3(1.),vec3(.46,.62,.42),algae*.42);
          vec3 skin=mix(crusted,vec3(.35,.065,.009),rust);
          skin*=clamp(.16+1.06*pits+.45*strata.a+1.14*biofilm.g+.34*strata.b,.38,1.78);
          skin*=.54+.41*smoothstep(-.13,.64,n.y)+.17*strata.r;
          float damp=1.-smoothstep(.009,.091,max(0.,above)+.024*(strata.a-.5));
          skin=mix(skin,sand*.19,.51*damp);
          stone=mix(stone,skin,bare);
          Nr=normalize(mix(Nr,n,.26));
        #endif
        N=normalize(mix(N,Nr,rock));
        albedo=mix(albedo,stone,rock);
      }
      float shelter=1.;
      #ifdef STONE
        shelter=mix(1.,.34+.66*skyVisibility*skyVisibility,exposed);
      #endif
      ao*=shelter;
      sunlight*=movingShade(point)*(.67+.33*shelter);
      #ifdef SAND
        vec2 local = point.xz - shadeOrigin;
        if (max(abs(local.x),abs(local.y)) < .5) {
          vec2 shade = texture2D(smallShade, local + .5).rg;
          ao *= 1.-.82*shade.r;
          sunlight *= 1.-.94*shade.g;
        }
      #endif
      #ifdef STONE
        // Skylight scattered off the surrounding sand fills recessed faces.
        float bounce=(1.-smoothstep(.04,.24,abs(above)))*shelf*exposed;
        ao+=.31*bounce*(1.-ao);
      #endif
      #if defined(SAND) || defined(STONE)
        float shade=seatShade(point);
        ao*=shade;
        sunlight*=shade;
      #endif
      float facing=max(dot(N,uOceanSunDir),0.);
      vec3 sunbeam=vec3(1.24,1.48,1.42)*facing*sunlight*(.49+.85*surfaceLight(sunFootprint(point,uOceanSunDir),uOceanTime));
      vec3 fill=mix(vec3(.052,.095,.112),vec3(.119,.298,.346),.5+.5*N.y);
      #ifdef STONE
        fill+=vec3(.043,.050,.041)*bounce;
      #endif
      vec3 halfVec=normalize(normalize(cameraPosition-point)+uOceanSunDir);
      float spec=pow(max(dot(N,halfVec),0.),26.)*sunlight*.047;
      vec3 lit=albedo*(sunbeam+fill*ao)*(.66+.34*ao)+vec3(.67,.95,1.)*spec;
      lit+=sampleReefBounce(point,n,N,albedo)*(.68+.32*ao);
      return applyBeerLambertWater(lit,point,N,sunlight*ao);
    }
`;
