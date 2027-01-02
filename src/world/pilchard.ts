import * as THREE from 'three';
import {
  OCEAN_OPTICS_GLSL, REEF_SHADOW_GLSL, SWIMMER_SHADOW_GLSL, type OceanUniforms,
} from '../render/ocean-optics.ts';
import { REEF_BOUNCE_CUSTOM_GLSL, REEF_BOUNCE_UNIFORMS } from '../render/reef-bounce.ts';
import { shape } from './packed-assets.ts';

// Cross sections in millimetres, snout to caudal peduncle. Each has its
// own crown, belly and half-width. The lateral line stays nearly straight.
function pilchard() {
  const shape = [
    [98, .6, -1.6, 1.2], [96, 2.8, -3.6, 3.25], [90, 6.6, -7, 5.8],
    [82, 9.9, -10, 7.9], [71, 12.4, -12.8, 9.25], [60, 13.85, -14.8, 9.98],
    [42, 15.6, -16, 10.45], [19, 15.45, -15.9, 9.95], [1, 14.4, -14.8, 9],
    [-22, 12.3, -12.1, 7.3], [-43, 9.1, -8.15, 5.06], [-60, 5.2, -4.65, 3.1],
    [-69, 4.05, -3.95, 1.92], [-76, 4.85, -4.75, 1.22],
  ];
  const xyz: number[] = [], uv: number[] = [], faces: number[] = [];
  const sides=12;
  function point(x:number, y:number, z:number, flank:number, membrane=0) {
    xyz.push(x*.001,y*.001,z*.001);
    uv.push(flank,membrane);
  }
  for (const [i,[z,hi,lo,w]] of shape.entries()) {
    for(let j=0;j<sides;j++) {
      const a=2*Math.PI*j/sides, h=Math.cos(a);
      point(w*Math.sin(a),.5*(hi+lo+(hi-lo)*h),z,h);
      if (!i) continue;
      const u=i*sides+j,v=i*sides+(j+1)%sides;
      faces.push(u-sides,v-sides,u, u,v-sides,v);
    }
  }
  const last=(shape.length-1)*sides;
  for(let j=1;j<sides-1;j++) faces.push(0,j+1,j,last,last+j,last+j+1);

  const bodyEnd=faces.length;
  // Start each fin ray inside the section it emerges from. The forked
  // tail has an extra row to carry the bending wave out to both tips.
  function fin(rays:number[][], side=0, rows=1) {
    const start=xyz.length/3;
    for(const [j,[z,y,t,h]] of rays.entries()) {
      let root=0;
      if(side) {
        const i=shape.findIndex(r=>r[0]<=z);
        const [a,b]=[shape[i-1],shape[i]];
        const k=(a[0]-z)/(a[0]-b[0]);
        const at=(c:number)=>a[c]+(b[c]-a[c])*k;
        const height=(2*y-at(1)-at(2))/(at(1)-at(2));
        root=Math.sign(side)*.86*at(3)*Math.sqrt(1-height*height);
      }
      for(let r=0;r<=rows;r++) {
        const p=r/rows;
        point(root+(side*16-root)*p,y+(h-y)*p,z+(t-z)*p,j/(rays.length-1),.05+.95*p);
        const k=xyz.length/3-1, prev=k-rows-1;
        if(j && r)faces.push(prev-1,prev,k-1,k-1,prev,k);
      }
    }
  }
  fin([[-70,3.6,-98,18],[-74,3.5,-102,18],[-75,2.5,-96,11],[-75,1,-87,4.5],
       [-75,0,-84,0],[-75,-1,-87,-4],[-75,-2.5,-96,-11],[-74,-3.5,-101,-18],[-70,-3.6,-98,-18]],0,2);
  fin([[24,14,12,25],[18,14,9,25.5],[10,13,1,20.5],[1,13,-7,17],[-5,12,-12,15.8]]);
  fin([[-29,-10,-37,-15],[-38,-8,-45,-13],[-47,-6,-52,-10],[-54,-5,-61,-7]]);
  for(const side of [-1,1]) {
    fin([[60,-2,29,-6],[59,-3.5,29,-7.5],[58,-5,36,-10],[57,-6.8,45,-10.4]],side);
    fin([[2,-12,-11,-19],[-1,-12,-13,-18.8],[-5,-12,-16,-16.8]],side*.48);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(faces);
  g.addGroup(0,bodyEnd,0);
  g.addGroup(bodyEnd,faces.length-bodyEnd,1);
  g.computeVertexNormals();
  return g;
}

// Share the three compiled sardine shaders across both schools per ocean uniform set.
const pilchardMaterials = new WeakMap<OceanUniforms, {
  body: THREE.ShaderMaterial;
  membrane: THREE.ShaderMaterial;
  signature: THREE.ShaderMaterial;
}>();

function getPilchardMaterials(ocean: OceanUniforms) {
  const cached = pilchardMaterials.get(ocean);
  if (cached) return cached;
  const body=new THREE.ShaderMaterial({
    uniforms:{
      ...REEF_BOUNCE_UNIFORMS,
      uOceanTime:ocean.uTime, uOceanSunDir:ocean.uSunDir, uOceanCamDepth:ocean.uCamDepth,
      sunDepth:ocean.sunDepth, animals:ocean.visitors,
    },
    side: THREE.FrontSide,
    vertexShader: /* glsl */ `
      attribute vec3 stroke;
      varying vec3 P, N, skin, flankAxis, fishUp;
      varying vec2 marks;
      varying float tint,skyAccess;
      void main() {
        tint=fract(.618034*float(gl_InstanceID));
        vec3 p=position;
        float build=.945+.112*fract(7.17*tint);
        // Paired fins fold rearward on the power stroke. Moving the
        // free edges only preserves their attachment to the bent flank.
        #ifdef MEMBRANE
        if(uv.y>0. && p.x!=0.){
          float flex=(uv.y-.05)*cos(stroke.x-.87+sign(p.x)*.37);
          p.x+=.0022*flex*sign(p.x);
          p.y+=.0017*flex;
        }
        #endif
        p.y*=build;
        float along=clamp((.093-p.z)/.195,0.,1.);
        float a=stroke.x-4.3*along;
        float swing=stroke.y*along*along;
        p.x+=sin(a)*swing;
        vec3 n=normal;
        n.y/=build;
        float slope=(2.*along*stroke.y*sin(a)-4.3*swing*cos(a))/.195;
        n.z+=n.x*slope;
        N=mat3(instanceMatrix)*n;
        flankAxis=normalize(mat3(instanceMatrix)*vec3(1.,0.,slope));
        fishUp=normalize(instanceMatrix[1].xyz);
        skin=position*1000.;
        marks=uv;
        skyAccess=stroke.z;
        vec4 w=instanceMatrix*vec4(p,1.);
        P=w.xyz;
        gl_Position=projectionMatrix*viewMatrix*w;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 P,N,skin,flankAxis,fishUp;
      varying vec2 marks;
      varying float tint,skyAccess;
      ${OCEAN_OPTICS_GLSL}
      ${REEF_BOUNCE_CUSTOM_GLSL}
      ${REEF_SHADOW_GLSL}
      ${SWIMMER_SHADOW_GLSL}
      void main(){
        vec3 n=normalize(N)*(gl_FrontFacing?1.:-1.);
        vec3 sight=normalize(P-cameraPosition);
        vec3 r=reflect(sight,n);
        // Filter detail in millimetres before it gets smaller than one
        // pixel. Keep the broad flank reflection visible from a distance.
        float spread=length(fwidth(skin.yz));
        float width=fwidth(marks.x);
        float coverage=smoothstep(.2,1.42,width);
        float close=1.-smoothstep(.45,3.3,spread);
        float sun=reefSun(P,n)*movingShade(P)*skyAccess;
        float facing=max(0.,dot(n,uOceanSunDir));
        float sky=smoothstep(-.42,.92,r.y);
        float glint=pow(max(0.,dot(r,uOceanSunDir)),19.);
        vec3 c;
        float alpha=1.;
        #ifdef MEMBRANE
          // The membrane transmits light, especially toward its thin edge.
          float ray=cos(56.55*marks.x)*(1.-smoothstep(.018,.092,width));
          float web=smoothstep(.25,1.,marks.y);
          float rim=1.-smoothstep(.0,.16+width,min(marks.x,1.-marks.x));
          float transmission=.5+.5*sight.y;
          float fade=abs(dot(n,sight));
          alpha=clamp(.67-.33*web+.19*rim+.11*ray+.11*(1.-fade),.14,.96);
          c=mix(vec3(.083,.145,.158),vec3(.1,.34,.445),transmission*marks.y);
          c*=.83+.54*sky+.17*ray+.47*rim;
          c+=vec3(.17,.19,.16)*(.54*sky+glint)*(1.-marks.y*.5);
          c*=.72+.3*rim+.19*ray;
        #else
          float y=marks.x, x=skin.z;
          // Bands of reflecting platelets are nearly vertical through
          // the flank. Small changes in pitch move the flash along it.
          vec3 sheet=normalize(flankAxis);
          sheet=dot(n,sheet)<0. ? -sheet : sheet;
          float row=skin.y*2.24;
          float warp=sin(.17*x+.31*row+4.3*tint);
          float rippleRow=sin(row*.37+4.3*tint+warp);
          row+=1.04*warp;
          float scale=cos(row+.44*sin(.48*x))*cos(x*2.5+.7*rippleRow);
          float grain=sin(.41*row+.75*x+sin(.65*x+1.1*row+warp));
          float ripple=sin(x*.139+2.7*tint+y*1.64);
          float pitch=.31+.093*ripple+.058*close*scale;
          vec3 mirror=reflect(sight,normalize(mix(sheet,n,pitch)));
          float gleam=pow(max(0.,dot(mirror,uOceanSunDir)),mix(36.,10.,coverage));
          float sheen=smoothstep(-.24,.91,mirror.y);
          float band=(1.-smoothstep(.33,.88,abs(y)))*smoothstep(-75.,-43.,x)*(1.-smoothstep(52.,76.,x));
          float silver=mix(.115+.87*sky,.12+1.42*sheen,band);
          silver=mix(silver,.196+.713*sheen,coverage);
          float edgeLight=pow(1.-clamp(abs(dot(n,sight)),0.,1.),3.);
          silver*=1.-.41*edgeLight;
          float sunFlash=mix(3.4*glint,7.6*gleam,band);
          float base=.033+.15*tint+.039*ripple;
          float back=smoothstep(base,.64+.084*tint,y);
          vec3 dorsal=mix(vec3(.009,.084,.127),vec3(.021,.125,.092),tint);
          vec3 flank=mix(vec3(.55,.689,.701),dorsal,back);
          flank=mix(flank,vec3(.35,.482,.507),.45*coverage);
          float line=1.-smoothstep(.012,.17+width,abs(y-base));
          flank+=vec3(.019,.117,.164)*line*(1.-coverage);
          flank+=vec3(.182,.16,.093)*exp(-58.*(y+.07)*(y+.07))*(1.-back);
          // Multiplicative relief prevents the scale pattern from carving
          // black zigzags in the darker dorsal pigment.
          float crescent=sin(x*1.8+1.47*cos(row*.74)+tint*3.1);
          flank*=1.+close*(.095*scale+.078*crescent+.124*grain)*(1.-.73*back)+.095*(tint-.5);
          float spots=length(vec2(mod(x+2.1*tint,8.6)-4.3,skin.y-4.6-.66*ripple));
          flank*=1.-(.5+.16*ripple)*(1.-smoothstep(.38,1.64,spots))*step(x,59.)*smoothstep(-63.,-23.,x)*close;
          float cheek=x-61.-.036*skin.y*skin.y;
          float plate=abs(cheek-4.+1.21*sin(skin.y*.38));
          float operculum=(1.-smoothstep(.21,.82,y))*smoothstep(-.95,-.63,y);
          float gill=smoothstep(.0,4.,cheek)*(1.-smoothstep(9.,24.,cheek))*operculum;
          flank=mix(flank,vec3(.3,.469,.483),.64*gill);
          flank*=1.-.53*(1.-smoothstep(.0,1.57+spread,abs(cheek)))*close*operculum;
          flank+=vec3(.24,.229,.165)*exp(-.21*plate*plate)*operculum;
          c=flank*silver;
          c+=vec3(.081,.145,.165)*smoothstep(.32,.9,-y);
          c+=vec3(.014,.071,.102)*sky*back;
          float ink=smoothstep(.26,.85,y)*(.66+.34*warp);
          c+=vec3(.003,.028,.022)*ink*(1.+.74*grain*close);
          // A narrow strip of overlapping reflective scales breaks into
          // small coloured flashes along each shoulder on a bank.
          float crest=y-base-.17-.023*warp;
          float luster=exp(-21.*crest*crest)*(.44+.32*ripple+.24*scale*close);
          float catchLight=.16+.84*sky;
          c+=vec3(.23,.68,.7)*luster*catchLight*sun*(1.-coverage)*smoothstep(-75.,-37.,x);
          // The exposed edges of the gill cover and lateral plates break
          // the bright dorsal stripe into irregular reflected flecks.
          float fleck=smoothstep(.39,.84,grain*.58+scale*.26+.27*rippleRow);
          c+=vec3(.58,.62,.49)*fleck*close*catchLight*(gill+.65*luster);

          float gillEdge=cheek+.65*sin(skin.y*.34+tint*4.);
          float arch=exp(-.19*(gillEdge-4.)*(gillEdge-4.))+.37*exp(-.45*(gillEdge-8.)*(gillEdge-8.));
          float glimmer=(.77+.18*grain*close+.32*ripple)*(.23+.66*sky+glint);
          c+=vec3(.224,.271,.226)*gill*(glint+.29*sky);
          c+=vec3(.24,.287,.231)*glimmer*arch*operculum;
          c+=vec3(.19,.28,.27)*edgeLight*sky;
          c*=1.-.46*smoothstep(.63,.96,-y);
          c+=vec3(.61,.78,.81)*sunFlash*sun*(1.-.82*coverage)*(.48+.52*facing);
          // A pupil behind the reflective iris. Let the eye go dark on
          // turns away from the light, and fade small features with distance.
          if (x>74. && x<91. && spread<7.) {
            vec2 eye=skin.zy-vec2(82.7,1.58);
            float ring=length(eye)*(.957+.092*tint);
            float blur=clamp(.32*spread,.26,2.3);
            float iris=smoothstep(2.08-blur,2.08+blur,ring)*(1.-smoothstep(3.31-blur,3.84+blur,ring));
            // Reconstruct the eye tangent frame from the head coordinates.
            vec3 tangent=normalize(cross(fishUp,flankAxis));
            vec3 lens=normalize(sheet+fishUp*(eye.y*.28)-tangent*(eye.x*.28));
            vec3 eyeReflection=reflect(sight,lens);
            float spark=pow(max(0.,dot(eyeReflection,uOceanSunDir)),13.);
            float eyeSky=smoothstep(.32,.92,eyeReflection.y);
            vec3 orb=vec3(.005,.011,.015)+iris*vec3(.48,.572,.454)*(.27+.68*sky+.21*ripple+.73*spark+.125*grain*close);
            orb+=vec3(.76,.88,.97)*(spark*sun+.143*eyeSky);
            c=mix(c,orb,(1.-smoothstep(3.72-blur,3.99+blur,ring))*(1.-smoothstep(2.9,7.,spread)));
          }
          float lip=skin.y+.84+.014*(98.-x)*(98.-x);
          c*=1.-.68*smoothstep(83.,89.,x)*(1.-smoothstep(.085,.52+.31*spread,abs(lip)))*close;
          c+=vec3(.19,.224,.176)*smoothstep(85.,94.,x)*exp(-.84*(lip+1.)*(lip+1.))*close;
        #endif
        c*=(.172+.178*skyAccess+sun*(.429+.784*facing))*(.76+.24*smoothstep(-.84,.57,n.y));
        c+=sampleReefBounce(P,n,n,vec3(.48,.58,.62))*(.65+.35*skyAccess);
        gl_FragColor=vec4(applyBeerLambertWater(c,P,n,.88*sun),alpha);
      }
    `,
  });
  // Share one set of transforms. Resolve the opaque bodies before the
  // fins so the membranes can transmit water, the reef or another fish.
  const membrane=new THREE.ShaderMaterial({
    uniforms:body.uniforms, vertexShader:body.vertexShader, fragmentShader:body.fragmentShader,
    defines:{MEMBRANE:1},
    transparent:true, depthWrite:false, side:THREE.DoubleSide, forceSinglePass:true,
  });
  const signature=new THREE.ShaderMaterial({
    vertexShader:body.vertexShader,
    defines:{MEMBRANE:1},
    fragmentShader: /* glsl */ `
      varying vec3 P,N;
      void main(){
        vec3 ray=P-cameraPosition;
        float rim=1.-abs(dot(normalize(N),normalize(ray)));
        float signalStrength=1.-smoothstep(2.,18.,length(ray));
        gl_FragColor=vec4(.04,.66,.78,(.025+.088*rim)*signalStrength);
      }
    `,
    transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
  });
  const entry={body,membrane,signature};
  pilchardMaterials.set(ocean,entry);
  return entry;
}

// The travelling bend changes the reflecting plane of each flank. The
// flashes are reflections of the overhead water, never timed emissions.
export function pilchardSchool(ocean: OceanUniforms, count: number) {
  const geometry=shape('sardine',pilchard);
  const stroke=new THREE.InstancedBufferAttribute(new Float32Array(count*3),3);
  stroke.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('stroke',stroke);
  const mats=getPilchardMaterials(ocean);
  const mesh=new THREE.InstancedMesh(geometry,[mats.body,mats.membrane],count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.name='Pacific sardines';
  // The low-intensity bio sense layer shares the exact moving skin and
  // instance buffer. Keep the larger animal silhouettes legible through it.
  const signature=new THREE.InstancedMesh(geometry,mats.signature,count);
  signature.instanceMatrix=mesh.instanceMatrix;
  signature.boundingSphere=mesh.boundingSphere=new THREE.Sphere();
  return {mesh,signature,stroke};
}
