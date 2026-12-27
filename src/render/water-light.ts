import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { SUN_PLANE_DEPTH } from '../world/reef-coating.ts';
import { SWIMMER_SHADOW_GLSL, type OceanUniforms } from './ocean-optics.ts';
import { LOOK } from '../phone.ts';

// Cache the direct light reaching the water in 32 layers along the sun.
// A column represents one ray from the surface, so a moving shadow stays
// aligned through all the layers. The map covers the entire dive.
const { side, turns } = LOOK.waterLight;
const columns = /* glsl */ `
  const vec2 tiles = vec2(8.,4.);
  const vec2 origin = vec2(-64.,-86.);
  const float span = 128.;
  const float plane = ${SUN_PLANE_DEPTH};
  const float spacing = 2.;
  const float resolution = ${side}.;
`;

export function waterLight(ocean: OceanUniforms) {
  const field = new THREE.WebGLRenderTarget(8 * side, 4 * side, {
    format: THREE.RedFormat,
    depthBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  const material = new THREE.ShaderMaterial({
    uniforms: {
      sunDepth: ocean.sunDepth,
      uOceanSunDir: ocean.uSunDir,
      animals: ocean.visitors,
    },
    depthTest: false,
    depthWrite: false,
    vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: /* glsl */ `
      uniform vec3 uOceanSunDir;
      uniform sampler2D sunDepth;
      ${columns}
      ${SWIMMER_SHADOW_GLSL}
      float terrain(vec2 q, float y) {
        vec2 uv = (q+vec2(48.,56.))/96.;
        if(any(lessThan(uv,vec2(.002))) || any(greaterThan(uv,vec2(.998)))) return 1.;
        vec2 d=vec2(.125,-.125)/96.;
        vec4 height=vec4(texture2D(sunDepth,uv+d.xx).r,texture2D(sunDepth,uv+d.xy).r,
                         texture2D(sunDepth,uv+d.yx).r,texture2D(sunDepth,uv+d.yy).r);
        // Compare before averaging. A nearby wall should not bleed into
        // the sunlit water above it when we interpolate between layers.
        return 1.-.23*dot(smoothstep(vec4(y+.13),vec4(y+.94),height),vec4(1.));
      }
      void main(){
        vec2 cell=gl_FragCoord.xy/resolution;
        float y=-dot(floor(cell),vec2(1.,tiles.x))*spacing;
        vec2 q=origin+fract(cell)*span;
        vec2 xz=q+(y+plane)*uOceanSunDir.xz/uOceanSunDir.y;
        vec3 p=vec3(xz.x,y,xz.y);
        float light=terrain(q,y)*movingShade(p);
        gl_FragColor=vec4(light,0.,0.,1.);
      }
    `,
  });
  const quad = new FullScreenQuad(material);
  // Only the shadows of the animals move in it. With several turns each picture draws some of its rows of layers.
  let turn = -1;
  let disposed = false;
  return {
    texture: field.texture,
    reset() {
      turn = -1;
    },
    update(renderer: THREE.WebGLRenderer) {
      if (disposed) return;
      const rows = (4 * side) / turns;
      field.scissorTest = turn >= 0 && turns > 1;
      field.scissor.set(0, Math.max(0, turn) * rows, 8 * side, field.scissorTest ? rows : 4 * side);
      turn = (turn + 1) % turns;
      renderer.setRenderTarget(field);
      quad.render(renderer);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      field.dispose();
      material.dispose();
      quad.dispose();
    },
  };
}

export const WATER_LIGHT_GLSL = /* glsl */ `
  uniform sampler2D lightField;
  ${columns}
  float layer(vec2 uv, float z) {
    vec2 tile=vec2(mod(z,tiles.x),floor(z/tiles.x));
    return texture2D(lightField,(tile+uv)/tiles).r;
  }
  float waterSun(vec3 p, vec3 sun) {
    vec2 uv=(p.xz-(p.y+plane)*sun.xz/sun.y-origin)/span;
    float margin=min(min(uv.x,uv.y),1.-max(uv.x,uv.y));
    if(margin<=.5/resolution)return 1.;
    float z=clamp(-p.y/spacing,0.,30.9999);
    float light=mix(layer(uv,floor(z)),layer(uv,floor(z)+1.),fract(z));
    return mix(1.,light,smoothstep(.5,4.,margin*resolution));
  }
`;
