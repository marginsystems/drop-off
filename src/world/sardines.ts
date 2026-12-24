import type { swimmerContacts } from './swimmer-contact.ts';
import * as THREE from 'three';
import type { OceanUniforms } from '../render/ocean-optics.ts';
import { LOOK } from '../phone.ts';
import { REMIX } from '../remix.config.ts';
import { pilchardSchool } from './pilchard.ts';

const V = THREE.Vector3;
const { smoothstep, clamp } = THREE.MathUtils;

// The current wraps around the exposed lip, then doubles back several metres
// deeper. Store samples at equal arc lengths so a bend doesn't stop the shoal.
const channel = new THREE.CatmullRomCurve3([
  new V(1.65,-8.95,-18.65), new V(5.4,-13.2,-20.9), new V(8.7,-14.6,-25.5),
  new V(6,-15.5,-28.2), new V(.5,-13.8,-26.8), new V(-5.3,-11.5,-27.8),
  new V(-8,-10.1,-24.4), new V(-4.2,-8.3,-19.55),
],true);
// The deeper current crosses the whale's path. Both schools circulate
// continuously, including while the diver is in another part of the reef.
const undertow = new THREE.CatmullRomCurve3([
  new V(-5.6,-26.6,-25.2), new V(.2,-26.9,-22.9), new V(7,-25.3,-23.3),
  new V(11,-22.3,-28.3), new V(7,-20.3,-34.8), new V(-2,-22.7,-35.6),
  new V(-10,-25.7,-33.5), new V(-10.6,-27.2,-28.5),
],true);

