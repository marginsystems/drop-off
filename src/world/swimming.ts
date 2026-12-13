import type * as THREE from 'three';
import type { OceanUniforms } from '../render/ocean-optics.ts';

// One deformation for each animal, shared by its lit surface and bio-sense pass.
// The shark accumulates phase as it changes speed. A speed change midway through
// a tail beat must not make the whole tail jump to a new angle.
export const swimming = {
  shark: `
    // Open the jaw slightly at speed. The enamel shares the same
    // position field, including the small change in gill volume.
    float flow = smoothstep(.49,.72,uTailAmp);
    float jaw = smoothstep(2.04,2.57,p.z)*(1.-smoothstep(-.456,-.392,p.y-.58*p.x*p.x));
    p.y -= (.019*flow+.005*sin(t*1.43))*jaw;
    float chamber = smoothstep(1.01,1.28,p.z)*(1.-smoothstep(1.57,1.82,p.z));
    p.x += .014*p.x*chamber*sin(t*1.43-1.02+2.1*(p.z-1.32));
    float wing = smoothstep(.5,1.22,abs(p.x));
    p.y += wing * .059 * sin(t*.82+.54*p.x);
    p.x += .022 * sin(uTailPhase+.32) * smoothstep(1.,2.8,p.z);
    float back = clamp((2.9 - p.z) / 5.8, 0., 1.);
    float flex = smoothstep(.27, 1.1, back) * max(0.,back-.22);
    p.x += sin(uTailPhase - back * 4.6) * uTailAmp * flex;
    // Circular arc about the shoulders, mirrored in swimmer-contact.ts.
    float curve = .16*uTailTurn;
    if (p.z<.94 && abs(curve)>.00001) {
      float angle=(p.z-.94)*curve;
      float h=sin(.5*angle);
      p.xz=vec2(p.x*cos(angle)+2.*h*h/curve, .94+sin(angle)*(1./curve-p.x));
    }
  `,
  octopus: `
    // Mantle ventilation leaves the grounded arms still. The uncoiling
    // arm tips have different phases and are free of the sand.
    float breath = sin(t*1.67+.37*sin(t*.64))+.17*sin(t*3.34-.6);
    float mantle = smoothstep(.025,.104,-p.z)*smoothstep(.048,.127,aboveSand)
                   *(1.-smoothstep(.082,.115,abs(p.x)));
    p.xyz += mantle*breath*vec3(.042*p.x,.052*(p.y-.044),.026*p.z);
    float feeler = smoothstep(.18,.207,p.z)*smoothstep(.035,.069,aboveSand)
                    *(1.-smoothstep(.056,.095,length(p.xz-vec2(-.114,.21))));
    float tip = smoothstep(.164,.203,p.x)*(1.-smoothstep(-.112,-.037,p.z))*smoothstep(.026,.061,aboveSand);
    p.z += .008*feeler*sin(t*1.45+p.x*35.);
    p.x += .006*feeler*cos(t*.97+p.y*22.);
    p.y += .007*tip*sin(t*.9-p.z*18.);

    // Keep the feet fixed. Lift the eyes together and turn the hood
    // toward the approaching swimmer. The free curl folds in at the wrist.
    float lift = smoothstep(.025,.117,aboveSand)*(1.-smoothstep(.10,.18,length(p.xz)));
    float look = .32*uOctopus.z*lift;
    p.xz = mat2(cos(look),-sin(look),sin(look),cos(look))*p.xz;
    p.y += lift*(.032*uOctopus.x+.013*uOctopus.y);
    p.z -= lift*(.017*uOctopus.x+.008*uOctopus.y);
    float fold = feeler*(.56*uOctopus.y+.34*uOctopus.x);
    vec2 joint = vec2(p.y-aboveSand+.031,.191);
    p.yz = joint + mat2(cos(fold),-sin(fold),sin(fold),cos(fold))*(p.yz-joint);
    p.y += .014*tip*uOctopus.x;
  `,
  whale: `
    float back = clamp((11. - p.z) / 22., 0., 1.);
    float flex = max(0.,back-.28);
    // Thrust starts in the stock. The trailing edge lags the change of
    // direction and the tips have a little more travel than the centre.
    float beat = t * 1.05 - back * 4.6;
    float reach = max(0.,abs(p.x)-1.57);
    float flipper = smoothstep(1.5,2.45,p.z)*reach;
    float trim = .112*flipper*sin(.68*t+.74*p.x);
    float span = abs(p.x)/2.92;
    float roll = smoothstep(8.6,9.53,-p.z)*(.21*cos(beat)-.057*span);
    float chord = p.z+9.73+.5*span*span;
    p.y += 1.65*flex*flex*sin(beat)+trim+roll*chord;
    p.z += chord*(cos(roll)-1.);
    // Curve the spine at constant arc length. Half-angle form avoids
    // subtracting nearly equal numbers when deriving the skin normal.
    if(p.z<2.1 && abs(uWhaleBend)>.00001){
      float a=(p.z-2.1)*uWhaleBend;
      float h=sin(.5*a);
      p.xz=vec2(p.x*cos(a)+2.*h*h/uWhaleBend, 2.1+sin(a)*(1./uWhaleBend-p.x));
    }
  `,
  manta: `
    float reach = max(abs(p.x)-.35,0.);
    // Slow through the upper glide, then accelerate into the power stroke.
    // Phase and span integration are mirrored in swimmer-contact.ts.
    float beat = t*1.61 + .22*sin(.77*t);
    float time = beat - (.36+.12*sin(.48*t))*sin(beat-2.64);
    float drive = .92 + .13*sin(.40*t-.36) + .038*sign(p.x)*sin(.58*t);
    if(reach>0.) {
      // Integrate the direction of the span in four sections. The leading
      // edge starts the stroke and the flexible outer tip follows it.
      vec4 s = reach * vec4(.125,.375,.625,.875);
      vec4 slope = (.61+.36*s)*smoothstep(vec4(0.),vec4(.62),s);
      vec4 a = drive*slope*(sin(time - s*1.44 + .63*p.z) + .067);
      p.x = sign(p.x)*(.35 + .25*reach*dot(cos(a),vec4(1.)));
      p.y += .25*reach*dot(sin(a),vec4(1.));
    }
    float tip = max(-p.z-.62,0.);
    p.x += .054*tip*tip*sin(time*.71-3.8*tip);
    p.y += .041*tip*tip*sin(time-3.*tip);
    float lobes = smoothstep(1.06,1.5,p.z);
    p.y += lobes*(.04*sin(t*1.49+p.x)+.019*cos(t*.57));
    p.x += lobes*.022*sign(p.x)*cos(t*.64);
    // The jaw opens first. The pressure wave passes beneath the gill arches.
    float breath = 1.29*t+.27*sin(.84*t);
    float lower = (1.-smoothstep(-.034,.004,p.y))*(1.-smoothstep(.21,.36,abs(p.x)));
    p.y -= .037*smoothstep(.81,1.11,p.z)*lower*(.5+.5*sin(breath));
    p.y -= .012*lower*smoothstep(-.09,.39,p.z)*(1.-smoothstep(.70,.96,p.z))*
           (.5+.5*sin(breath - 2.8*(1.09-p.z)));
  `,
  turtle: `
    float span = max(0.,abs(p.x)-.312);
    // The rigid carapace extends much farther out than the shoulder joint.
    float fin = smoothstep(-.31,-.13,p.z) * smoothstep(.386,.456,abs(p.x)+.18*p.z);
    float rear = smoothstep(.47,.58,-p.z)*smoothstep(.14,.24,abs(p.x));
    float beat = t * 2.1 + .34 * sin(t*.87) - span*1.75 + .40*p.z;
    float stroke = fin*(.54+.16*sin(.63*t))*sin(beat);
    float pitch = .51*fin*cos(beat);
    float swing = .33*fin*cos(beat-.35);
    float sweep = span*cos(stroke);
    p.y += span*sin(stroke) + pitch*(p.z-.208+.97*span);
    p.x += sign(p.x)*(sweep*cos(swing) - span);
    p.z += sweep*sin(swing);
    p.y += smoothstep(.34,.66,p.z)*.018*sin(t*1.07+.19);
    p.x += smoothstep(.29,.66,p.z)*.025*sin(t*.64+.72);
    p.y += rear*.019*sin(.73*t+p.x);
  `,
};

