import { unpack } from './packed-assets.ts';
import { CARBONATE } from './carbonate.ts';
import { REEF_WATER } from './reef-coating.ts';
import * as THREE from 'three';
import {
  OCEAN_OPTICS_GLSL,
  REEF_SHADOW_GLSL,
  SWIMMER_SHADOW_GLSL,
  type OceanUniforms,
} from '../render/ocean-optics.ts';
import { REEF_BOUNCE_CUSTOM_GLSL, REEF_BOUNCE_UNIFORMS } from '../render/reef-bounce.ts';

// The outer tissue, shaded interior and holdfast are one continuous solid.
// The two scalar channels store local sky exposure and new growth.
async function surfaces(name: string) {
  const response = await fetch('./reef/' + name + '.bin');
  if (!response.ok) throw new Error('Missing coral colony surfaces');
  const buf = unpack(new Uint8Array(await response.arrayBuffer()));
  let offset = 0;
  function readShell() {
    const [nv, nf] = new Uint32Array(buf, offset, 2);
    offset += 8;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buf, offset, 3 * nv), 3));
    geo.setAttribute('growth', new THREE.BufferAttribute(new Float32Array(buf, offset + nv * 12, nv * 2), 2));
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(buf, offset + nv * 20, nf * 3), 1));
    offset += nv * 20 + nf * 12;
    geo.computeVertexNormals();
    return geo;
  }
  return {
    readShell,
    finish() {
      if (offset !== buf.byteLength) throw new Error('Outdated reef colony data');
    },
  };
}

export async function loadCrest() {
  const { readShell, finish } = await surfaces('crest');
  const pair = [readShell(), readShell()];
  finish();
  return pair;
}

export async function loadColonies() {
  const { readShell, finish } = await surfaces('colonies');
  const models = ['cauliflower', 'digitate', 'mound'].map((shape) => ({
    shape,
    geos: [readShell(), readShell(), readShell()],
  }));
  finish();
  return models;
}

export function colonyTissue(
  ocean: OceanUniforms,
  photo: THREE.Texture,
  detail: THREE.Texture,
  carbonate: THREE.Data3DTexture,
) {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...REEF_BOUNCE_UNIFORMS,
      uOceanTime: ocean.uTime,
      uOceanSunDir: ocean.uSunDir,
      animals: ocean.visitors,
      sunDepth: ocean.sunDepth,
      uOceanCamDepth: ocean.uCamDepth,
      tissue: { value: photo },
      pores: { value: detail },
      carbonate: { value: carbonate },
    },
    vertexShader: `
      attribute vec2 growth;
      varying vec3 P,N,dye;
      varying vec2 life;
      void main(){
        P=(instanceMatrix*vec4(position,1.)).xyz;
        N=normalize(transpose(inverse(mat3(instanceMatrix)))*normal);
        dye=instanceColor;
        life=growth;
        gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
      }`,
    fragmentShader: `
      ${CARBONATE}
      ${OCEAN_OPTICS_GLSL}
      ${REEF_BOUNCE_CUSTOM_GLSL}
      ${REEF_SHADOW_GLSL}
      ${REEF_WATER}
      ${SWIMMER_SHADOW_GLSL}
      varying vec3 P,N,dye;
      varying vec2 life;
      uniform sampler2D tissue,pores;
      float cells(vec2 st){
        vec2 p=st+.021*sin(st.yx*13.+sin(st*16.));
        vec3 col=texture2D(tissue,vec2(.413,.22)+abs(fract(p)-.5)*vec2(.563,.47)).rgb;
        return dot(col,vec3(.32,.56,.12));
      }
      void main(){
        vec3 n=normalize(N);
        vec3 w=pow(abs(n),vec3(3.3));
        w/=dot(w,vec3(1.));
        vec3 q=P*2.73+.009*sin(P.yzx*42.+sin(P.zxy*57.));
        float polyps=cells(q.zy)*w.x+cells(q.xz+.18)*w.y+cells(q.xy-.31)*w.z;
        vec2 a=texture2D(pores,q.zy*1.5).rg-.5;
        vec2 b=texture2D(pores,q.xz*1.5).rg-.5;
        vec2 c=texture2D(pores,q.xy*1.5).rg-.5;
        vec3 bumps=vec3(0.,a.yx)*w.x+vec3(b.x,0.,b.y)*w.y+vec3(c,0.)*w.z;
        vec3 crinkle=normalize(n+1.4*(bumps-n*dot(bumps,n)));
        float light=life.x;
        // Local differences in skeletal relief and pigmentation. The high
        // frequency corallites filter out naturally in the mip chain.
        vec3 detail=P*7.8+.008*sin(P.zxy*102.);
        float fine=cells(detail.xy+.3)*w.z+cells(detail.zy)*w.x+cells(detail.xz-.1)*w.y;
        float tip=smoothstep(.62,.96,life.y+.26*polyps+.09*light);
        vec3 pigment=mix(dye,vec3(.67,.57,.41),tip*.35);
        // Filter the surface gradients in object space. Neighbouring
        // screen pixels can lie on completely separate branches.
        vec3 slope;
        vec4 cups=carbonateLayers(P*1.45,slope);
        pigment*=corallites(P,n,cups,slope);
        crinkle=carbonateNormal(crinkle,.86*slope);
        pigment*=clamp(.11+.87*cups.g+.72*cups.b+.27*cups.a,.34,1.66);
        float beam=surfaceLight(sunFootprint(P,uOceanSunDir),uOceanTime);
        float shade=reefSun(P,n)*movingShade(P);
        float sun=max(0.,dot(crinkle,uOceanSunDir));
        vec3 indirect=vec3(.19,.24,.28)+.082*n.y;
        vec3 lit=pigment*(indirect+shade*sun*(.69+.75*beam));
        lit*=(.045+light*light*1.25)*clamp(.36+1.94*polyps+.95*fine,.31,1.68);
        // The shallow reef photographs already capture the first few
        // metres of water. Apply the remaining sun path on the drop-off.
        lit*=coralIrradiance(P.y);
        vec3 ray=P-cameraPosition;
        lit*=vec3(.86,.93,.91)+.64*computeOpticalCaustics(P,crinkle,uOceanSunDir,uOceanTime,light*shade);
        lit+=sampleReefBounce(P,n,crinkle,pigment)*(.28+.72*light)*coralIrradiance(P.y);
        gl_FragColor=vec4(reefWater(lit,ray,length(ray)),1.);
      }`,
  });
}
