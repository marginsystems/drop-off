import * as THREE from 'three';

// Cross sections of a lyretail anthias in the coordinate system of
// Storm Martin's photograph. Measurements are pixels along the centreline,
// ventral and dorsal offsets, and half-width. Both flanks share the markings.
export function lyretail() {
  const sections = [
    [0,-2,-2,0],[1,-4,1,1.5],[3,-4.5,5,2.9],[5,-8,10,4.7],[10,-14,19,7.9],[18,-20,27,10],[27,-25,32,13],
    [37,-29,37,15],[49,-32,41,17],[61,-33,41,18],[75,-33,40,17],
    [90,-29,36,15],[106,-22,31,12],[120,-14,24,8],[133,-9,18,5],
    [142,-7,15,4.6],[148,-6.5,14,3.6],[151,-4,11,2.6],[155,-1,7,.96],[157,1,5,.34]
  ];
  const vertices: number[] = [], uv: number[] = [], faces: number[] = [], ray: number[] = [];
  function vertex(x:number, y:number, s:number, sourceS=s, sourceY=y) {
    ray.push(0,0);
    vertices.push(x*.00104, (y-4)*.00093, .094-s*.00111);
    uv.push((200-.836*sourceS-.549*sourceY)/250,1-(51+.549*sourceS-.836*sourceY)/188);
  }
  const sides=14;
  vertex(0,0,0,4,0);
  for(let j=1;j<sections.length;j++) {
    const [s,low,high,depth]=sections[j], mid=(low+high)*.5;
    for(let k=0;k<sides;k++){
      const a=2*Math.PI*k/sides;
      const y=mid+(high-mid)*Math.cos(a);
      vertex(depth*Math.sin(a),y,s,Math.min(s,152),mid+(y-mid)*.964);
      const i=1+(j-1)*sides+k, next=1+(j-1)*sides+(k+1)%sides;
      if(j===1) faces.push(0,next,i);
      else faces.push(i-sides,next-sides,i, i,next-sides,next);
    }
  }
  const last=1+(sections.length-2)*sides;
  for(let k=1;k<sides-1;k++) faces.push(last,last+k,last+k+1);
  // Curved paired rays. Each pair spans a fin from the buried root to
  // the free edge. The motion shader propagates a pulse down the tail.
  const bodyCount = faces.length;
  function fin(rays:number[][], side=0){
    const first=vertices.length/3;
    for(const [k,[s,y,t,z]] of rays.entries()){
      for(let j=0;j<3;j++){
        const f=j/2, v=(1-f)*s+f*t, h=(1-f)*y+f*z;
        const width=side ? side*(12+18*f) : Math.sin(k*.85)*f*1.3;
        vertex(width,h,v,THREE.MathUtils.clamp(v,8,154),THREE.MathUtils.clamp(h*.7,-16,29));
        ray[ray.length-2]=f;
        ray[ray.length-1]=k;
        if(j&&k){
          const i=first+3*k+j;
          faces.push(i-4,i-3,i-1,i-1,i-3,i);
        }
      }
    }
  }
  fin([[138,13,159,22],[143,11,177,29],[146,10,201,35],[150,6,180,21],[149,4,168,9],
    [149,2,166,3],[149,0,169,-5],[143,-3,180,-18],[142,-4,199,-31],[140,-6,175,-24],[137,-8,157,-16]]);
  fin([[36,32,49,42],[54,36,62,48],[68,36,78,51],[85,31,94,49],[106,23,116,45],
    [120,18,130,40],[132,13,138,29],[142,10,140,19]]);
  fin([[90,-23,110,-29],[106,-18,127,-34],[116,-13,134,-29],[127,-9,140,-18],[137,-5,143,-10]]);
  for(const side of [-1,1]){
    fin([[47,6,80,10],[49,4,84,4],[50,1,86,-3],[50,-2,85,-8],[51,-5,82,-13],[50,-7,75,-15],[49,-10,57,-12]],side);
    fin([[56,-24,74,-34],[62,-23,86,-38],[66,-21,77,-31]],side*.4);
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setAttribute('finRay',new THREE.Float32BufferAttribute(ray,2));
  geo.setIndex(faces);
  geo.addGroup(0, bodyCount, 0);
  geo.addGroup(bodyCount, faces.length - bodyCount, 1);
  geo.computeVertexNormals();
  return geo;
}

// The lyretail photo is lit from the upper right. Reduce its baked
// contrast and reflect the water surface on the moving eye and scales.
export const ANTHIAS_GLSL = /* glsl */ `
  vec2 photo=vMapUv*vec2(250.,-188.)+vec2(0.,188.);
  vec2 disc=(photo-vec2(171.,58.5))/vec2(10.4,10.);
  vec3 sight=normalize(cameraPosition-vUwWorldPos);
  vec3 mirror=reflect(-sight,uwNormal);
  float glint=pow(max(0.,dot(mirror,uOceanSunDir)),26.);
  float windowLight=smoothstep(.38,.88,mirror.y);
  float back=smoothstep(.25,.9,uwNormal.y);
  float depth=smoothstep(5.,26.,-vUwWorldPos.y);
  float brightness=dot(lit,vec3(.26,.62,.12));
  vec3 warm=mix(vec3(1.53,.77,.48),vec3(.75,.94,.95),depth);
  lit=mix(lit,brightness*warm,.26+.46*depth);
  lit*=mix(1.,.59,back)*mix(1.,.73,depth);
  float detail=1.-smoothstep(.88,3.8,length(fwidth(photo)));
  vec2 lateral=mat2(.836,.549,-.549,.836)*photo;
  float rows=cos(lateral.y*2.5+1.7*sin(lateral.x*.21));
  float scales=cos(lateral.x*2.24+1.32*rows)*rows;
  float flank=1.-abs(dot(eyeUp,uwNormal));
  lit*=1.+.28*scales*detail*flank;
  lit+=vec3(.051,.094,.106)*(.17*windowLight+.71*glint*exposure)*flank;
  // Carry the gold rays across the caudal peduncle. Transmitted
  // skylight defines the fork even on the far, unlit side of a fish.
  float tail=.836*(200.-photo.x)+.549*(photo.y-51.);
  float base=smoothstep(133.,152.,tail);
  float pale=1.-smoothstep(.3,.97,vane.x);
  float line=.58+.42*cos(vane.y*11.+.37*vane.x);
  float gold=mix(.27,.52,pale)*(.53+.47*line)*(.88+.23*windowLight);
  vec3 membrane=mix(vec3(.46,.24,.051),vec3(.143,.201,.185),depth)*(.33+.67*exposure);
  lit+=diffuseColor.rgb*vec3(.045,.053,.043)*(1.-back);
  lit=mix(lit,lit*.64+membrane*(gold+.37*brightness),max(base,.37*thin));
  gl_FragColor.a=mix(gl_FragColor.a,.51+.34*pale+.11*line,thin*(.4+.56*base));
  float d=length(disc);
  float width=length(fwidth(disc));
  if(d<1.25 && width<.94 && vane.x<.01){
    vec2 lens=mat2(.836,.549,-.549,.836)*disc;
    vec3 eye=normalize(eyeAxis+eyeAlong*lens.x*.72-eyeUp*lens.y*.85);
    vec3 reflection=reflect(-sight,eye);
    float sunspot=pow(max(0.,dot(reflection,uOceanSunDir)),73.);
    float pupil=1.-smoothstep(.45,.61,d);
    vec3 iris=lit*(.66-.54*pupil)+vec3(.028,.018,.009)*(1.-pupil);
    iris+=vec3(.042,.075,.093)*smoothstep(.56,.89,reflection.y)+vec3(.54,.68,.7)*sunspot*exposure;
    lit=mix(lit,iris,(1.-smoothstep(.76,1.13,d))*(1.-smoothstep(.26,.94,width)));
  }
`;
