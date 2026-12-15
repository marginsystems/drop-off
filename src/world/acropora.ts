import { REEF_WATER } from './reef-coating.ts';
import { CARBONATE } from './carbonate.ts';
import { foliose } from './foliose.ts';
import * as THREE from 'three';
import {
  REEF_SHADOW_GLSL,
  SWIMMER_SHADOW_GLSL,
  OCEAN_OPTICS_GLSL,
  type OceanUniforms,
} from '../render/ocean-optics.ts';
import { REEF_BOUNCE_CUSTOM_GLSL, REEF_BOUNCE_UNIFORMS } from '../render/reef-bounce.ts';

// Branches retain their attachment points at every tessellation level.
function skeleton(table: boolean, level: number) {
  const xyz: number[] = [],
    cells: number[] = [],
    index: number[] = [];
  let seed = table ? 778 : 136;
  const r = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const tau = 2 * Math.PI;
  const shoot = (x: number, y: number, z: number, dx: number, dy: number, dz: number, w: number, tips: boolean) => {
    const count = level === 0 ? (tips ? 6 : 9) : level === 1 ? 5 : 4;
    const stages = level === 0 ? [0, 0.4, 0.82, 0.96, 1] : level === 1 ? [0, 0.78, 1] : [0, 1];
    const base = xyz.length / 3,
      bend = r() - 0.5;
    const d = new THREE.Vector3(dx, dy, dz).normalize();
    const u = new THREE.Vector3(d.y, -d.x, 0).normalize();
    const v = new THREE.Vector3().crossVectors(d, u);
    for (let j = 0; j < stages.length; j++) {
      const t = stages[j],
        cr = t * (1 - t) * bend * 0.068;
      // The far section represents the blunt shoulder of the tip.
      // Using the tiny end cap here turns each whole branch into a spike.
      const width = w * (1 - t * 0.31 - (level === 2 ? 0.04 : 0.39) * t ** 13);
      for (let k = 0; k < count; k++) {
        const a = (k * tau) / count;
        const fluted = width * (1 + 0.078 * Math.sin(3 * a + 7 * t + 17 * y) + 0.046 * Math.cos(5 * a - 4 * t));
        const sx = fluted * Math.cos(a),
          sy = fluted * Math.sin(a);
        xyz.push(
          x + dx * t + sx * u.x + sy * v.x + cr,
          y + dy * t + sx * u.y + sy * v.y,
          z + dz * t + sx * u.z + sy * v.z - cr,
        );
        cells.push(
          Math.min(1, 0.18 + (y + dy * t) * 1.04),
          tips ? t ** 4 : 0.15 * t ** 5,
          0.05 * Math.sin(k * 14.32 + y * 47),
        );
        if (!j) continue;
        const i = base + j * count + k,
          l = base + j * count + ((k + 1) % count);
        index.push(i - count, l - count, i, i, l - count, l);
      }
    }
    for (let k = 1; k < count - 1; k++) index.push(base, base + k + 1, base + k);
    const last = base + (stages.length - 1) * count;
    for (let k = 1; k < count - 1; k++) index.push(last, last + k, last + k + 1);
  };
  if (table) {
    foliose(
      (x, y, z, light, growth, face) => {
        xyz.push(x, y, z);
        cells.push(light, growth, face);
      },
      index,
      82454,
      level,
    );
  } else {
    for (let i = 0; i < 22; i++) {
      const a = i * 2.39996 + 0.26 * r(),
        f = Math.sqrt((i + 0.3) / 22);
      const x = Math.cos(a) * f * 0.18,
        z = Math.sin(a) * f * 0.18;
      const dx = x * 3.05,
        dz = z * 3.05,
        dy = 0.53 - 0.29 * f * f + r() * 0.21;
      shoot(x * 0.55, -0.23, z * 0.55, dx + 0.45 * x, dy + 0.23, dz + 0.45 * z, 0.078 - 0.021 * r(), false);
      for (let j = 0; j < 6; j++) {
        const t = 0.31 + j * 0.132,
          phase = 2.4 * j + a + r() * 0.77;
        const px = x * 0.55 + t * (dx + 0.45 * x),
          py = t * (dy + 0.23) - 0.23,
          pz = z * 0.55 + t * (dz + 0.45 * z);
        const lx = 0.17 * Math.cos(phase) + dx * 0.13,
          lz = 0.17 * Math.sin(phase) + dz * 0.13;
        const ly = 0.22 + r() * 0.21 - 0.077 * t,
          rad = 0.033 + r() * 0.026;
        if (level < 2 || j % 2) shoot(px, py, pz, lx, ly, lz, rad, true);
        else r();
        for (let k = 0; k < 6; k++) {
          const s = 0.22 + k * 0.134,
            u = phase + k * 2.4;
          const h = 0.041 + r() * 0.076;
          if (!level)
            shoot(
              px + lx * s,
              py + ly * s,
              pz + lz * s,
              0.061 * Math.cos(u),
              h,
              0.061 * Math.sin(u),
              rad * 0.59,
              true,
            );
          else r();
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
  g.setAttribute('tissue', new THREE.Float32BufferAttribute(cells, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export function acropora(ocean: OceanUniforms, detail: THREE.Texture, surface: THREE.Texture, carbonate: THREE.Data3DTexture, table: boolean) {
  return {
    shape: table ? 'laminar' : 'corymbose',
    geos: [0, 1, 2].map((i) => skeleton(table, i)),
    photo: surface,
    mat: new THREE.ShaderMaterial({
      side: THREE.FrontSide,
      defines: table ? { FOLIOSE: 1 } : {},
      uniforms: {
        ...REEF_BOUNCE_UNIFORMS,
        uOceanTime: ocean.uTime,
        sunDepth: ocean.sunDepth,
        animals: ocean.visitors,
        uOceanSunDir: ocean.uSunDir,
        uOceanCamDepth: ocean.uCamDepth,
        pores: { value: detail },
        carbonate: { value: carbonate },
        polyps: { value: surface },
      },
      vertexShader: `
        attribute vec3 tissue;
        #ifdef FOLIOSE
          varying vec3 crossRib;
        #endif
        varying vec3 P,N,flesh,dye,modelP;
        void main(){
          P=(instanceMatrix*vec4(position,1.)).xyz;
          N=normalize(transpose(inverse(mat3(instanceMatrix)))*normal);
          flesh=tissue; dye=instanceColor; modelP=position;
          #ifdef FOLIOSE
            crossRib=mat3(instanceMatrix)*vec3(-position.z,0.,position.x);
          #endif
          gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
        }`,
      fragmentShader: `
        ${CARBONATE}
      ${OCEAN_OPTICS_GLSL}
        ${REEF_BOUNCE_CUSTOM_GLSL}
        ${REEF_WATER}
        ${SWIMMER_SHADOW_GLSL}
        ${REEF_SHADOW_GLSL}
        uniform sampler2D pores,polyps;
        #ifdef FOLIOSE
          varying vec3 crossRib;
        #endif
        varying vec3 P,N,flesh,dye,modelP;
        void main(){
          vec3 n=normalize(N)*(gl_FrontFacing?1.:-1.);
          vec3 q=modelP*55.+.41*sin(modelP.zxy*58.);
          vec3 cellId = floor(q);
          vec3 shift=.16*sin(cellId*93.46+cellId.zxy*17.21);
          float cell=length(fract(q)-.5+shift);
          float closeup=1.-smoothstep(.15,.82,length(fwidth(q)));
          vec3 pore=texture2D(pores,modelP.xz*2.7+modelP.y*vec2(.8,1.65)).rgb;
          vec3 axis = pow(abs(n),vec3(3.));
          axis /= max(.0001,dot(axis,vec3(1.)));
          vec2 plate = modelP.xz + modelP.y*vec2(.23,-.34);
          plate += .008*sin(14.*plate.yx+sin(20.*plate));
          vec2 chart = vec2(.566,.341)+vec2(.19*plate.x,.064*plate.x+.14*plate.y);
          vec3 buds = texture2D(polyps,chart).rgb;
          vec3 p=P*vec3(2.8,4.1,3.1)+.006*sin(P.zxy*89.);
          vec3 details = texture2D(polyps,vec2(.405,.306)+abs(fract(p.xy)-.5)*vec2(.43,.18)).rgb*axis.z+
                         texture2D(polyps,vec2(.425,.293)+abs(fract(p.xz)-.5)*vec2(.36,.19)).rgb*axis.y+
                         texture2D(polyps,vec2(.393,.282)+abs(fract(p.zy)-.5)*vec2(.34,.21)).rgb*axis.x;
          buds=mix(buds,details,.75);
          float blotch=dot(buds,vec3(.28,.58,.14));
          float rim=smoothstep(.14,.27,cell)*(1.-smoothstep(.27,.43,cell));
          float relief=.82+.48*(pore.z-.67)+closeup*(.34*rim-.32*(1.-smoothstep(.02,.28,cell)));
          vec3 slope;
          vec4 cups=carbonateLayers(P*1.78,slope);
          vec3 calyx=corallites(P,n,cups,slope);
          n=carbonateNormal(n,.57*slope-.38*(pore-.5)*vec3(1.,1.,.19));
          relief*=clamp(.24+.91*cups.g+.67*cups.b,.41,1.48);
          float bands=sin(modelP.y*21.+2.*sin(modelP.x*7.)+cos(modelP.z*13.));
          vec3 tips=vec3(.76,.62,.42);
          vec3 color;
          #ifdef FOLIOSE
            float growth=flesh.y, underside=.5-.5*flesh.z;
            vec2 radial=modelP.xz;
            float r=max(.0001,length(radial));
            float angle=atan(radial.y,radial.x+.000001);
            float span=length(fwidth(radial))/r;
            vec3 tangent=crossRib/max(.0001,length(crossRib));
            // Radial ridges divide as the margin expands. Resolve both
            // scales of fluting independently, including the bare underside.
            float wobble=sin(8.*angle+growth*4.)+.63*sin(17.*angle-3.1*growth);
            float phase=53.*angle+3.2*wobble+6.*growth+17.*modelP.y+1.9*cups.g;
            float fine=phase*2.+3.*cups.r+7.*growth;
            float broad=(1.-smoothstep(.033,.084,span))*smoothstep(.03,.53,growth);
            float narrow=(1.-smoothstep(.015,.045,span))*smoothstep(.33,.91,growth);
            float ribs=broad*sin(phase)+.71*narrow*sin(fine);
            float ribSlope=broad*cos(phase)+.56*narrow*cos(fine);
            n=carbonateNormal(n,tangent*(.27+.12*underside)*ribSlope);
            // Uneven pigment bands follow the advancing margin. Older
            // tissue is darker, especially under neighbouring plates.
            float fleck=sin(23.*modelP.x+5.1*cups.r)*sin(26.*modelP.z+2.2*cups.g+8.*modelP.y);
            float folds=sin(42.*growth+1.8*wobble+3.8*blotch);
            float streak=sin(26.*angle+2.9*wobble+2.*sin(11.*growth)+1.5*cups.r)
                         *smoothstep(.13,.63,growth)*(1.-smoothstep(.035,.13,span));
            float mottling=clamp(.39*cups.r+.48*cups.g+.87*blotch+.11*fleck+.065*folds,0.,1.);
            vec3 ochre=mix(dye,vec3(.202,.107,.064),.45);
            vec3 tissueColor=ochre*mix(vec3(.46,.48,.35),vec3(1.08,1.04,.83),smoothstep(.16,.92,mottling));
            float exposure=clamp(flesh.x,0.,1.);
            float wear=smoothstep(.22,.93,1.-growth+.19*fleck-.27*exposure);
            tissueColor=mix(tissueColor,carbonatePigment(cups,buds),.41*wear);
            vec3 skeleton=vec3(.216,.159,.106)*(.36+.81*cups.g+.39*cups.b+.58*blotch);
            color=mix(tissueColor,skeleton,underside*(.48+.34*growth));
            float width=.014+.017*(.5+.5*sin(13.*angle+11.*modelP.y))+.017*cups.r;
            float band=1.-growth+.029*(cups.g-.5)+.008*ribs;
            float aa=max(.008,.52*fwidth(growth));
            float white=1.-smoothstep(.26*width-aa,1.26*width+aa,band);
            float newGrowth=1.-smoothstep(.1*width,3.7*width+aa,band);
            vec3 margin=mix(ochre,vec3(.66,.56,.47),.43+.32*cups.b);
            color=mix(color,margin,(.22*newGrowth+.68*white)*(.57+.43*exposure)*(1.-.65*underside));
            color*=calyx*(.16+.84*exposure)*(.17+.94*relief)*max(.37,1.+.19*ribs+.087*folds+.07*fleck+.125*streak);
          #else
            color=calyx*mix(dye*vec3(1.19,.96,.89),tips,.57*flesh.y);
            color *= .42+min(1.29,2.36*blotch);
            color += buds*vec3(.051,.047,.032);
            color*=pow(max(.01,flesh.x+flesh.z),1.11)*relief*(.97+.03*bands);
          #endif
          float facing=max(0.,dot(n,uOceanSunDir));
          float sun=surfaceLight(sunFootprint(P,uOceanSunDir),uOceanTime);
          float shade=reefSun(P,n)*movingShade(P);
          vec3 light=vec3(.18,.25,.26)+.092*n.y+(.53+.79*sun)*facing*shade;
          #ifdef FOLIOSE
            // Only the thin outer skeleton transmits light from the sunward side.
            float back=max(0.,-dot(n,uOceanSunDir));
            light*=mix(.45,1.,smoothstep(.16,.86,exposure));
            light+=vec3(.21,.165,.103)*smoothstep(.38,1.,growth)*back*shade*(.48+.83*sun);
            // Scattering through new skeleton softens the narrow shadow at its rim.
            light += vec3(.24,.29,.33)*white*exposure*(.47+.53*shade);
          #endif
          light*=coralIrradiance(P.y);
          light*=vec3(.86,.93,.91)+.64*computeOpticalCaustics(P,n,uOceanSunDir,uOceanTime,shade);
          vec3 lit=color*light+sampleReefBounce(P,normalize(N),n,color)*coralIrradiance(P.y);
          vec3 ray=P-cameraPosition;
          gl_FragColor=vec4(reefWater(lit,ray,length(ray)),1.);
        }`,
    }),
  };
}
