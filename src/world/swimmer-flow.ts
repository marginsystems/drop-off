import { Vector3, Vector4 } from 'three';

// Leave short-lived patches of circulating water at the positions the fins
// actually crossed. Their motion is independent of the subsequent turn.
const lifetime = 1.85;
const period = .24;
const tips = 5;
const capacity = tips * Math.ceil(lifetime / period);

export function swimmerFlow() {
  const points = Array.from({length: 8}, () => new Vector4());
  const rings = Array.from({length: capacity}, () => new Vector4(0,0,0,0));
  const jets = Array.from({length: capacity}, () => new Vector4());
  const frame = Array.from({length: tips}, () => new Vector3());
  const sampled = Array.from({length: tips}, () => new Vector3());
  const tip = new Vector3();
  let next = 0, last = -1, sampleAt = 0;

  function update(t: number, whale: Vector4[]) {
    const dt = t - last;
    const reset = last < 0 || dt < 0 || dt >= period;
    if (reset) {
      for (const ring of rings) ring.w = 0;
      sampleAt = t + period;
    }
    // Interpolate to fixed sample times so a dropped frame doesn't alter
    // the impulse or leave gaps between neighbouring strokes.
    const emit = t >= sampleAt - 1e-7;
    const f = emit ? Math.min(1,(sampleAt-last)/Math.max(dt,1e-7)) : 0;
    for (let i = 0; i < tips; i++) {
      const p = i === 4 ? points[3] : whale[8+i];
      const old = sampled[i];
      tip.set(p.x,p.y,p.z);
      if (reset) old.copy(tip);
      if (emit) {
        tip.lerp(frame[i],1-f);
        const speed = tip.distanceTo(old)/period;
        if (speed > .04 && speed < 13) {
          const radius = i<2 ? 1.21 : i<4 ? .69 : .54;
          const impulse = (i===4 ? .22 : .51) / period;
          rings[next].set(tip.x,tip.y,tip.z,radius);
          jets[next].set((old.x-tip.x)*impulse,(old.y-tip.y)*impulse,(old.z-tip.z)*impulse,sampleAt);
          next = (next+1) % capacity;
        }
        old.copy(tip);
      }
      frame[i].set(p.x,p.y,p.z);
    }
    if (emit) sampleAt += period;
    last = t;
  }
  return { points, update, uniforms: {
    fins: {value:points}, rings: {value:rings}, jets: {value:jets},
  }};
}

// Both the suspended flakes and rising bubbles sample this displacement
// in world metres before projection, lighting or occlusion.
export const FLOW_GLSL = /* glsl */ `
  uniform vec4 fins[8];
  uniform vec4 rings[${capacity}];
  uniform vec4 jets[${capacity}];
  uniform float uTime;

  // A stream tube expands around a tapered body. Blend across joints
  // to keep the path continuous as each flipper passes the flank.
  void divert(vec3 p, vec4 a, vec4 b, inout vec4 flow) {
    vec3 axis=b.xyz-a.xyz;
    float f=clamp(dot(p-a.xyz,axis)/max(.0001,dot(axis,axis)),0.,1.);
    vec4 body=mix(a,b,f);
    vec3 d=p-body.xyz;
    float r2=dot(d,d), s2=body.w*body.w;
    if (r2>9.*s2) return;
    float growth=sqrt(1.+s2/max(.001,r2+.027*s2))-1.;
    vec3 push=d*growth*(1.-smoothstep(s2,9.*s2,r2));
    float strength=dot(push,push);
    flow+=vec4(push,1.)*strength*strength;
  }
  vec3 displaceWater(vec3 p) {
    vec4 flow=vec4(0.);
    if(distance(p,animals[5].xyz)<15.) {
      for(int i=3;i<7;i++)divert(p,animals[i],animals[i+1],flow);
      for(int i=0;i<2;i++) {
        divert(p,vec4(animals[7].xyz,.5),vec4(animals[8+i].xyz,.36),flow);
        divert(p,vec4(animals[4].xyz,.49),vec4(animals[10+i].xyz,.32),flow);
      }
    }
    if(distance(p,animals[2].xyz)<4.) {
      for(int i=0;i<3;i++)divert(p,fins[i],fins[i+1],flow);
    }
    divert(p,fins[4],fins[5],flow);
    divert(p,fins[5],fins[6],flow);
    divert(p,vec4(animals[1].xyz,.29),fins[7],flow);

    // A rearward jet curls back at the rim. The core travels with the
    // impulse while the outer part expands and dissipates into the drift.
    vec3 wake=vec3(0.);
    for(int i=0;i<${capacity};i++) {
      float age=uTime-jets[i].w;
      if(age<0. || age>=${lifetime} || rings[i].w<=0.) continue;
      vec3 v=jets[i].xyz;
      float r=rings[i].w*(1.+.31*age);
      vec3 d=(p-rings[i].xyz-.76*age*v)/r;
      float d2=dot(d,d);
      if(d2>=3.24) continue;
      float weight=smoothstep(0.,.32,age)*(1.-smoothstep(.32,${lifetime},age));
      float fade=max(0.,1.-d2/3.24);
      wake+=.23*weight*fade*fade*((1.-d2)*v+dot(d,v)*d);
    }
    return flow.xyz/max(1.e-7,flow.w)+wake;
  }
`;
