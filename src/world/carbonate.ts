import { unpack } from './packed-assets.ts';
import * as THREE from 'three';

// A shared solid texture. Any slice through the reef can expose a fresh
// cross section of porous limestone without stretching a photograph around it.
export async function loadCarbonate() {
  const response = await fetch('./reef/carbonate.bin');
  if (!response.ok) throw Error('Missing reef surface relief');
  return carbonateMap(new Uint8Array(unpack(new Uint8Array(await response.arrayBuffer()))));
}

export function carbonateMap(pixels: Uint8Array) {
  const side = 96;
  if (pixels.length !== 4 * side ** 3) throw Error('Invalid carbonate volume');
  const map = new THREE.Data3DTexture(pixels, side, side, side);
  map.format = THREE.RGBAFormat;
  map.wrapR = map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

export const CARBONATE = `
  uniform highp sampler3D carbonate;

  // Pore clusters span centimetres, calcified rims and grit millimetres.
  // The inner layers cross the coarser one at different angles.
  vec4 carbonateLayers(vec3 p, out vec3 slope){
    vec3 q=p+.011*sin(8.1*p.yzx+sin(6.5*p.xzy));
    vec4 matrix=texture(carbonate,q*1.78);
    vec3 r=p+.0031*cos(29.*p.zxy+sin(p*23.));
    const mat3 spin=mat3(0.,0.,1.,.8,-.6,0.,.6,.8,0.);
    vec4 pits=texture(carbonate,spin*r*6.27+.17);
    vec4 grit=texture(carbonate,p.zxy*21.92+.048*matrix.a);
    vec4 silt=texture(carbonate,p.yzx*41.37+.027*pits.a);
    // Rotate the slope of each stratum back into world coordinates.
    slope=1.86*(matrix.xyz-.5)+1.75*((pits.xyz-.5)*spin)
         +1.33*(grit.yzx-.5)+.87*(silt.zxy-.5);
    return vec4(matrix.a,pits.a,grit.a,silt.a);
  }

  vec3 carbonatePigment(vec4 stone, vec3 mineral) {
    float red=smoothstep(.58,.74,stone.r-.17*stone.g+.24*mineral.r);
    float leaf=smoothstep(.47,.71,stone.g-.29*stone.r+.38*mineral.g);
    vec3 dye=mix(vec3(.196,.167,.129),vec3(.124,.142,.085),leaf);
    dye=mix(dye,vec3(.173,.096,.083),red);
    vec3 chalk=mix(dye,vec3(.41,.383,.304),smoothstep(.48,.69,stone.b)*.65);
    return chalk*clamp(-.16+.82*stone.r+1.03*stone.g+.52*stone.a,.18,1.55);
  }

  // Stagger rows of calcium cups in the plane of the tissue. The centres
  // wander with the grain rather than sitting on a fixed grid.
  vec3 corallites(vec3 p, vec3 n, vec4 strata, inout vec3 slope) {
    vec3 v=p*219.+.43*sin(p.yzx*89.+sin(p.zxy*68.))+.33*strata.gba;
    float fine=1.-smoothstep(.41,1.19,length(fwidth(v)));
    vec3 axis=abs(n);
    // Use one of three outer tangents according to the strongest normal.
    vec3 u=axis.x>axis.y && axis.x>axis.z ? vec3(0,0,1) : vec3(1,0,0);
    vec3 t=axis.y>axis.z && axis.y>=axis.x ? vec3(0,0,1) : vec3(0,1,0);
    // Ease out before switching axes so seams never slice a corallite.
    float dominant=max(axis.x,max(axis.y,axis.z));
    float second=min(max(axis.x,axis.y),min(max(axis.x,axis.z),max(axis.z,axis.y)));
    fine*=smoothstep(.0,.19,dominant-second);
    vec2 uv=vec2(dot(u,v),dot(t,v));
    uv.x+=.5*mod(floor(uv.y),2.);
    // Vary spacing and diameter within each patch. Leave room at the
    // boundary of each cell so a rim cannot clip into its neighbour.
    vec3 spots=fract(floor(uv).xyx*vec3(.1031,.103,.0973));
    spots+=dot(spots,spots.yzx+33.33);
    spots=fract((spots.xxy+spots.yzz)*spots.zyx);
    vec2 d=(fract(uv)-.5+.31*(spots.xy-.5))*(1.16+.75*spots.z);
    float r=length(d);
    float pit=1.-smoothstep(.055,.24,r);
    float lip=smoothstep(.13,.26,r)*(1.-smoothstep(.26,.40,r));
    float strength=fine*smoothstep(.31,.63,strata.r+.19*strata.b)*(.36+.64*spots.x);
    slope+=strength*(u*d.x+t*d.y)*(2.1*pit-1.3*lip);
    return vec3(1.+strength*(.35*lip-.65*pit));
  }

  vec3 carbonateNormal(vec3 n,vec3 slope) {
    return normalize(n-slope+n*dot(slope,n));
  }
`;
