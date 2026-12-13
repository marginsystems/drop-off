import * as THREE from 'three';

// Rigid instrument seats surveyed on the five support meshes. Coordinates
// are world metres. Packing depths are millimetres around the 252 mm lip,
// starting on local +X and going towards +Z.
type Seat = { origin:number[]; rotation:number[]; bed:number[] };
const seats:Record<string, Seat> = {
  b1: { origin:[-5.8234, -8.2059, -5.6086], rotation:[0.3123, 0.0182, 0.2014, 0.9282],
    bed:[52,67,80,67,51,50,51,46,49,54,50,46,37,39,49,58,68,76,84,83,80,53,38,42,53,56,55,53,54,55,48,37,44,61,65,64,57,50,50,53,68,83,81,70,69,67,63,53] },
  b2: { origin:[1.9039, -10.6378, -8.8226], rotation:[-0.312, 0.5581, -0.3608, 0.6789],
    bed:[29,16,17,20,26,30,29,26,24,20,18,15,13,12,11,11,12,13,14,15,17,20,23,26,30,34,35,37,35,32,28,26,23,21,18,17,18,17,17,18,18,19,21,23,24,26,27,28] },
  b3: { origin:[1.7534, -11.8472, -14.4526], rotation:[0.11, 0.8461, -0.491, 0.1758],
    bed:[64,62,61,60,59,60,59,58,57,56,55,54,54,53,53,52,52,51,52,53,53,54,55,56,58,60,62,65,67,62,53,50,52,54,55,56,56,56,56,55,54,52,16,19,47,48,57,65] },
  b4: { origin:[1.3956, -25.1251, -15.8117], rotation:[0.0871, 0.666, -0.6508, -0.3538],
    bed:[13,14,13,12,11,11,11,10,10,11,11,11,12,12,12,12,12,12,12,12,12,11,11,13,13,14,14,15,16,16,16,16,16,15,14,12,11,11,11,11,11,12,12,12,13,13,13,13] },
  b5: { origin:[-4.5293, -32.6022, -18.9187], rotation:[-0.188, -0.4341, -0.1348, 0.8706],
    bed:[67,68,72,59,40,28,23,24,32,46,65,89,103,96,89,84,78,72,66,63,61,61,62,61,61,61,62,65,69,77,88,90,88,85,83,79,73,68,63,61,58,57,57,57,59,61,63,67] },
};

// The same projection shadows rock, living colonies, terrain and the hull.
// Restrict each shader to just the fasteners on that substrate.
export function foundationShade(...ids:string[]) {
  const calls=ids.map(id=>{
    const {origin,rotation}=seats[id];
    const axis=new THREE.Vector3(0,1,0).applyQuaternion(new THREE.Quaternion().fromArray(rotation).normalize());
    return `shade *= atSeat(p-vec3(${origin.join(',')}),vec3(${axis.toArray().map(x=>x.toFixed(5)).join(',')}));`;
  });
  return `
    float atSeat(vec3 d,vec3 axis) {
      if(dot(d,d)>.24) return 1.;
      float h=dot(d,axis);
      float r=length(d-axis*h);
      float contact=(1.-smoothstep(.235,.319,r))*(1.-smoothstep(.05,.158,abs(h+.035)));
      return 1.-.56*contact-.19*(1.-smoothstep(.22,.43,r))*(1.-smoothstep(.06,.22,abs(h)));
    }
    float seatShade(vec3 p) {
      float shade=1.;
      ${calls.join('\n      ')}
      return shade;
    }`;
}

export function fitBase(id:string, pod:THREE.Group, base:THREE.Group, seal:THREE.Material) {
  const seat=seats[id];
  if (seat) {
    pod.position.fromArray(seat.origin);
    pod.quaternion.fromArray(seat.rotation).normalize();
  }
  base.name=id+'-socket';
  base.position.copy(pod.position);
  base.quaternion.copy(pod.quaternion);
  // Cast a compressible bedding compound down to the uneven surface.
  // The skirt rolls in under the flange and buries its lower edge.
  const depths=seat?.bed ?? Array(48).fill(50);
  const packing=new THREE.LatheGeometry(
    [[0,-1],[.234,-1],[.249,-.91],[.252,-.6],[.247,-.18],[.232,.005],[0,.005]]
      .map(([r,h])=>new THREE.Vector2(r,h)), depths.length, Math.PI/2);
  const p=packing.attributes.position;
  for(let i=0;i<p.count;i++){
    const k=Math.floor(i/7)%depths.length;
    const y=p.getY(i);
    if(y<0) {
      const drop=.001*depths[(depths.length-k)%depths.length];
      p.setY(i,y*(drop+.022)-.018*Math.pow(-y,6));
    }
  }
  packing.computeVertexNormals();
  base.add(new THREE.Mesh(packing,seal));
}

