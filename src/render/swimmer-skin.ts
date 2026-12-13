// Fine-scale colour is sampled in undeformed coordinates. These fields use
// the same local metre scale as the authored gill folds and jaw recesses.
export const swimmerSkin = {
  whale: /* glsl */ `
    vec3 q = skinPoint;
    float bend = skinField(q*1.61);
    float cloud = skinField(q*vec3(2.95,3.4,2.21)+.86*bend);
    // Large broken islands on the flanks, stretched along the flow.
    vec3 streak = vec3(q.x,q.y+.081*sin(q.z*1.7)+.154*cloud,q.z);
    float spots = skinField(streak*vec3(10.,12.,7.)+.72*cloud);
    vec2 microSlope=vec2(0.);
    // Follow the stretch of the flank, with the fine texture crossing
    // the larger mottling at a different angle.
    mat3 oblique=mat3(.0,.8,.6, -.8,.36,-.48, -.6,-.48,.64);
    float freckles=skinGrain(oblique*(streak*vec3(29.,37.,21.))+.88*spots,.001,microSlope);
    vec3 flowLine=vec3(q.xy+.006*vec2(spots,freckles),q.z);
    float grain=skinGrain(transpose(oblique)*(flowLine*vec3(188.,164.,112.)),.00026,microSlope);
    float stipple=skinGrain(oblique*(q*391.)+.83*freckles,.000083,microSlope);
    grain+=.44*(stipple-.5);
    // Patches are concentrated over the shoulder and back. Smaller
    // irregular pale islands break up the edge of each darker mark.
    float ax=abs(q.x);
    float headMask=smoothstep(4.85,8.74,q.z);
    float flank=smoothstep(-.46,.54,q.y);
    float ventral=1.-smoothstep(.6,1.64,whaleUv.x);
    float dapple=.33*bend+.32*cloud+.205*spots+.101*freckles+.044*grain;
    float silver=smoothstep(.335,.676,dapple);
    float flecks=.54*freckles+.27*grain+.19*spots;
    float salt=smoothstep(.587,.738,flecks);
    float bloom=smoothstep(.527,.634,.29*cloud+.31*spots+.31*freckles+.09*grain);
    float patches=(.68*salt+.73*bloom)*(.26+.93*silver)*(1.-.48*smoothstep(4.5,6.1,q.z));
    vec3 coat=mix(vec3(.023,.038,.059),vec3(.263,.342,.405),silver);
    coat+=vec3(.295,.29,.277)*patches;
    coat=mix(coat,vec3(.065,.105,.125)*(.56+.88*spots),.58*headMask+.19*(1.-flank));
    coat*=.68+.32*flank;
    coat=mix(coat,vec3(.316,.355,.402)*(.38+1.1*dapple),.74*ventral);

    // Short, broken furrows parallel to the water flow. Blend away the
    // smallest ridges when a pixel covers more than one wrinkle.
    vec3 furrow=vec3(q.x*46.,q.y*82.,q.z*7.5)+spots*1.23+freckles*.62;
    float stria=skinGrain(furrow,.00088,microSlope);
    float weather=smoothstep(.36,.72,.48*bend+.31*freckles+.21*spots);
    coat*=1.+(.17+.55*weather)*(stria-.5)+.28*(freckles-.5);
    float relief=0.;
    float pleatSlope=0.;
    float dz=q.z-5.94;
    float cheekH=q.y-.063+.092*dz-.009*exp(-dz*dz/.009216);
    vec2 lid=vec2(dz/.076,cheekH/.022);
    float ring=length(lid);
    float hood=smoothstep(1.28,1.368,ax)*(1.-smoothstep(.22,.485,abs(dz)));
    float eye=(1.-smoothstep(.79,1.055,ring))*hood;
    {
      float head=smoothstep(5.7,6.12,q.z);
      float seam=whaleUv.y+.0033*(freckles-.5)+.0015*(grain-.5);
      float jaw=(1.-smoothstep(.003,.022,abs(seam)))*head;
      float rim=(1.-smoothstep(.002,.013,abs(seam+.025+.004*(spots-.5))))*head;
      float pad=(1.-smoothstep(.021,.115,abs(seam+.04)))*head;
      coat *= 1.-.61*pad;
      coat=mix(coat,vec3(.28,.3,.31),rim*(.066+.41*freckles+.14*salt));
      coat *= 1.-.954*jaw;
      relief -= .002*jaw;
      // Use arc distance around the throat. Only a partial groove is
      // resolved at silhouettes, so integrate it down to the mean width.
      float theta = whaleUv.x;
      float end = .058*cloud+.035*spots+.055*headMask;
      float throat = (1.-smoothstep(1.25,1.5,theta+end))*
          smoothstep(-.62,2.34,q.z-.89*theta)* (1.-smoothstep(9.91,10.72,q.z));
      // The expandable grooves end before the pectoral insertion.
      throat *= 1.-smoothstep(1.13,1.45,ax);
      float pleat = 21.5*theta+.44*sin(theta*9.+q.z*.13)+.22*bend+.14*cloud+.092*spots+.025*freckles;
      float d = fract(pleat)-.5;
      float breadth = .222+.094*spots+.044*cloud;
      float edge = clamp(abs(d)/breadth,0.,1.);
      float fold = 1.-edge*edge*(3.-2.*edge);
      float sharp = 1.-smoothstep(.12,.56,fwidth(pleat));
      float crease = mix(breadth,fold,sharp);
      coat *= 1.-(.165+.255*spots+.12*grain)*throat*crease;
      // Differentiate the smooth groove profile at this fragment.
      // Differencing two adjacent peaks gave paired dashes in motion.
      float rate = 21.5+3.96*cos(theta*9.+q.z*.13);
      pleatSlope = (.0013+.0026*cloud)*throat*sharp*rate*sign(d)*6.*edge*(1.-edge)/breadth;
      float nasal = abs(ax-(.082-.208*(q.z-6.04)+.234*(q.z-6.04)*(q.z-6.04)));
      float opening = (1.-smoothstep(.003,.023,nasal))*(1.-smoothstep(.134,.277,abs(q.z-6.04)))*
                      smoothstep(.89,1.,q.y);
      coat *= 1.-.956*opening;
      relief -= .008*opening;
      // The socket has a hooded, drooping upper lid and short fan
      // folds behind it. Keep the groove, shadow and skin relief together.
      float foldLine=cheekH-.046+.42*dz*dz+.011*sin(dz*8.)+.006*(freckles-.5);
      float corner=hood*(1.-smoothstep(.03,.125,abs(cheekH)));
      float w=cheekH+.21*dz*dz+.012*spots+.004*freckles;
      float pinch=.008+.026*abs(dz);
      float brow=1.-smoothstep(.001,pinch,abs(foldLine));
      float creases=1.-smoothstep(.001,.012,abs(w+.041));
      creases+=.84*(1.-smoothstep(.001,.012,abs(w-.078)));
      creases+=.61*(1.-smoothstep(.001,.015,abs(w+.085)));
      float furrows=corner*(.66*brow+.33*creases*smoothstep(.03,.12,abs(dz)));
      float edges=hood*(1.-smoothstep(.0,.42,abs(ring-1.36)));
      float socket=hood*(1.-smoothstep(1.,4.12,ring));
      coat*=1.-.39*corner;
      coat*=(1.-furrows)*(1.-.72*socket+.28*edges);
      relief+=.0011*edges-.00185*furrows;
      vec2 disc=lid*vec2(1.45,.8);
      float angular=atan(disc.y,disc.x+1e-6);
      float iris=length(disc);
      float fibers=sin(41.*angular+iris*4.+2.7*stipple)*(1.-smoothstep(.02,.085,length(fwidth(disc))));
      vec3 pigment=vec3(.041,.028,.013)*(.93+.17*fibers+.46*grain);
      pigment*=.27+.73*smoothstep(-.56,.53,-lid.y);
      float aperture=length(disc*vec2(.91,1.43));
      vec3 cornea=mix(vec3(.0012,.0028,.0042),pigment,smoothstep(.55,.67,aperture));
      cornea=mix(cornea,vec3(.004,.008,.011),smoothstep(.82,1.25,iris));
      coat=mix(coat,cornea,eye);
      relief=mix(relief,.0025*(1.-ring*ring),eye);
      float shoulder = length(vec2((q.z-4.56)/1.04,(q.y+.57)/.42));
      coat*=1.-.16*exp(-shoulder*shoulder)*(1.-smoothstep(1.42,1.84,ax));
    }
    // Small pale abrasions and a few interrupted, healed rake marks.
    vec3 scar = vec3(.152,.17,.16)*smoothstep(.65,.88,spots*.58+grain*.42);
    float rake = q.y-.21*q.z+1.21+.031*sin(q.z*4.9)+.024*spots;
    float scrape = min(abs(rake),min(abs(rake-.034),abs(rake+.032)));
    float pale = (1.-smoothstep(.0,.008,scrape))*smoothstep(.8,1.3,q.x)
                 *(1.-smoothstep(.11,.328,abs(q.z-7.62)))*smoothstep(.24,.59,freckles);
    coat += (1.-eye)*(.46*scar + vec3(.105,.091,.083)*pale);
    diffuseColor.rgb = coat*(.88+.23*grain+.12*(freckles-.5));
  `,
  sharkEye: /* glsl */ `
    // The upper lid shades the cornea. Light reaches the lower crescent
    // of the iris even when the dark pupil faces away from the sky.
    vec2 orbit=(skinPoint.zy-vec2(2.2499,-.14965))/vec2(.038,.035);
    float r=length(orbit);
    float eye=(1.-smoothstep(.69,.89,r))*(1.-.76*smoothstep(.18,.79,orbit.y));
    vec2 irisAxis=orbit-vec2(.064,.021);
    float irisR=length(irisAxis);
    float rays=skinField(vec3(irisAxis/max(.02,irisR)*61.,irisR*5.));
    float iris=smoothstep(.49,.54,irisR)*(1.-smoothstep(.725,.805,r));
    diffuseColor.rgb=vec3(.0012,.00145,.0017)+iris*vec3(.013,.019,.016)*(.31+rays);
    diffuseColor.rgb*=.37+.63*eye;
    diffuseColor.rgb+=vec3(.037,.049,.047)*smoothstep(.72,.84,r)*smoothstep(.11,.82,-orbit.y);
  `,
  shark: /* glsl */ `
    vec3 q = skinPoint;
    float a = abs(q.x);
    float cloud = skinField(q*vec3(5.,7.,3.6));
    float coarse = skinField(q*vec3(18.,23.,9.)+cloud);
    vec2 microSlope=vec2(0.);
    float salt=skinGrain(q*vec3(82.,83.,55.)+coarse,.00058,microSlope);
    vec3 tilted=mat3(.0,.8,.6, -.8,.36,-.48, -.6,-.48,.64)*q;
    float fine=skinGrain(tilted*295.,.00016,microSlope);
    float relief=0.;
    float grain = .58*cloud+.29*coarse+.13*salt;

    // Break the countershading line into small islands along the flanks.
    float boundary = -.26+.033*sin(5.2*q.z)+.018*sin(13.*q.z+cloud*3.1);
    boundary += .099*(coarse-.5)+.135*(cloud-.5)+.052*(salt-.5)+.026*(fine-.5);
    boundary = mix(boundary, -.219 - .061*smoothstep(2.30,2.72,q.z)+ .052*(coarse-.5)+.076*(cloud-.5)+.021*(salt-.5),smoothstep(1.52,2.3,q.z));
    float white = 1.-smoothstep(-.012,.014,q.y-boundary);
    // The top of the wing stays dark even as it banks below the belly.
    float wing = smoothstep(.284,.406,a)*(1.-smoothstep(-.417,-.318,q.y))*
                 smoothstep(-.13,.16,q.z)*(1.-smoothstep(1.61,1.78,q.z));
    wing = max(wing,smoothstep(.50,.565,a)*(1.-smoothstep(-.445,-.34,q.y)));
    float pelvic = (1.-smoothstep(-1.09,-.71,q.z))*(1.-smoothstep(-.47,-.39,q.y));
    float root = max(wing,pelvic);
    float axial = smoothstep(-2.35,-2.05,q.z);
    float underside = smoothstep(.118,.343,diffuseColor.g);
    white = mix(underside,white,axial);
    float finWhite = 1.-smoothstep(-.64,-.32,finUp+.12*(salt-.5));
    // Pale flank pigment wraps onto the shoulder before it gives way
    // to the grey upper surface of the pectoral fin.
    float hinge=smoothstep(.41,.527,a+.07*(coarse-.5)+.034*(salt-.5)+.09*(q.z-1.19));
    hinge=mix(1.,hinge,smoothstep(.56,.88,q.z)*(1.-smoothstep(1.53,1.78,q.z)));
    white = mix(white,finWhite*(1.-smoothstep(1.04,1.24,a)),root*(.34+.66*hinge));
    float mid = 1.-smoothstep(.016,.105,abs(q.y-boundary));
    vec3 gray = mix(vec3(.034,.046,.052),vec3(.147,.172,.172),grain);
    gray*=.66+.51*coarse+.245*(salt-.5);
    vec3 belly = vec3(.68,.662,.57)*(.73+.43*grain);
    float pit = length(vec2((a-.388)*13.,(q.y+.45)*16.));
    float crease = exp(-pit*pit)*(1.-smoothstep(.18,.42,abs(q.z-.99)));
    belly *= 1. - .23*crease;
    diffuseColor.rgb=mix(gray,belly,white);
    diffuseColor.rgb*=(.95-.12*root*(1.-smoothstep(.49,.59,a)))+.19*(fine-.5)+.13*(salt-.5);
    diffuseColor.rgb+=mid*axial*(1.-white)*vec3(.019,.023,.02);

    // Recover the rest height before the shoulder was filled out. The
    // shadow belongs in the actual valley between the two lips of a gill.
    float footprint=length(fwidth(q));
    if(q.z>1.002 && q.z<1.74 && a>.237) {
      float shoulder=(q.z-.76)/1.45;
      float bulk=.14*exp(-shoulder*shoulder)+.13*smoothstep(1.65,2.5,q.z);
      float y=(q.y+.205)/(1.+bulk)-.205;
      float flap=smoothstep(.306,.40,a);
      for(int i=0;i<5;i++) {
        float k=float(i);
        float h=(y+.365-.004*k+.009*cos(k*1.7))/(.415-.016*k+.018*sin(1.28*k));
        float mask=smoothstep(0.,.18,h)*(1.-smoothstep(.78,1.,h))*flap;
        float bow=(.062-.007*k)*sin(3.14159*h)+.006*sin(6.28*h+k);
        float d=q.z-(1.62-.128*k+.005*k*k+bow-(.088+.003*k)*h);
        float span=.003+(.009-.00075*k)*mask*(.88+.3*coarse);
        float edge=abs(d+.003*(coarse-.5)+.001*(salt-.5));
        float gap=1.-smoothstep(.001,span+.27*footprint,edge);
        float shade=1.-smoothstep(.002,.031,abs(d+.006));
        float rim=1.-smoothstep(.003,.028,abs(d-.027));
        vec3 inner=mix(vec3(.026,.011,.009),diffuseColor.rgb,.046);
        diffuseColor.rgb*=1.+mask*(.08*rim-.48*shade);
        diffuseColor.rgb=mix(diffuseColor.rgb,inner,gap*mask*min(1.,span/max(.0001,.42*footprint)));
      }
    }
    if(q.z>1.72) {
      vec2 orbit=(q.zy-vec2(2.2499,-.14965))/vec2(.038,.035);
      float r=length(vec2(orbit.x,orbit.y*(1.+.044*orbit.x)+.048*orbit.x));
      float socket=1.-smoothstep(.81,1.37,r+.079*(salt-.5));
      float lip=1.-smoothstep(.02,.139,abs(r-1.04+.033*(coarse-.5)));
      float foldLine=orbit.y+.55-.19*orbit.x-.082*orbit.x*orbit.x+.162*(salt-.5);
      float creaseMask=smoothstep(.98,1.34,r)*(1.-smoothstep(1.47,3.8,r))*smoothstep(-.31,.1,.23-q.x*.6);
      float lid=(1.-smoothstep(.01,.165,abs(foldLine)))*creaseMask*(1.-smoothstep(.4,2.25,orbit.x));
      float shadeLid=1.-smoothstep(.08,.61,abs(foldLine+.29));
      diffuseColor.rgb*=1.-.78*socket-.43*lid-.2*shadeLid*creaseMask;
      diffuseColor.rgb+=vec3(.067,.064,.056)*lip*smoothstep(.26,.97,-orbit.y-.35*orbit.x);
      relief-=.00036*lid;
      // Pore groups wrap around the rostrum on both sides of the head.
      // Stagger the pores in three dimensions. Integrate over the pixel
      // footprint so the smallest pits blend into the surrounding skin.
      vec3 poreCell=q*118.+vec3(.91*coarse,.43*salt,cloud);
      vec3 cell=floor(poreCell);
      vec3 seed=vec3(speck(cell),speck(cell+5.7),speck(cell+22.3));
      vec3 local=fract(poreCell)-.5-.58*(seed-.5);
      float radius=.116+.084*seed.z;
      float pores=1.-smoothstep(radius*.49,radius+.052,length(local));
      pores=mix(pores,.027,smoothstep(.0014,.0041,footprint));
      // Pigment follows the curve under the snout. Fine pores are densest
      // in the darker band around the nares.
      float crown=smoothstep(2.13,2.55,q.z);
      float shade=smoothstep(-.38,-.225,q.y);
      diffuseColor.rgb *= mix(1.,.61-.18*shade+.16*coarse,crown);
      float muzzle=smoothstep(2.27,2.56,q.z)*smoothstep(-.44,-.337,q.y);
      diffuseColor.rgb*=1.-.89*pores*muzzle*(.44+.56*(1.-smoothstep(-.32,-.14,q.y)));
      relief-=.00025*pores*muzzle;
      float slit=(q.z-2.594)/.047;
      float flap=(a-.188+.404*(q.z-2.594)+.007*slit*slit)/.011;
      vec2 nostril=vec2(flap,slit);
      float fold=length(nostril);
      float under=1.-smoothstep(-.254,-.209,q.y);
      float aperture=1.-smoothstep(.28,1.07,fold);
      float edge=1.-smoothstep(.11,.48,abs(fold-1.11));
      diffuseColor.rgb*=1.+under*(.43*edge-.939*aperture);
      relief+=under*.004*exp(-14.*(fold-1.15)*(fold-1.15));
      // The shadow at the back of the gape is baked into the folded mesh.
      #if defined(USE_COLOR_ALPHA) || defined(USE_COLOR)
        float gum=(1.-smoothstep(.07,.88,vColor.r))*smoothstep(2.09,2.32,q.z)*
          (1.-smoothstep(-.296,-.236,q.y));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.149,.076,.064)*(.32+.77*coarse+.31*salt),gum);
        float lipShade=4.*gum*(1.-gum);
        diffuseColor.rgb*=1.-lipShade*(.42-.2*salt);
        relief+=.00072*lipShade;
      #endif
    }
    // Old abrasions cross the pigment line and thin out into the skin.
    // The winding cut on the left cheek sits below two shorter nicks.
    if(q.z>1.57 && q.z<2.36 && a>.19) {
      float jag=.017*(coarse-.5)+.004*(salt-.5)+.0012*(fine-.5);
      float wound;
      float weight;
      if(q.x<0.) {
        float v=q.z-2.042;
        float nick=q.y+.115-.41*v-.74*v*v+jag;
        float score=v+.068-.53*q.y+.019*sin(16.*q.y)+.55*jag;
        wound=min(abs(nick)+.22*max(0.,abs(v)-.122),
                  abs(score)+.22*max(0.,abs(q.y+.128)-.114));
        weight=1.-smoothstep(.099,.177,length(vec2(v,q.y+.119)));
      } else {
        float v=q.z-1.89;
        float mark=q.y+.112+.34*v+.79*v*v+jag;
        float biteMark=q.y+.03-.52*(v+.02)+.7*jag;
        wound=min(abs(mark)+.26*max(0.,abs(v)-.18),
                  abs(biteMark)+.34*max(0.,abs(v+.011)-.046));
        weight=1.-smoothstep(.057,.199,abs(v));
      }
      float width=.0011+.0041*salt+.002*coarse;
      float fade=smoothstep(.20,.33,a)*min(1.,width/max(.0001,.59*footprint));
      float nick=1.-smoothstep(.0003,width+.32*footprint,wound);
      float ridge=1.-smoothstep(.001,.008,abs(wound-width));
      float oldScar=fade*weight*smoothstep(.13,.59,.45*coarse+.55*salt)*(.28+.86*salt);
      diffuseColor.rgb*=1.-.46*nick*oldScar;
      diffuseColor.rgb+=vec3(.098,.084,.073)*(.54*ridge+.13*nick)*oldScar;
      relief-=.00039*oldScar*(nick-.26*ridge);
    }
  `,
  turtle: /* glsl */ `
    vec3 q = skinPoint;
    float a = abs(q.x);
    float cloud = skinField(q*19.);
    float flakes = skinField(q*78.+cloud*.41);
    float pits = skinField(q*321.);
    float shell = (1.-smoothstep(.35,.393,a))*(1.-smoothstep(.328,.397,q.z))*smoothstep(-.059,-.012,q.y);
    float armor = smoothstep(.078,.186,diffuseColor.g+.035*(cloud-.5));
    vec3 keratin = diffuseColor.rgb;
    vec3 plates = keratin*mix(vec3(.43,.36,.34),vec3(.9,.80,.72),armor);
    float growth = .51*cloud+.28*flakes+.21*pits;
    vec3 stain = mix(vec3(.035,.023,.013),vec3(.32,.172,.061),smoothstep(.19,.74,growth));
    vec3 scutes = mix(keratin*vec3(.79,.65,.52),stain,.42);
    float algae = smoothstep(.5,.77,.59*cloud+.24*flakes+.17*pits-.09*q.z);
    scutes = mix(scutes,vec3(.059,.052,.026)*(.31+1.52*flakes),algae*.91);
    float rings = sin(348.*q.z+8.*cloud+34.*sin(14.*q.x)+flakes*.82);
    scutes *= .92+.073*rings+.31*(flakes-.5);
    float orbit = length((q.yz-vec2(.004,.564))/vec2(.027,.024));
    float eyelid = 1.-smoothstep(.86,1.17,orbit+.065*flakes);
    plates = mix(plates,vec3(.054,.034,.02)*(.27+1.24*flakes),eyelid*.9);
    diffuseColor.rgb = mix(plates,scutes,shell);
    float lower = (1.-smoothstep(-.105,-.078,q.y))*(1.-smoothstep(.27,.31,a))*
                  (1.-smoothstep(.36,.44,abs(q.z+.078)));
    float arc = q.z-.57*a*a+.009*cloud;
    float line = min(abs(q.x+.003*sin(35.*q.z)),abs(fract(arc*6.4+.036*flakes)-.5)/6.4);
    vec3 plastron = mix(vec3(.49,.391,.22),vec3(.28,.228,.163),.9*growth);
    plastron *= .46+.54*smoothstep(.0,.005,line);
    diffuseColor.rgb = mix(diffuseColor.rgb, plastron,lower*.92);
    float beak = smoothstep(.569,.68,q.z)*(1.-smoothstep(-.036,.012,q.y));
    diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.39,.28,.156)*(.7+flakes*.6),beak*.55);
    diffuseColor.rgb *= (.54+.43*cloud+.42*flakes+.33*(pits-.5));
    diffuseColor.rgb += vec3(.15,.12,.08)*smoothstep(.74,.88,growth*.44+.56*pits);
  `,
  ray: /* glsl */ `
    // Body-space detail follows the folds without sliding through the water.
    vec3 q = skinPoint;
    float ax = abs(q.x);
    float mottling = skinField(q*vec3(13.,18.,9.));
    float grain = skinField(q*82.+.7*mottling);
    float tooth = skinField(q*523.);
    float fine = 1.-smoothstep(.0007,.0048,length(fwidth(q)));
    vec2 orbit = vec2((ax-.396)*(-.624)+(q.z-1.034)*.782,q.y-.018);
    float eye = (1.-smoothstep(.023,.032,length(orbit*vec2(.9,1.22))))*
                (1.-smoothstep(.021,.032,abs((ax-.396)*.782+(q.z-1.034)*.624)));
    // A little of the underlying radial cartilage shows in the thin fins.
    float wing = smoothstep(.39,.82,ax);
    float run = ax+.76*q.z+.14*sin(3.7*q.z+ax)+.002*grain;
    float stria = sin(116.*run)*.47+sin(224.*run+.73*mottling)*.25+sin(52.*run+.8)*.28;
    stria *= wing*(1.-smoothstep(.005,.022,fwidth(run)));
    float dust = smoothstep(.68,.91,.77*grain+.23*mottling);
    vec3 coat=diffuseColor.rgb;
    coat *= .61+.37*mottling+.39*grain+.4*fine*(tooth-.5)+.11*stria;
    coat += vec3(.018,.017,.016)*dust*(.16+.84*grain);
    coat += vec3(.013,.016,.015)*fine*smoothstep(.73,.9,tooth);
    diffuseColor.rgb = mix(coat,diffuseColor.rgb,eye);
    float relief=(1.-eye)*(.00043*stria+.00084*(grain-.5)+.00033*fine*(tooth-.5)+.00073*dust);
  `,
};
