// The sun map is centred below the surface to include the eastern basin.
// Moving the projection from -9 to -30.75 shifts the existing samples by
// exactly 128 columns and 148 rows with the reef's prevailing sunlight.
export const SUN_PLANE_DEPTH = 30.75;

// Project a mixed crust of coralline algae, coral rubble and living tissue in
// metres. Warp the three planes independently to avoid seams on sloping rock.
export const COATING = `
  uniform sampler2D turf;
  vec3 crustSample(vec2 st) {
    vec2 p = st+.044*sin(st.yx*5.7+cos(st*4.2))+.013*cos(st.yx*17.3);
    vec2 uv = abs(fract(p*.5)-.5)*2.;
    // Sample the reef interior. The bottom margin of garden.jpg contains
    // the photo credit. Ease away from it without shifting the rest of the reef.
    vec2 chart=vec2(.026)+uv*vec2(.933,.677);
    float margin=max(0.,1.-uv.y*5.);
    chart.y+=.048*margin*margin;
    return texture2D(turf,chart).rgb;
  }
  vec3 oceanCrust(vec3 position,vec3 N) {
    vec3 w = pow(abs(N),vec3(5.));
    w /= max(.0001,dot(w,vec3(1.)));
    vec3 p = position*vec3(.56,.72,.62);
    vec3 sampleColor = crustSample(p.xz)*w.y + crustSample(p.xy+.413)*w.z+crustSample(p.zy-.24)*w.x;
    float lum = dot(sampleColor,vec3(.25,.66,.09));
    return mix(vec3(lum),sampleColor,.83)*vec3(.89,.895,.79);
  }
`;

export const BED_PROFILE = `
    // Decode each 16-bit depth before interpolation. Some GPU samplers round
    // the two filtered bytes separately near a carry, leaving serrated seams.
    vec3 bedProfile(highp sampler2D ground,vec2 uv){
      ivec2 size = textureSize(ground,0);
      vec2 at = clamp(uv*vec2(size)-.5,vec2(0.),vec2(size)-1.001);
      ivec2 c = ivec2(floor(at));
      vec2 d = vec2(256.,1.)*(255./1024.);
      float h00=dot(texelFetch(ground,c,0).rg,d);
      float h01=dot(texelFetch(ground,c+ivec2(0,1),0).rg,d);
      float h10=dot(texelFetch(ground,c+ivec2(1,0),0).rg,d);
      float h11=dot(texelFetch(ground,c+ivec2(1,1),0).rg,d);
      vec2 t=fract(at);
      float dx=mix(h10-h00,h11-h01,t.y);
      float dz=mix(h01-h00,h11-h10,t.x);
      return vec3(dx, mix(h00,h01,t.y)+dx*t.x, dz);
    }
`;

// Light traverses the same column of water from young colonies as from
// the rock beneath them. The longer path through open water loses red first.
export const REEF_WATER = `
  // The photographic pigment already includes the shallow water column.
  // Beyond the reef crest the remaining light is increasingly diffuse.
  vec3 coralIrradiance(float y) {
    float d = max(0., -y - 7.);
    return exp(-min(d, 3.)*vec3(.228,.103,.053) - max(d-3.,0.)*vec3(.057,.024,.013));
  }
  vec3 reefWater(vec3 lit, vec3 ray, float range){
    vec3 opticalDepth = max(0.,range-1.49)*vec3(.405,.228,.164);
    vec3 water = computeWaterScatterColor(ray/max(range,.0001),uOceanCamDepth,uOceanSunDir,range);
    float deep = smoothstep(9.,19.,uOceanCamDepth - .5*ray.y);
    water *= mix(.30+.70*smoothstep(1.,9.,range),1.,deep);
    #ifndef TABLE_CORAL
      opticalDepth += .21*max(0.,range-5.);
    #endif
    // Include backscatter between a nearby deep colony and the lens,
    // including the underside of plates against the open water.
    vec3 path = exp(-opticalDepth);
    if (deep > 0.) {
      vec3 column = exp(-range*vec3(.204,.103,.074) - .20*max(0.,range-8.));
      path = mix(path, column, deep);
    }
    return lit*path+water*(1.-path);
  }
`;

// A continuous carbonate substrate across the seabed, outcrops and the
// bases of living colonies. The three textures from the rock scan share
// coordinates so cracks in the pigment coincide with recesses in the relief.
export const LIMESTONE = `
  uniform sampler2D cavities;
  // A slight bend in the bedding breaks the repeating fractures of
  // the source tile. The colour, roughness, relief and cavities stay aligned.
  vec3 rockChart(vec3 p) {
    vec3 layer=.118*sin(p*2.67+sin(2.1*p.yzx));
    return (p+layer+.035*sin(7.3*p.zxy+1.14*sin(p*5.2)))*.83+vec3(.35,.57,.81);
  }
  vec2 exposureMap(vec3 p, vec3 w) {
    return texture2D(cavities,p.zy).rg*w.x + texture2D(cavities,p.xz).rg*w.y
         + texture2D(cavities,p.xy).rg*w.z;
  }
  vec3 encrustedStone(vec3 crag, vec3 flecks, vec3 film, vec4 strata, vec2 arm, float sun) {
    float chalk=smoothstep(.13,.53,crag.g+.17*(strata.r-.5));
    vec3 stone=mix(vec3(.032,.028,.024),vec3(.452,.399,.288),chalk);
    // Overlapping patches of coralline algae, broken at pore edges.
    float turf=smoothstep(.29,.60,.42*strata.r+.18*strata.g+.51*film.g+.24*(arm.g-.65));
    stone*=mix(vec3(1.),vec3(.44,.68,.45),turf*sun);
    float margin=.38*strata.r+.21*strata.g+.19*strata.b+.42*film.r-.34*film.g;
    float rose=smoothstep(.494,.551,margin);
    vec3 pink=mix(vec3(.137,.049,.065),vec3(.36,.191,.222),chalk);
    stone=mix(stone,pink,sun*rose*.83);
    stone+=vec3(.11,.088,.074)*sun*rose*(1.-smoothstep(.5,.54,margin));
    float holes=clamp(-.10+2.03*strata.r+.84*(strata.g-.5),.15,1.45);
    float cavity=.20+.94*pow(arm.r,2.4);
    return stone*holes*cavity*clamp(.47+1.47*flecks.g,.52,1.43);
  }
`;
