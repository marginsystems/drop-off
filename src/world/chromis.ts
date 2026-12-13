import * as THREE from 'three';

// Flank, eye and gill markings from Stan Shebs' Chromis viridis 1.jpg.
// The photograph and this mapped adaptation are CC BY-SA 3.0 (reef/CREDITS.txt).
export function chromis() {
  // Source column, dorsal and ventral outlines, and half thickness.
  const sections = [
    [526,234,234,0], [522,214,246,8], [514,191,255,17], [497,162,271,27],
    [485,151,278,33], [474,140,285,38], [465,133,288,41], [456,127,289,43], [445,122,289,45], [435,119,288,47], [405,107,278,50],
    [370,100,267,49], [339,106,255,42], [311,118,241,35], [282,139,224,24],
    [252,154,210,15], [229,158,205,10], [213,154,208,5], [201,152,208,.08],
  ];
  const points: number[] = [], uv: number[] = [], faces: number[] = [], rays: number[] = [];
  function vertex(x: number, y: number, w: number, u: number, v: number, edge=0, ray=0) {
    // Level the swimming axis while retaining the contour of the jaw.
    points.push(w*.000399, (196 + .145*(x-328) - y)*.000403, (x-324)*.00050);
    uv.push(u/600, 1-v/376);
    rays.push(edge,ray);
  }
  const sides = 18;
  vertex(526,234,0,519,234);
  for (let j=1; j<sections.length; j++) {
    const [x,top,bottom,depth] = sections[j];
    const mid = (top+bottom)*.5;
    for (let k=0; k<sides; k++) {
      const a = k*2*Math.PI/sides;
      const y = mid + (top-mid)*Math.cos(a);
      // The tail stock tapers into both lobes. Sample the skin just
      // forward of the fork so the gap never picks up background colour.
      const fork = x===201 ? 16 : x===213 ? 9 : 0;
      const column = x + fork*Math.sin(a)**2;
      const u = THREE.MathUtils.clamp(column, 231, 518);
      const v=mid+(y-mid)*(x<229 ? .75 : .90);
      // A shallow corneal dome on both sides, continuous with the cheek.
      const bulge=4.2*Math.exp(-(((u-458)/16)**2+((v-218)/20)**2));
      vertex(column, y, (depth+bulge)*Math.sin(a), u, v);
      const i = 1+(j-1)*sides+k, next = 1+(j-1)*sides+(k+1)%sides;
      if (j===1) faces.push(0,next,i);
      else faces.push(i-sides,next-sides,i, i,next-sides,next);
    }
  }
  const last = 1+(sections.length-2)*sides;
  for (let k=1; k<sides-1; k++) faces.push(last,last+k,last+k+1);
  // Sweep thin membranes out from the tail stock and the paired roots.
  // Keep the water visible through the fork out of the surface UVs.
  const bodyCount = faces.length;
  function fin(lines: number[][], side=0, tail=false) {
    const start = points.length/3;
    for (const [k,[x,y,u,v]] of lines.entries()) {
      for (let j=0; j<=2; j++) {
        const t=j*.5;
        const width = side ? side*(42+33*t+4*Math.sin(t*Math.PI)) : tail ? .6*t*t*Math.sin(k*.72) : 1.8*t*Math.sin(k*.72);
        const sx = tail ? 231 + 24*t : 261 + 4*k;
        const sy = tail ? 181 + (y-181)*.75 : 170 + 24*t;
        vertex(x+t*(u-x), y+t*(v-y), width, sx, sy, t, k);
        if (j && k) {
          const i=start+3*k+j;
          faces.push(i-4,i-3,i-1, i-1,i-3,i);
        }
      }
    }
  }
  fin([[224,159,117,136],[224,160,85,137],[224,161,60,145],[224,165,127,155],[224,169,164,166],
    [224,176,186,176],[224,183,191,185],[224,189,179,200],[224,194,133,225],
    [224,198,82,257],[224,201,113,248],[224,203,149,233],[224,204,192,216]],0,true);
  fin([[401,120,388,101],[375,117,359,92],[347,122,325,95],[315,133,283,103],
    [292,146,245,91],[287,149,227,85],[278,156,233,104],[266,160,242,116],[246,167,259,148]]);
  fin([[338,238,318,257],[310,230,295,256],[290,218,269,252],[282,214,258,244],[255,202,264,223]]);
  for (const side of [-1,1]) {
    fin([[409,218,359,211],[408,219,336,211],[407,221,326,214],[406,224,321,221],
      [405,227,323,229],[403,230,330,237],[402,233,342,243],[400,236,359,246],[398,237,368,245]],side);
  }
  fin([[410,269,376,302],[401,270,348,311],[390,266,371,283]]);
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setAttribute('finRay',new THREE.Float32BufferAttribute(rays,2));
  geo.setIndex(faces);
  geo.addGroup(0, bodyCount, 0);
  geo.addGroup(bodyCount, faces.length - bodyCount, 1);
  geo.computeVertexNormals();
  // Keep the normals of the tail stock continuous as it
  // narrows into the transparent membrane. A fan cap biases them sideways.
  const normals=geo.getAttribute('normal');
  const n=new THREE.Vector3();
  for(let k=0;k<sides;k++){
    const a=last+k;
    n.fromBufferAttribute(normals,a-sides).normalize();
    normals.setXYZ(a,n.x,n.y,n.z);
  }
  return geo;
}