// Uneven colonies on the lip, in protected corners and along the ribs.
// One indexed mesh per surface, with a dark recessed opening in each shell.
export function fouling(seed:number, fixed:boolean) {
  const pos:number[]=[], colors:number[]=[], profiles:number[]=[], indices:number[]=[];
  const random=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
  const count=10;
  const profile=[[1.05,-.25,.32],[.96,.14,.61],[.55,.81,1.],[.37,.84,.82],[.25,.52,.22],[0,.4,.06]];
  const origin=new THREE.Vector3(), p=origin.clone(), q=new THREE.Quaternion(), up=new THREE.Vector3(0,1,0);
  for(let patch=0;patch<(fixed?12:5);patch++){
    const a=random()*Math.PI*2, y=.135+.12*random();
    const number=4+Math.floor(11*random());
    for(let i=0;i<number;i++){
      const theta=a+(random()-.5)*(fixed?.41:.24);
      const r=(fixed?.005:.0035)+(fixed?.012:.008)*random()**2;
      const c=Math.cos(theta), s=Math.sin(theta);
      if(fixed) {
        const rim=.184+.051*random();
        origin.set(c*rim,.057,s*rim);
        q.identity();
      } else {
        const h=y+.077*(random()-.5);
        const rim=.154-.022*(h-.14);
        origin.set(c*rim,h,s*rim);
        q.setFromUnitVectors(up,p.set(c,.028,s).normalize());
      }
      const start=pos.length/3, height=.72+random()*.77, tint=.44+.55*random();
      const tone=new THREE.Color(0xc8b1a0).lerp(new THREE.Color(0x878357),random()).multiplyScalar(tint);
      for (let k=0;k<profile.length;k++) {
        const [w,h,occlusion]=profile[k];
        for(let j=0;j<count;j++){
          const phi=j*2*Math.PI/count, rad=w*(.89+.21*random());
          const x=rad*Math.cos(phi),z=rad*Math.sin(phi);
          p.set(x+.19*h,h*height*(.86+.27*random()),z).multiplyScalar(r).applyQuaternion(q).add(origin);
          pos.push(p.x,p.y,p.z);
          colors.push(tone.r*occlusion,tone.g*occlusion,tone.b*occlusion);
          profiles.push(x,z,.98);
          if(k>0){
            const l=start+(k-1)*count+j, m=start+(k-1)*count+(j+1)%count;
            indices.push(l,l+count,m,m,l+count,m+count);
          }
        }
      }
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  g.setAttribute('profile',new THREE.Float32BufferAttribute(profiles,3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

// Sweep the swimmer against the rim of each disc. A sphere at the centre
// would push a diver travelling across the flat top sideways.
export function includeSockets(
  slide:(p:THREE.Vector3,v:THREE.Vector3,radius?:number)=>void,
  stations:{group:THREE.Group}[],
) {
  const mounts=stations.map(({group})=>({
    centre:group.position,
    axis:new THREE.Vector3(0,1,0).applyQuaternion(group.quaternion),
  }));
  const delta=new THREE.Vector3();
  return (p:THREE.Vector3,v:THREE.Vector3,radius=.215)=>{
    for(const {centre,axis} of mounts) {
      if(p.distanceToSquared(centre)>(.3+radius)**2) continue;
      delta.subVectors(p,centre);
      const h=delta.dot(axis);
      delta.addScaledVector(axis,-h);
      const r=delta.length();
      delta.setLength(Math.max(0,r-.254)).addScaledVector(axis,h-THREE.MathUtils.clamp(h,-.082,.077));
      const dist=delta.length();
      if(dist>=radius) continue;
      if(dist>.0001) delta.divideScalar(dist);
      else delta.copy(axis);
      p.addScaledVector(delta,radius-dist);
      v.addScaledVector(delta,-Math.min(0,delta.dot(v)));
    }
    slide(p,v,radius);
  };
}
