import { unpack } from './packed-assets.ts';
import * as THREE from 'three';
import { CARBONATE } from './carbonate.ts';
import { COATING, BED_PROFILE, REEF_WATER } from './reef-coating.ts';
import {
  OCEAN_OPTICS_GLSL,
  SWIMMER_SHADOW_GLSL,
  REEF_SHADOW_GLSL,
  type OceanUniforms,
} from '../render/ocean-optics.ts';
import { REEF_BOUNCE_CUSTOM_GLSL, REEF_BOUNCE_UNIFORMS } from '../render/reef-bounce.ts';

const pigment = {
  Pocillopora: 0xb4535b,
  Brain: 0xaa9a59,
  Staghorn: 0xd88b44,
  Madrepora: 0xa4698f,
  Porites: 0xb49c62,
};
type Species = keyof typeof pigment;

// Each pair contains a shared local colony and the large colonies placed
// in world space. Delta coding keeps the triangle stream small in transit.
export async function loadSpecimens() {
  const response = await fetch('./reef/specimens.bin');
  if (!response.ok) throw Error('Missing reef specimens');
  const data = unpack(new Uint8Array(await response.arrayBuffer()));
  let offset = 0;
  function shell() {
    const [n, count] = new Uint32Array(data, offset, 2);
    offset += 8;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(data, offset, 3 * n), 3));
    const coat = new THREE.InterleavedBuffer(new Uint8Array(data, offset + n * 12, n * 8), 8);
    geo.setAttribute('branch', new THREE.InterleavedBufferAttribute(coat, 4, 0, true));
    geo.setAttribute('flush', new THREE.InterleavedBufferAttribute(coat, 3, 4, true));
    const faces = new Uint32Array(data, offset + n * 20, count);
    for (let i = 1; i < faces.length; i++) faces[i] += faces[i - 1];
    geo.setIndex(new THREE.BufferAttribute(faces, 1));
    offset += n * 20 + count * 4;
    return geo;
  }
  const scans = (Object.keys(pigment) as Species[]).map((name) => ({
    name,
    sprig: shell(),
    colony: shell(),
  }));
  if (offset !== data.byteLength) throw Error('Coral surface data mismatch');
  return scans;
}