// The photographic map has highlights from the original camera. Give
// the cornea a reflection tied to the sun and the diver's current bearing.
export const CHROMIS_GLSL = /* glsl */ `
  vec2 mark=vMapUv*vec2(600.,-376.)+vec2(-458.,158.);
  vec2 disc=mark/vec2(18.,21.);
  float d=length(disc);
  float footprint=length(fwidth(disc));
  float blur=clamp(footprint*.55,.038,.71);
  float visible=1.-smoothstep(.33,1.31,footprint);
  vec3 V=normalize(cameraPosition-vUwWorldPos);
  vec3 reflected=reflect(-V,uwNormal);
  float sky=smoothstep(-.14,.98,reflected.y);
  float gleam=pow(max(0.,dot(reflected,uOceanSunDir)),34.);
  float deep=smoothstep(6.,32.,-vUwWorldPos.y);
  float luma=dot(lit,vec3(.21,.68,.11));
  float flank=smoothstep(.06,.31,luma);
  // Darker dorsal scales face the light. Flank scales turn from
  // pearly blue to green while the shoal banks under the surface.
  float back=smoothstep(.015,.69,uwNormal.y);
  vec3 pearl=mix(vec3(.76,.97,1.04),vec3(.36,.61,.68),back);
  lit=mix(lit,luma*pearl,.28+.41*deep);
  lit*=mix(.66,1.04,sky)*mix(1.,.55,deep)*mix(1.,.61,back);
  lit+=vec3(.21,.32,.34)*flank*gleam*exposure*(1.-.45*deep);
  if(d<1.5 && visible>0.){
    // Retain the real irregular pigmentation of the iris. The glossy
    // surface has a steeper curvature than the skin of the head.
    vec2 lens=disc*vec2(1.,-1.);
    float radius=length(lens);
    vec3 outward=normalize(eyeAxis);
    vec3 dome=normalize(outward+eyeAlong*lens.x*.72+eyeUp*lens.y*.78);
    vec3 reflectedEye=reflect(-V,dome);
    float catchlight=pow(max(.0,dot(reflectedEye,uOceanSunDir)),89.);
    float windowLight=smoothstep(.57,.91,reflectedEye.y);
    float pupil=1.-smoothstep(.5-blur,.61+blur,length(disc*vec2(1.07,.91)));
    float flecks=.8+.19*cos(36.*atan(disc.y,disc.x)+sin(d*18.))*(1.-smoothstep(.02,.19,footprint));
    vec3 eye=lit*flecks*(.89-.63*pupil);
    eye+=vec3(.017,.028,.021)*(1.-pupil)*(.51+.49*disc.y);
    eye+=vec3(.031,.053,.067)*windowLight+vec3(.46,.63,.66)*exposure*catchlight;
    eye*=1.-.45*smoothstep(.81,1.,radius);
    lit=mix(lit,eye,visible*(1.-smoothstep(.85-blur,1.1+blur,d)));
  }
`;