export function sardineRun(ocean:OceanUniforms, contacts:ReturnType<typeof swimmerContacts>, deep=false) {
  const route=deep ? undertow : channel;
  const length=route.getLength();
  const stations=route.getSpacedPoints(512);
  function watercourse(s:number, p:THREE.Vector3) {
    const t = s * (512/length);
    const i = Math.floor(t);
    return p.lerpVectors(stations[i&511],stations[(i&511)+1],t-i);
  }
  const {share,size,room}=LOOK.sardines;
  const count=(deep ? REMIX.animals.deepSardines : REMIX.animals.sardines)*share;
  const {mesh,signature,stroke}=pilchardSchool(ocean,count);
  let seed=deep ? 673329 : 815163;
  const random=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296;
  // A milling school. The loose fringe sweeps round a denser core.
  // Faster inner turns and a vertical shear keep neighbours exchanging places.
  const fish=Array.from({length:count},(_,i)=>{
    const layer=(random()*2-1)*(.85+.32*random());
    const radius=Math.sqrt(random()*(1-.71*layer*layer))*(random()<.105?1.44:1);
    const angle=(i+random())*2*Math.PI/count;
    return {
      pos:new V(), vel:new V(), heading:new V(), dorsal:new V(0,1,0), push:new V(),
      station:new V(), angle, radius, layer, cover:0, reach:1.32+random()*1.12,
      scale:(.93+random()*.36)*size, phase:random()*6.28, beat:random()*6.28, bank:0,
      startled:-10, lean:0, alerted:false, tilt:0,
    };
  });

  // Linked lists in 25 cm cells. For each nearby pair respond more strongly
  // across the flank than end-on, where the bodies are long and narrow.
  const bins=new Int32Array(128*32*32), link=new Int32Array(count);
  const cell=(x:number,y:number,z:number)=>((x&127)<<10)+((y&31)<<5)+(z&31);
  const delta=new V(), clearance=new V(), sun=ocean.uSunDir.value;
  // A nearby fish can see a neighbour roll before it sees the predator.
  // Carry the response through the same local pairs used for separation.
  // The pause before copying and the recovery period prevent instant relays
  // or a single encounter echoing backwards through the school.
  type Sardine = typeof fish[number];
  function copyTurn(a:Sardine, b:Sardine, t:number) {
    if (t - a.startled < 2.4 || t < b.startled || t - b.startled > .11 || Math.abs(b.lean) < .39) return;
    a.startled = Math.max(t + .006, b.startled + .047 + .008*Math.sin(a.phase));
    a.lean = .965*b.lean;
  }

  // Only neighbours close to touching need another pass when a third fish
  // squeezes between them. Keep the pairs instead of rebuilding the grid.
  const pairs:number[]=[];
  function resolve(a:Sardine,b:Sardine,ha:number,hb:number) {
    const c=a.heading.dot(b.heading);
    let u=clamp((ha-c*hb)/Math.max(.00001,1-c*c),-.08*a.scale,.066*a.scale);
    const v=clamp(c*u-hb,-.08*b.scale,.066*b.scale);
    u=clamp(ha+c*v,-.08*a.scale,.066*a.scale);
    clearance.copy(delta).addScaledVector(a.heading,-u).addScaledVector(b.heading,v);
    const width=.021*(a.scale+b.scale);
    const sq=clearance.lengthSq();
    if (sq<width*width) {
      const d=Math.sqrt(sq);
      const shift=.52*(width-d);
      clearance.multiplyScalar(shift/Math.max(d,1e-8));
      a.pos.add(clearance);
      b.pos.sub(clearance);
      return shift;
    }
    return sq<.0081 ? 0 : -1;
  }
  function separate(t:number) {
    let n=0;
    bins.fill(-1);
    for (let i=0; i<count; i++) {
      const a=fish[i], p=a.pos;
      a.push.set(0,0,0);
      a.cover=0;
      const x=Math.floor(4*p.x), y=Math.floor(4*p.y), z=Math.floor(4*p.z);
      for(let u=x-1;u<=x+1;u++) for(let v=y-1;v<=y+1;v++) for(let w=z-1;w<=z+1;w++){
        for(let j=bins[cell(u,v,w)];j>=0;j=link[j]){
          const b=fish[j];
          delta.subVectors(p,b.pos);
          const d=delta.lengthSq();
          if(d>.061)continue;
          // Opposing fish can have separated centres but intersecting
          // heads or tails. Check the short centreline of each trunk.
          if (t-a.startled < .11) copyTurn(b,a,t);
          if (t-b.startled < .11) copyTurn(a,b,t);
          // Project the neighbour into a soft cone above the flank. A
          // sardine under several others loses its hard sky reflection.
          const h=delta.dot(sun);
          const weight=Math.max(0,1-(d-.84*h*h)*59);
          if(h>0) b.cover+=weight;
          else a.cover+=weight;
          const ha=delta.dot(a.heading), hb=delta.dot(b.heading);
          if (resolve(a,b,ha,hb)>=0) {
            pairs[n++]=i;
            pairs[n++]=j;
          }
          const ahead=.5*(ha+hb);
          const gap=d-.88*ahead*ahead;
          if(gap<.0065) {
            delta.addScaledVector(a.heading,-.42*ahead).addScaledVector(b.heading,-.42*ahead);
            const force=1-Math.sqrt(Math.max(0,gap)/.0065);
            delta.setLength(force*force*1.9);
            a.push.add(delta);
            b.push.sub(delta);
          }
        }
      }
      const k=cell(x,y,z);
      link[i]=bins[k];
      bins[k]=i;
    }
    for(let pass=started?8:11;pass>0;pass--) {
      let largest=0;
      for(let k=0;k<n;k+=2) {
        const a=fish[pairs[k]], b=fish[pairs[k+1]];
        delta.subVectors(a.pos,b.pos);
        largest=Math.max(largest,resolve(a,b,delta.dot(a.heading),delta.dot(b.heading)));
      }
      if(largest<.001)break;
    }
  }

  const target=new V(), aim=new V(), current=new V(), swim=new V();
  const lastPlayer=new V(), drift=new V(), incident=new V(), away=new V(), nose=new V();
  const frame=new THREE.Matrix4(), roll=new THREE.Matrix4(), zero=new V();
  const shade=ocean.visitors.value.slice(deep ? 18 : 12, deep ? 21 : 18);
  const tail=new V(), sweep=new V(), lunge=new V();
  let distance=deep ? -14.3 : -8.08, started=false;

  // Steer out of the *path* of a passing body before it reaches the fish.
  // Pressure builds first at the near edge and decays gradually downstream.
  function part(p:THREE.Vector3, v:THREE.Vector3, body:THREE.Vector3, speed:THREE.Vector3, radius:number) {
    if (p.distanceToSquared(body) > (radius+4.8)**2) return 0;
    away.subVectors(p,body);
    incident.subVectors(speed,v);
    const t=clamp(away.dot(incident)/Math.max(.01,incident.lengthSq()),0,.68);
    away.addScaledVector(incident,-t);
    const gap=away.length();
    if(gap>=radius)return 0;
    const pressure=1-smoothstep(gap,.19*radius,radius);
    aim.addScaledVector(away,pressure*3.25/Math.max(gap,.03));
    return pressure;
  }

  function update(t:number, dt:number, player:THREE.Vector3, shark:THREE.Vector3,
                  snout:THREE.Vector3, caudal:THREE.Vector3, velocity:THREE.Vector3) {
    const pace=(deep ? REMIX.animals.deepSardineSpeed : REMIX.animals.sardineSpeed)+.12*Math.sin(.63*t)+.08*Math.sin(.94*t);
    distance+=dt*pace;
    drift.subVectors(player,lastPlayer);
    if(!started || drift.lengthSq()>1 || dt<=0) drift.set(0,0,0);
    else drift.divideScalar(dt).clampLength(0,6);
    lastPlayer.copy(player);
    function tip(point:THREE.Vector3, motion:THREE.Vector3, current:THREE.Vector3) {
      motion.copy(point);
      point.copy(current);
      motion.subVectors(point,motion);
      if(!started || dt<=0 || motion.lengthSq()>1) motion.copy(velocity);
      else motion.divideScalar(dt).clampLength(0,9);
    }
    tip(nose,lunge,snout);
    // The tail sweeps across the school even as the nose turns away.
    tip(tail,sweep,caudal);
    for(const sh of shade)sh.set(0,0,0,0);
    const bounds=mesh.boundingSphere!;
    const centre=watercourse(distance,bounds.center);
    watercourse(distance+.15,current).sub(centre).setLength(pace);
    const span=(deep ? .74 : 1)*room;
    const stretch=1+.23*Math.sin(.47*t)+.08*Math.sin(1.17*t);
    const slope=.52*Math.sin(.41*t)+.21*Math.cos(.82*t);
    let radius2=0;
    const steer=1-Math.exp(-6*dt), orient=1-Math.exp(-8.1*dt);
    for(let i=0;i<count;i++){
      const f=fish[i], {pos,vel,heading:forward,dorsal}=f;
      const {layer,radius}=f;
      const omega=(deep ? 1.42 : 1.09)-.44*radius;
      f.angle=(f.angle+omega*dt)%(2*Math.PI);
      const wave=f.angle+.38*layer+.24*Math.sin(t*.73+layer*2.6);
      const fold=2*wave-.73*t+.7*layer;
      const r=radius*(1.55+.21*Math.sin(fold)+.17*Math.sin(wave-.42*t));
      const x=r*Math.cos(wave)*stretch;
      const z=r*Math.sin(wave)/stretch;
      const y=1.71*layer+.55*radius*Math.cos(fold)+.24*Math.sin(wave+layer*4-.8*t)+slope*x;
      target.set(x+.44*layer+.46*Math.sin(3*layer+.56*t),y,
                 z+.33*Math.cos(y*1.7+t*.56)).multiplyScalar(span).add(centre);
      // Feed the local water velocity forward. After a split, rejoin the
      // moving stream gradually, retaining momentum in the meantime.
      if(!started) {
        pos.copy(target);
        vel.set(-z*stretch*stretch,-slope*z,x/(stretch*stretch)).multiplyScalar(omega*span).add(current);
        forward.copy(vel).normalize();
      }
      if(started && dt>0) swim.subVectors(target,f.station).multiplyScalar(1/dt);
      else swim.copy(vel);
      f.station.copy(target);
      aim.subVectors(target,pos).multiplyScalar(1.22).clampLength(0,1.54).add(swim.clampLength(0,2.2));
      aim.x+=.18*Math.sin(1.72*t+f.phase);
      aim.y+=.17*Math.cos(f.phase+2.15*t);
      const turn=contacts.turnAtWhale(pos,vel,aim,4.1,f.reach);
      const alarm=Math.max(turn,part(pos,vel,nose,lunge,3.45),part(pos,vel,shark,velocity,2.78),
                           part(pos,vel,tail,sweep,1.72),part(pos,vel,player,drift,2.05));
      aim.add(f.push.clampLength(0,1.45));
      vel.lerp(aim,alarm>0 ? 1-Math.exp(-dt*(6+24*alarm)) : steer).clampLength(0,3.75);
      pos.addScaledVector(vel,dt);
      contacts.clearShark(pos);
      contacts.clearWhale(pos);

      const speed=vel.length();
      // Roll into the turn, allowing the dorsal axis to follow through a dive.
      const angle=(forward.z*vel.x-forward.x*vel.z)/Math.max(.17,speed);
      if (alarm>.17 && !f.alerted && t-f.startled>2.4) {
        f.startled=t;
        f.lean=angle>0 ? -1 : 1;
      }
      f.alerted=alarm>(f.alerted ? .035 : .17);
      const age=t-f.startled;
      const escape=age>=0 && age<.56
        ? smoothstep(age,0,.19)*(1-smoothstep(age,.19,.56)) : 0;
      f.bank+=(clamp(-angle*1.75,-.86,.86)-f.bank)*steer;
      if(speed>.035)forward.lerp(aim.copy(vel).divideScalar(speed),orient).normalize();
      dorsal.y+=(1-dorsal.y)*steer;
      dorsal.x*=1-steer;
      dorsal.z*=1-steer;
      frame.lookAt(forward,zero,dorsal);
      dorsal.setFromMatrixColumn(frame,1);
      const bank=f.bank+.32*Math.sin(wave+.57*fold)+.085*Math.cos(f.phase+2.1*t);
      // Let the flank turn toward the surface, then right the body as the
      // tail resumes its normal stroke. All lighting still comes from the sky.
      const tilt=bank*(1-.58*escape)+f.lean*escape*(1.08+.09*Math.cos(f.phase));
      // A sudden reversal near a vertical dive already turns the local
      // frame quickly. Limit the extra roll relative to that frame.
      const maxRoll=dt*(8.45-6.18*forward.y*forward.y);
      f.tilt=started ? f.tilt+clamp(tilt-f.tilt,-maxRoll,maxRoll) : tilt;
      frame.multiply(roll.makeRotationZ(f.tilt));
      frame.multiplyScalar(f.scale).setPosition(pos);
      frame.elements[15]=1;
      mesh.setMatrixAt(i,frame);
      f.beat=(f.beat+dt*Math.min(47,9+14*speed/f.scale+7*escape))%(2*Math.PI);
      stroke.setXY(i,f.beat,.012+.006*Math.min(speed,2)+.005*escape);
    }
    // Relax the initial random positions once before the first render.
    const transforms=mesh.instanceMatrix.array;
    // A tight split can push two neighbours into a third. Resolve only
    // when needed to keep the normal open-water update to one pass.
    separate(t);
    for(let i=0;i<count;i++){
      const pos=fish[i].pos;
      contacts.clearWhale(pos);
      contacts.clearShark(pos);
      stroke.setZ(i,1/(1+.57*fish[i].cover));
      pos.toArray(transforms,i*16+12);
      radius2=Math.max(radius2,pos.distanceToSquared(centre));
      const sh=shade[Math.floor(fish[i].angle*shade.length/(2*Math.PI))];
      sh.x+=pos.x; sh.y+=pos.y; sh.z+=pos.z; sh.w++;
    }
    for(const sh of shade){
      if(!sh.w) continue;
      sh.x/=sh.w;sh.y/=sh.w;sh.z/=sh.w;
      sh.w/=2460*share;
    }
    bounds.radius=Math.sqrt(radius2)+.17;
    mesh.instanceMatrix.needsUpdate=stroke.needsUpdate=true;
    started=true;
  }
  return {mesh,signature,update};
}