export type Stroke = keyof typeof swimming;
export interface Tail {
  phase: { value: number };
  amplitude: { value: number };
  turn: { value: number };
}

export function swimShader(mode: Stroke) {
  return /* glsl */ `
    ${mode === 'octopus' ? 'attribute float aboveSand; uniform vec3 uOctopus;' : ''}
    ${mode === 'whale' ? 'uniform float uWhaleBend;' : ''}
    ${mode === 'shark' ? 'uniform float uTailTurn;' : ''}
    uniform float uTailPhase;
    uniform float uTailAmp;
    vec3 posed(vec3 p, float t) {
      ${swimming[mode]}
      return p;
    }
    // Transport both tangents through the deformation. The cross product
    // also handles the twist and nonuniform stretch at fin tips.
    vec3 posedNormal(vec3 p, vec3 n, vec3 q, float t) {
      vec3 axis = abs(n.y)<.9 ? vec3(0,1,0) : vec3(1,0,0);
      vec3 a = normalize(cross(n,axis));
      vec3 b = cross(n,a);
      return normalize(cross(posed(p+.0008*a,t)-q,posed(p+.0008*b,t)-q));
    }
  `;
}

export function animateSkin(mat: THREE.MeshStandardMaterial, uniforms: OceanUniforms, mode: Stroke, tail?: Tail, bend?: { value: number }) {
  const before = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => `${key}_${mode}`;
  mat.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.uniforms.uStrokeTime = uniforms.uTime;
    if (mode === 'octopus') shader.uniforms.uOctopus = uniforms.uOctopus;
    if (bend) shader.uniforms.uWhaleBend = bend;
    if (tail) {
      shader.uniforms.uTailPhase = tail.phase;
      shader.uniforms.uTailAmp = tail.amplitude;
      shader.uniforms.uTailTurn = tail.turn;
    }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uStrokeTime;
        ${swimShader(mode)}`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        vec3 q = posed(position,uStrokeTime);
        objectNormal = posedNormal(position,objectNormal,q,uStrokeTime);`,
      )
      .replace('#include <begin_vertex>', `vec3 transformed = q;`);
  };
}
