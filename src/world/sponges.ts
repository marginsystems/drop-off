import * as THREE from 'three';
import {
  REEF_SHADOW_GLSL,
  SWIMMER_SHADOW_GLSL,
  OCEAN_OPTICS_GLSL,
  type OceanUniforms,
} from '../render/ocean-optics.ts';
import { REEF_BOUNCE_CUSTOM_GLSL, REEF_BOUNCE_UNIFORMS } from '../render/reef-bounce.ts';

// The wall folds back into the central cavity at the rim. All tessellations
// share the same centre lines, bends, lip heights and living attachment.
function cluster(vase: boolean, level: number) {
  const points: number[] = [],
    skin: number[] = [],
    indices: number[] = [];
  const sides = [41, 19, 9][level];
  // Stations along the centreline, wall radius and diffuse sky access.
  const rings = [
    [-0.16, 0.64, 0.12],
    [0.01, 1.04, 0.23],
    [0.13, 1.14, 0.41],
    [0.24, 1.11, 0.59],
    [0.34, 1.12, 0.72],
    [0.43, 1.08, 0.78],
    [0.51, 1.09, 0.84],
    [0.6, 1.05, 0.89],
    [0.68, 1.02, 0.91],
    [0.75, 1.03, 0.93],
    [0.82, 1.01, 0.94],
    [0.88, 0.98, 0.99],
    [0.93, 0.93, 1.02],
    [0.973, 0.87, 1.04],
    [0.997, 0.77, 1.11],
    [1, 0.66, 1.15],
    [0.989, 0.584, 0.91],
    [0.956, 0.55, 0.63],
    [0.906, 0.54, 0.38],
    [0.826, 0.55, 0.22],
    [0.68, 0.46, 0.084],
    [0.52, 0.33, 0.032],
    [0.41, 0.18, 0.018],
  ];
  const active = [
    rings.map((_, i) => i),
    [0, 2, 4, 6, 8, 10, 12, 14, 15, 17, 19, 21],
    [0, 4, 11, 15, 17, 20],
  ][level];
  const tangent = new THREE.Vector3(),
    section = new THREE.Vector3();
  const frame = new THREE.Quaternion(),
    up = new THREE.Vector3(0, 1, 0);
  let state = vase ? 351 : 529;
  const dice = () => ((state = Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < (vase ? 3 : 6); i++) {
    const base = points.length / 3;
    const phase = i * 2.4 + 0.29 * dice(),
      dx = Math.cos(phase),
      dz = Math.sin(phase);
    const breadth = i === 0 ? 0 : 0.302 + 0.199 * dice();
    const length = (i === 0 ? 1 : 0.525 + 0.39 * dice()) * (vase ? 0.84 : 1);
    const radius = (i === 0 ? 0.199 : 0.085 + 0.078 * dice()) * (vase ? 1.57 : 0.914);
    const bend = (dice() - 0.5) * 0.144;
    for (let j = 0; j < active.length; j++) {
      const [t, size, brightness] = rings[active[j]];
      const widen = vase ? 1 + 0.2 * Math.sin(t * 3.8) - 0.22 * t : 1;
      const offset = breadth * (0.19 + 1.23 * t - 0.42 * t * t);
      const x = dx * offset + dz * bend * t * t,
        z = dz * offset - dx * bend * t * t;
      // Sweep perpendicular to each bending tube so leaning mouths stay open.
      const slope = breadth * (1.23 - 0.84 * t);
      tangent.set(dx * slope + 2 * dz * bend * t, length, dz * slope - 2 * dx * bend * t).normalize();
      frame.setFromUnitVectors(up, tangent);
      const exterior = active[j] < 15 ? Math.min(1, (1 - t) * 7) : 0;
      for (let k = 0; k < sides; k++) {
        const a = (k * 2 * Math.PI) / sides;
        const channels =
          Math.sin(a * 5 + phase + 1.4 * Math.cos(t * 13 + a * 2)) +
          0.64 * Math.cos(a * 9 - 16 * t + phase) +
          0.41 * Math.sin(a * 13 + 24 * t);
        const ridge = Math.exp(-2.8 * channels * channels);
        const flare =
          0.073 * Math.sin(3 * a + phase + 3 * t) +
          0.041 * Math.sin(5 * a - 2 * t) +
          0.024 * Math.cos(8 * a + phase) +
          exterior * (0.129 * ridge - 0.033);
        const w = radius * size * widen * (1 + flare);
        const height =
          radius *
          (0.084 * Math.sin(2 * a + phase) + 0.092 * Math.cos(5 * a) + 0.21 * Math.sin(a - phase)) *
          t *
          t;
        section.set(w * Math.cos(a), height, w * Math.sin(a)).applyQuaternion(frame);
        points.push(x + section.x, t * length + section.y, z + section.z);
        skin.push(brightness * (0.94 + 0.28 * flare), t, active[j] > 16 ? 1 : 0, i);
        if (!j) continue;
        const b = base + j * sides + k,
          c = base + j * sides + ((k + 1) % sides);
        indices.push(b - sides, b, c - sides, c - sides, b, c);
      }
    }
    const last = base + (active.length - 1) * sides;
    for (let k = 1; k < sides - 1; k++)
      indices.push(base, base + k, base + k + 1, last, last + k + 1, last + k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  g.setAttribute('skin', new THREE.Float32BufferAttribute(skin, 4));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

export function sponges(ocean: OceanUniforms, detail: THREE.Texture, tissue: THREE.Texture, vase: boolean) {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...REEF_BOUNCE_UNIFORMS,
      uOceanTime: ocean.uTime,
      uOceanSunDir: ocean.uSunDir,
      uOceanCamDepth: ocean.uCamDepth,
      animals: ocean.visitors,
      sunDepth: ocean.sunDepth,
      pits: { value: detail },
      skinMap: { value: tissue },
    },
    vertexShader: `
      attribute vec4 skin;
      varying vec3 P,N,pigment,density,local;
      void main(){
        // Vary the lengths of individual lobes without separating their roots.
        float phase=dot(instanceMatrix[3].xyz,vec3(51.37,8.4,27.19))+skin.w*7.19;
        vec3 scale=vec3(1.+.065*cos(phase),.94+.17*sin(phase),1.+.084*sin(phase*1.46));
        local=position*scale;
        P=(instanceMatrix*vec4(local,1.)).xyz;
        N=normalize(transpose(inverse(mat3(instanceMatrix)))*(normal/scale));
        pigment=instanceColor*(.95+.12*cos(phase));
        density=skin.xyz;
        gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
      }`,
    fragmentShader: `
      ${OCEAN_OPTICS_GLSL}
      ${REEF_BOUNCE_CUSTOM_GLSL}
      ${REEF_SHADOW_GLSL}
      ${SWIMMER_SHADOW_GLSL}
      varying vec3 P,N,pigment,density,local;
      uniform sampler2D pits,skinMap;
      float pattern(vec2 st){
        vec2 u=st+.035*sin(st.yx*8.+sin(st*18.));
        vec3 tag=texture2D(skinMap,vec2(.405,.25)+abs(fract(u)-.5)*vec2(.51,.49)).rgb;
        return dot(tag,vec3(.31,.56,.13));
      }
      // Compound nets of canals behind the porous outer tissue, with
      // smaller depressions inside each of the raised ridges.
      float meshwork(vec3 q){
        q+=.53*sin(q.yzx*1.61+cos(q.zxy));
        float wave=dot(sin(q),cos(q.zxy));
        return 1.-smoothstep(.068,.56,abs(wave));
      }
      void main(){
        vec3 n=normalize(N);
        vec3 w=pow(abs(n),vec3(3.5));
        w/=dot(w,vec3(1.));
        vec3 st=P*11.7;
        vec2 a=texture2D(pits,st.yz).rg-.5;
        vec2 b=texture2D(pits,st.xz).rg-.5;
        vec2 c=texture2D(pits,st.xy).rg-.5;
        vec3 crinkle=vec3(0.,a)*w.x+vec3(b.x,0.,b.y)*w.y+vec3(c,0.)*w.z;
        vec3 t=P*6.9;
        float mottling=pattern(t.zy)*w.x+pattern(t.xz+.19)*w.y+pattern(t.xy-.3)*w.z;
        vec3 q=local*vec3(35.,25.,37.);
        float ridges=meshwork(q)*.71+meshwork(2.19*q.zxy+.34)*.29;
        float sharp=1.-smoothstep(.88,3.39,length(fwidth(q)));
        float outer=(1.-smoothstep(.78,.97,density.y))*(1.-density.z);
        float canal=sharp*outer*(ridges-.34);
        vec3 fine=P*446.+.62*sin(P.zxy*290.);
        float pore=(1.-smoothstep(.18,.35,length(fract(fine)-.5+.12*cos(floor(fine.yzx)*17.))));
        pore*=1.-smoothstep(.43,1.52,length(fwidth(fine)));
        float h=.0018*canal+.0018*mottling-.0005*pore;
        vec3 x=dFdx(P),y=dFdy(P),u=cross(y,n),v=cross(n,x);
        float det=dot(x,u);
        vec3 tilt=sign(det)*(dFdx(h)*u+dFdy(h)*v)/max(1.e-9,abs(det));
        float shade=movingShade(P)*reefSun(P,n);
        n=normalize(n+1.39*(crinkle-n*dot(n,crinkle))-tilt);
        float beam=surfaceLight(sunFootprint(P,uOceanSunDir),uOceanTime);
        vec3 tint=pigment*vec3(1.07,1.09,.89);
        float lip=smoothstep(.89,1.,density.y);
        tint=mix(tint,vec3(.71,.44,.21),clamp(.18*lip+.29*canal,0.,.5));
        float sun=max(0.,dot(n,uOceanSunDir))*shade;
        float wrap=pow(max(0.,1.-abs(dot(n,normalize(cameraPosition-P)))),3.)*.11;
        float sky=.19+.12*max(0.,n.y);
        vec3 lit=tint*(sky+wrap+sun*(.52+.74*beam));
        lit*=clamp(.64+2.15*mottling+.65*canal,.26,1.84)*(1.-.64*pore);
        lit*=pow(max(density.x,.018),1.48)*(1.-.56*density.z);
        lit+=sampleReefBounce(P,normalize(N),n,tint)*pow(max(density.x,.018),1.48);
        gl_FragColor=vec4(applyBeerLambertWater(lit,P,n,shade),1.);
      }`,
  });
  return { shape: vase ? 'vase' : 'tube', geos: [0, 1, 2].map((k) => cluster(vase, k)), mat, photo: tissue };
}