export function specimenMaterial(
  ocean: OceanUniforms,
  polyps: THREE.Texture,
  turf: THREE.Texture,
  bed: THREE.Texture,
  carbonate: THREE.Data3DTexture,
) {
  return (name: string) => {
    if (!(name in pigment)) throw Error('Unknown coral species ' + name);
    return new THREE.ShaderMaterial({
      defines: name === 'Brain' ? { CUP_COLONY: 1 } : {},
      uniforms: {
        ...REEF_BOUNCE_UNIFORMS,
        animals: ocean.visitors,
        sunDepth: ocean.sunDepth,
        uOceanTime: ocean.uTime,
        uOceanSunDir: ocean.uSunDir,
        uOceanCamDepth: ocean.uCamDepth,
        polyps: { value: polyps },
        turf: { value: turf },
        bed: { value: bed },
        carbonate: { value: carbonate },
        pigment: { value: new THREE.Color(pigment[name as Species]) },
      },
      vertexShader: `
        uniform vec3 pigment;
        attribute vec4 branch;
        attribute vec3 flush;
        varying vec3 P,N,dye;
        varying float sky;
        varying vec3 growth;
        void main(){
          vec4 local=vec4(position,1.);
          N=branch.xyz*2.-1.;
          sky=branch.w;
          growth=flush;
          dye=pigment;
          #ifdef USE_INSTANCING
            local=instanceMatrix*local;
            N=transpose(inverse(mat3(instanceMatrix)))*N;
          #endif
          #ifdef USE_INSTANCING_COLOR
            dye*=instanceColor;
          #endif
          P=(modelMatrix*local).xyz;
          N=normalize(mat3(modelMatrix)*N);
          gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
        }`,
      fragmentShader: `
        ${OCEAN_OPTICS_GLSL}
        ${REEF_BOUNCE_CUSTOM_GLSL}
        ${SWIMMER_SHADOW_GLSL}
        ${REEF_SHADOW_GLSL}
        ${COATING}
        ${BED_PROFILE}
        ${CARBONATE}
        ${REEF_WATER}
        varying vec3 P,N,dye;
        varying float sky;
        varying vec3 growth;
        uniform sampler2D polyps,bed;
        #ifdef CUP_COLONY
        // A star coral has deep sunken cups sharing a raised skeleton.
        // Find the nearest two centres in the volume, so the partitions
        // wind smoothly across the silhouette, sides and undercuts.
        vec3 stars(vec3 p,vec3 n,vec4 pores,inout vec3 slope){
          vec3 x=p*48.+.17*sin(p.zxy*68.)+.16*pores.gba;
          vec3 origin=floor(x-.5);
          vec3 d=vec3(0.);
          float first=8.,second=8.;
          for(int i=0;i<8;i++){
            vec3 k=origin+vec3(i&1,(i>>1)&1,i>>2);
            vec3 seed=fract((k+.23)*vec3(.1031,.1030,.0973));
            seed+=dot(seed,seed.yxz+33.33);
            vec3 shift=fract((seed.xxy+seed.yzz)*seed.zyx);
            vec3 v=x-(k+.21+.58*shift);
            float dist=dot(v,v);
            if(dist<first){second=first;first=dist;d=v;}
            else second=min(second,dist);
          }
          float bandwidth=length(fwidth(x));
          float fine=1.-smoothstep(.44,1.16,bandwidth);
          float ridge=1.-smoothstep(.02,.28,sqrt(second)-sqrt(first));
          float well=1.-smoothstep(.06,.29,first);
          vec3 tangent=d-n*dot(n,d);
          slope+=fine*(1.8*well+.73*ridge)*tangent;
          return mix(vec3(1.),vec3(.71,.76,.67)+vec3(.64,.58,.43)*ridge-.41*well,fine);
        }
        #endif
        vec3 tissue(vec2 uv){
          vec2 q=uv+.028*sin(uv.yx*10.+sin(uv*12.));
          return texture2D(polyps,vec2(.291,.074)+abs(fract(q)-.5)*vec2(.84,.91)).rgb;
        }
        void main(){
          vec3 n=normalize(N);
          vec3 weight=pow(abs(n),vec3(3.4));
          weight/=dot(weight,vec3(1.));
          vec3 w=P+.003*cos(P.yzx*71.+sin(P.zxy*63.))+.00067*sin(P.zxy*282.);
          vec3 q=w*vec3(2.44,2.67,2.38);
          vec3 skin=tissue(q.zy)*weight.x+tissue(q.xz+.47)*weight.y+tissue(q.xy-.17)*weight.z;
          vec3 stain=oceanCrust(w*3.1,n);
          vec3 algae=oceanCrust(P*.92,n);
          vec3 slope;
          vec4 pores=carbonateLayers(P*1.46,slope);
          // Bend the rows of cups around eroded ridges and break the spacing
          // along the stem. Keep the finer noise out of the UV derivatives.
          vec3 surface=P+.0018*sin(P.zxy*154.+sin(P.yzx*126.))+.0013*pores.rgg;
          vec3 cup=corallites(surface,n,pores,slope);
          #ifdef CUP_COLONY
            cup*=stars(P,n,pores,slope);
          #endif
          // New growth is paler where the tips face open water. Preserve
          // the colour of older stems between branches and in overhangs.
          float newBud=smoothstep(.17,.85,growth.x+.23*(pores.r-.5))*smoothstep(.18,.86,sky);
          vec3 facet=carbonateNormal(n,(.83+.45*newBud)*slope);
          vec3 tone=mix(dye,vec3(.78,.56,.4),smoothstep(.90,.998,sky)*.14);
          float fertile=smoothstep(.04,.29,.16*skin.r+.40*stain.r+.61*algae.g);
          vec3 base=tone*(.25+.52*skin.g+.83*stain.g)+stain*.045;
          base=mix(base*vec3(.67,.61,.71),base*vec3(1.16,1.02,.91),fertile);
          base=mix(base,algae*vec3(.47,.37,.31),.23*(1.-fertile));
          vec2 atlas=(P.xz+vec2(48.,56.))/96.;
          float rel=P.y+bedProfile(bed,atlas).y;
          base*=.22+.78*smoothstep(-.12,.32,rel+.079*stain.g);
          float lightness=smoothstep(.15,.91,growth.y+.34*(pores.r-.5));
          vec3 pale=mix(vec3(.69,.52,.27),vec3(.64,.49,.55),smoothstep(.18,.55,dye.b));
          vec3 leaf=dye.gbr*vec3(.54,1.15,.58);
          vec3 lived=mix(base*1.32,dye*(.29+.62*pores.r),.28);
          lived=mix(lived,leaf,.22*(1.-growth.z)*lightness);
          vec3 aged=carbonatePigment(pores,algae)*vec3(.86,.76,.72);
          float healthy=smoothstep(.09,.57,.38*growth.y+.31*sky+.26*pores.r+.18*stain.g);
          base=mix(aged,lived,healthy);
          float fluorescence=lightness*smoothstep(.41,.79,.79*growth.z+.41*pores.g);
          vec3 symbiont=mix(vec3(.255,.074,.045),vec3(.094,.158,.142),growth.z);
          base=mix(base,symbiont,fluorescence*(.26+.42*stain.b));
          base=mix(base,pale,.024*lightness+.53*newBud);
          float speck=dot(pores.gba,vec3(.46,.64,.46));
          base*=clamp(.28+.72*speck+.39*skin.g+.29*stain.r,.47,1.68);
          base*=cup*clamp(.38+.68*pores.g+.57*pores.b,.37,1.46);
          float shade=reefSun(P,n)*movingShade(P);
          float focus=surfaceLight(sunFootprint(P,uOceanSunDir),uOceanTime);
          float sun=max(0.,dot(facet,uOceanSunDir));
          vec3 fill=vec3(.18,.24,.29)+.089*n.y;
          vec3 light=fill+vec3(.95,.97,.88)*sun*(.64+.68*focus)*shade;
          vec3 lit=base*light*(.19+.81*pow(max(.001,sky),1.46));
          lit*=coralIrradiance(P.y);
          lit*=vec3(.86,.93,.91)+.64*computeOpticalCaustics(P,facet,uOceanSunDir,uOceanTime,sky*shade);
          lit+=sampleReefBounce(P,n,facet,base)*(.72+.28*sky)*coralIrradiance(P.y);
          vec3 ray=P-cameraPosition;
          gl_FragColor=vec4(reefWater(lit,ray,length(ray)),1.);
        }`,
    });
  };
}
