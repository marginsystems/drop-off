import { unpack } from './packed-assets.ts';
import * as THREE from 'three';
import { CARBONATE } from './carbonate.ts';
import { REEF_WATER } from './reef-coating.ts';
import {
  OCEAN_OPTICS_GLSL,
  REEF_SHADOW_GLSL,
  SWIMMER_SHADOW_GLSL,
  type OceanUniforms,
} from '../render/ocean-optics.ts';
import { REEF_BOUNCE_CUSTOM_GLSL, REEF_BOUNCE_UNIFORMS } from '../render/reef-bounce.ts';

// Small branches grown directly on the weathered surface in reef_tips.py.
// The final channel on the parent is the light that gets past this canopy.
export async function tableCoral(ocean: OceanUniforms, carbonate: THREE.Data3DTexture) {
  const response = await fetch('./reef/table-tips.bin');
  if (!response.ok) throw Error('Could not load the table coral');
  const data = unpack(new Uint8Array(await response.arrayBuffer()));
  const [n, count, roots] = new Uint32Array(data, 0, 3);
  if (12 + 20 * n + 4 * count + roots !== data.byteLength) throw Error('Incomplete table coral');
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(data, 12, 3 * n), 3));
  const packed = new THREE.InterleavedBuffer(new Uint8Array(data, 12 + 12 * n, 8 * n), 8);
  geo.setAttribute('bud', new THREE.InterleavedBufferAttribute(packed, 4, 0, true));
  geo.setAttribute('exposure', new THREE.InterleavedBufferAttribute(packed, 2, 4, true));
  const faces = new Uint32Array(data, 12 + 20 * n, count);
  for (let i = 1; i < count; i++) faces[i] += faces[i - 1];
  geo.setIndex(new THREE.BufferAttribute(faces, 1));
  geo.computeVertexNormals();
  const canopy = new THREE.BufferAttribute(new Uint8Array(data, 12 + 20 * n + 4 * count, roots), 1, true);
  const material = new THREE.ShaderMaterial({
    defines: { TABLE_CORAL: 1 },
    uniforms: {
      ...REEF_BOUNCE_UNIFORMS,
      animals: ocean.visitors,
      sunDepth: ocean.sunDepth,
      uOceanTime: ocean.uTime,
      uOceanSunDir: ocean.uSunDir,
      uOceanCamDepth: ocean.uCamDepth,
      carbonate: { value: carbonate },
    },
    vertexShader: `
      attribute vec4 bud;
      attribute vec2 exposure;
      varying vec3 P,N,pigment;
      varying vec4 light;
      void main(){
        P=position;
        N=normal;
        light=vec4(exposure,bud.x,bud.w);
        vec3 bronze = vec3(.304,.168,.071);
        vec3 plum = vec3(.252,.112,.178);
        vec3 amber = vec3(.525,.214,.103);
        vec3 umber = vec3(.433,.163,.068);
        vec3 rust = vec3(.53,.117,.058);
        vec3 colour=bud.y<.12?bronze:bud.y<.38?plum:bud.y<.62?amber:bud.y<.88?umber:rust;
        pigment=colour*(.74+.55*bud.z);
        gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      ${OCEAN_OPTICS_GLSL}
      ${REEF_BOUNCE_CUSTOM_GLSL}
      ${REEF_SHADOW_GLSL}
      ${SWIMMER_SHADOW_GLSL}
      ${REEF_WATER}
      ${CARBONATE}
      varying vec3 P,N,pigment;
      varying vec4 light;
      void main(){
        vec3 n=normalize(N),slope;
        vec4 salt=carbonateLayers(P*2.51,slope);
        vec3 cups=corallites(P*1.49+.0016*sin(P.yzx*189.+salt.rgb),n,salt,slope);
        vec3 facet=carbonateNormal(n,.96*slope);
        float tip=smoothstep(.21,.97,light.z+.216*(salt.b-.52)+.168*light.w);
        float sky=light.x;
        vec3 dye=mix(pigment,vec3(.96,.801,.62),tip);
        dye*=cups*clamp(-.23+1.03*salt.g+.87*salt.b+.61*salt.a,.23,1.72);
        dye*=mix(vec3(.71,.53,.68),vec3(1.31,1.27,1.05),smoothstep(.29,.71,salt.r));
        float shade=reefSun(P,n)*movingShade(P);
        float sun=shade*(.14+.86*light.y);
        float lens=surfaceLight(sunFootprint(P,uOceanSunDir),uOceanTime);
        vec3 fill=vec3(.25,.316,.353)*(.19+.81*sky*sky)*(.94+.29*n.y);
        fill+=vec3(.11,.093,.076)*tip*sky;
        float diffuse=max(0.,.18+.82*dot(facet,uOceanSunDir));
        vec3 lit=dye*(fill+vec3(.98,.96,.87)*diffuse*(.63+.81*lens)*sun);
        lit*=.47+.53*smoothstep(-.06,.58,light.w);
        lit*=vec3(.79,.91,1.01)+.58*computeOpticalCaustics(P,facet,uOceanSunDir,uOceanTime,sun);
        lit+=sampleReefBounce(P,n,facet,dye)*(.75+.25*sky);
        vec3 ray=P-cameraPosition;
        gl_FragColor=vec4(reefWater(lit,ray,length(ray)),1.);
      }`,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'AcroporaBranches';
  return { mesh, canopy };
}
