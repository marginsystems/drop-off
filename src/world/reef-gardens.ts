import { REEF_RADIANCE } from './reef-surface.ts';
import { crabSpots } from './reef-colonies.ts';
import { loadColonies, colonyTissue } from './living-crust.ts';
import { sponges } from './sponges.ts';
import { loadPicture } from './packed-assets.ts';
import { acropora } from './acropora.ts';
import * as THREE from 'three';
import type { BeaconDef, ObstacleSphere } from './seabed-and-reef.ts';
import { shell } from './living-reef.ts';
import type { ReefContact } from './reef-contact.ts';
import type { Hidden } from './reef-visibility.ts';
import {
  REEF_SHADOW_GLSL,
  type OceanUniforms,
} from '../render/ocean-optics.ts';

// A chart covers a solid, including the underside. Light and pigment use
// different coordinates so swimming past the colony never changes its markings.
const species = [
  ['thicket', 'flores', 1.22, 0.98, 0.87],
  ['finger', 'flores', 1.27, 1, 0.95],
  ['lagoon', 'garden', 1, 0.89, 0.76],
  ['violet', 'garden', 1, 0.87, 0.82],
  ['brush', 'redsea', 2.95, 0.71, 0.51],
  ['bush', 'redsea', 2.67, 0.77, 0.58],
  ['leather', 'soft', 2.34, 0.96, 0.74],
  ['massive', 'samoa', 1.23, 1, 0.87],
] as const;

export async function gardenLibrary(
  uniforms: OceanUniforms,
  limestone: THREE.Texture,
  detail: THREE.Texture,
  carbonate: THREE.Data3DTexture,
  bedLayers: Record<string, THREE.IUniform>,
) {
  const photos = new Map<string, Promise<THREE.Texture>>();
  const colonies = loadColonies();
  const surface = loadPicture('./reef/table.webp');
  const kinds = await Promise.all(
    species.map(async ([shape, image, r, g, b]) => {
      if (!photos.has(image))
        photos.set(
          image,
          image === 'samoa' ? Promise.resolve(limestone) : loadPicture('./reef/' + image + '.webp'),
        );
      const [photo, ...geos] = await Promise.all([
        photos.get(image)!,
        shell(shape),
        shell(shape + '-mid'),
        shell(shape + '-far'),
      ]);
      photo.colorSpace = THREE.SRGBColorSpace;
      photo.anisotropy = 8;
      for (const geo of geos) geo.computeVertexNormals();
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          ...bedLayers,
          uOceanTime: uniforms.uTime,
          uOceanSunDir: uniforms.uSunDir,
          animals: uniforms.visitors,
          sunDepth: uniforms.sunDepth,
          uOceanCamDepth: uniforms.uCamDepth,
          tissue: { value: photo },
          pores: { value: detail },
          carbonate: { value: carbonate },
          balance: { value: new THREE.Vector3(r, g, b) },
        },
        vertexShader: `
        varying vec3 positionW, normalW, pigment, chart;
        varying float rootDepth;
        attribute float coverage;
        void main() {
          vec4 P = instanceMatrix*vec4(position,1.);
          positionW=P.xyz;
          rootDepth=clamp(length(instanceMatrix[1].xyz)*.32,.021,.105);
          normalW=normalize(transpose(inverse(mat3(instanceMatrix)))*normal);
          pigment=instanceColor;
          chart=vec3(uv,coverage);
          gl_Position=projectionMatrix*viewMatrix*P;
        }
      `,
        fragmentShader: `
        ${REEF_RADIANCE}
        ${REEF_SHADOW_GLSL}
        varying vec3 positionW, normalW, pigment, chart;
        varying float rootDepth;
        uniform sampler2D tissue, pores;
        uniform vec3 balance;
        void main(){
          float radius = distance(cameraPosition,positionW);
          vec3 N=normalize(normalW);
          vec3 base=texture2D(tissue,chart.xy).rgb*balance;
          // Calcified substructure and sediment on exposed sides.
          vec3 axis=pow(abs(N),vec3(4.));
          axis/=max(.001,dot(axis,vec3(1.)));
          vec3 m=positionW*.63+.021*sin(positionW.zxy*9.);
          vec3 shell = texture2D(tissue,vec2(.37,.12)+abs(fract(m.xy)-.5)*.51).rgb*axis.z
            + texture2D(tissue,vec2(.18,.16)+abs(fract(m.yz)-.5)*.66).rgb*axis.x
            + texture2D(tissue,vec2(.39,.27)+abs(fract(m.xz)-.5)*.59).rgb*axis.y;
          base=mix(base,shell*balance,.23+.53*(1.-chart.z));
          float luma=dot(base,vec3(.22,.68,.10));
          base=mix(vec3(luma),base,.79)*pigment;
          vec2 microUV=chart.xy*vec2(14.,11.);
          vec3 grit=texture2D(pores,microUV).rgb;
          float closeup=1.-smoothstep(.9,3.7,radius);
          vec3 fine;
          vec4 pores3=carbonateLayers(positionW*1.37,fine);
          vec3 n=carbonateNormal(N,.52*fine-vec3(grit.xy-.5,grit.z-.93)*.43);
          base*=clamp(.36+.69*pores3.g+.58*pores3.b,.43,1.47);
          float sky=clamp(.36+.64*n.y,0.,1.);
          float shade=reefSun(positionW,N)*movingShade(positionW);
          float direct=max(0.,dot(n,uOceanSunDir))*shade;
          float caustic=surfaceLight(sunFootprint(positionW,uOceanSunDir),uOceanTime);
          // Light scattered back from the water and nearby stone reaches
          // the unpigmented underside, even below the sunlit shelf.
          float root=mix(.134,.44,smoothstep(18.,38.,-positionW.y));
          root=mix(root,1.,pow(clamp(chart.z,0.,1.),1.47));
          vec3 scatter=mix(vec3(.14,.21,.25),vec3(.50,.57,.60),sky);
          float detail=1.+closeup*(grit.z-.92)*.79;
          vec3 lit=pow(max(base,vec3(.0)),vec3(1.13))*root*detail*
             (scatter+(.45+caustic*.68)*direct)*.93;
          lit+=sampleReefBounce(positionW,N,n,base)*root;
          vec3 color=applyBeerLambertWater(lit, positionW, n, .51*root*shade);
          vec2 at=(positionW.xz+vec2(48.,56.))/96.;
          vec3 profile=bedProfile(ground,at);
          vec3 floorN=normalize(vec3(profile.x,96./float(textureSize(ground,0).x),profile.z));
          float gap=(positionW.y+profile.y)*floorN.y;
          float fringe=rootDepth*clamp(.78+grit.r*.54+pores3.y*.12,.65,1.28);
          if(gap<fringe){
            float coat=1.-smoothstep(.001,fringe,gap);
            color=mix(color,reefRadiance(positionW,floorN),coat);
          }
          gl_FragColor=vec4(color,1.);
        }`,
      });
      return { geos, mat, shape, photo };
    }),
  );
  const [polyps, models] = await Promise.all([surface, colonies]);
  const mat = colonyTissue(uniforms, kinds[2].photo, detail, carbonate);
  polyps.colorSpace = THREE.SRGBColorSpace;
  polyps.anisotropy = 8;
  return [
    ...kinds,
    acropora(uniforms, detail, polyps, carbonate, false),
    acropora(uniforms, detail, polyps, carbonate, true),
    sponges(uniforms, detail, kinds[3].photo, false),
    sponges(uniforms, detail, kinds[3].photo, true),
    ...models.map((m) => ({ ...m, mat, photo: kinds[2].photo })),
  ];
}

export type Site = { pose: THREE.Matrix4; hue: THREE.Color; size: number; center: THREE.Vector3; rooted?: boolean };
const shadowThreshold = .105;
type Library = Awaited<ReturnType<typeof gardenLibrary>>;
const up = new THREE.Vector3(0, 1, 0);
// Lowest centre-axis surface hit across the three detail meshes of each
// species (in local units). Keep the root just inside every shell.
const crownHeight = [.702, .934, .677, .579, .878, .597, .626, .793];
export function reefGardens(
  library: Library,
  scene: THREE.Object3D,
  bed: ReefContact,
  beacons: BeaconDef[],
  obstacles: ObstacleSphere[],
  slide: (position: THREE.Vector3, velocity: THREE.Vector3, radius: number) => void,
  crest?: THREE.Group,
) {
  let seed = 20655;
  const dice = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const group = new THREE.Group();
  group.name = 'ReefGardens';
  const stock = library.findIndex((kind) => kind.shape === 'cauliflower');
  const holdfasts: THREE.Vector4[] = [];
  const sites: Site[][] = library.map(() => []);
  const dummy = new THREE.Object3D();
  const normal = new THREE.Vector3(),
    point = new THREE.Vector3();
  const reserved = beacons.map((b) => new THREE.Vector3(...b.pos));
  const probe = new THREE.Vector3(),
    still = new THREE.Vector3(),
    target = new THREE.Vector3();
  // Preserve the existing scatter sequence when a proposed daughter
  // moves onto the exact parent surface or loses its support near a beacon.
  const clearSite = (pos: THREE.Vector3, radius: number, vertical: number) =>
    pos.y + radius * vertical <= -1.72 &&
    !reserved.some((p) => p.distanceToSquared(pos) < (radius + 0.62) ** 2);
  // A garden and the older crest scatter can occupy the same rock face.
  // Keep the open water above a plate free of unrelated shoots. In a tight
  // gap grow a smaller daughter colony, still anchored at its original root.
  const anchors: Pick<Site, 'center' | 'size'>[] = [];
  const crowns: { center: THREE.Vector3; radius: number; local: THREE.Matrix4; plate: boolean }[] = [];
  function reserve(pose: THREE.Matrix4, plate: boolean) {
    const center = new THREE.Vector3(0, plate ? .18 : .36, 0).applyMatrix4(pose);
    const local = pose.clone().invert();
    crowns.push({ center, local, plate, radius: pose.getMaxScaleOnAxis() });
  }
  for (const mesh of crest?.children ?? []) {
    if (!(mesh instanceof THREE.InstancedMesh) || mesh.name !== 'FoliosePlates') continue;
    for (let i = 0; i < mesh.count; i++) {
      const pose = new THREE.Matrix4();
      mesh.getMatrixAt(i, pose);
      anchors.push({ center: new THREE.Vector3().setFromMatrixPosition(pose), size: 0.42 * pose.getMaxScaleOnAxis() });
      pose.multiply(new THREE.Matrix4().makeTranslation(0, .038, 0)).scale(new THREE.Vector3(.53, .53, .53));
      reserve(pose, true);
    }
  }
  const local = new THREE.Matrix4();
  function roomForCrown(kind: number, pose: THREE.Matrix4) {
    const radius = pose.getMaxScaleOnAxis();
    const p = library[kind].geos[2].getAttribute('position');
    target.set(0, kind === 9 ? .18 : .36, 0).applyMatrix4(pose);
    for (const other of crowns) {
      if (!other.plate && kind !== 9) continue;
      if (target.distanceToSquared(other.center) > (other.radius + radius) ** 2) continue;
      local.multiplyMatrices(other.local, pose);
      // Test the contour in the neighbour's own growth plane. Checking
      // only the two origins misses tips growing through a tilted shelf.
      for (let k = 0; k < p.count; k += 2) {
        probe.fromBufferAttribute(p, k).applyMatrix4(local);
        const h = other.plate ? (probe.y - .18) / .275 : (probe.y - .36) / .53;
        if ((probe.x ** 2 + probe.z ** 2) * (other.plate ? 1.46 : 1.91) + h*h < 1) return false;
      }
    }
    return true;
  }
  const substrate = (
    type: number,
    pos: THREE.Vector3,
    outward: THREE.Vector3,
    radius: number,
    vertical: number,
    shade: number,
    rooted: boolean,
    encrusting = false,
    hull = false,
    parent?: { kind: number; pose?: THREE.Matrix4 },
  ) => {
    if (!clearSite(pos, radius, vertical)) return;
    if (parent?.pose) pos.set(0, crownHeight[parent.kind], 0).applyMatrix4(parent.pose);
    const sponge = type === 10 || type === 11;
    const branches = type >= 8;
    dummy.position
      .copy(pos)
      .addScaledVector(
        outward,
        -radius *
          (encrusting ? 0.155 : sponge ? 0.078 : branches ? 0.076 : rooted ? 0.243 : 0.337) *
          vertical,
      );
    let direction = outward;
    if (branches && !sponge && !hull) {
      // On the wall the holdfast follows the stone but the plate grows
      // across the light field. Keep some outward rake on steep faces.
      const lift = type === 9
        ? 0.69 + 0.08 * THREE.MathUtils.smoothstep(-pos.y, 12, 32)
        : THREE.MathUtils.clamp(outward.y + 0.36, 0, 0.52);
      direction = outward.clone().lerp(up, lift).normalize();
    }
    dummy.quaternion.setFromUnitVectors(up, direction);
    dummy.rotateY(dice() * Math.PI * 2);
    // Let the widest shelf open into the current on a steep wall.
    if (type === 9 && !hull && outward.y < .65) {
      const outwardLocal = outward.clone().applyQuaternion(dummy.quaternion.clone().invert());
      dummy.rotateY(.22 - Math.atan2(outwardLocal.z, outwardLocal.x) + .49 * Math.sin(13 * pos.y));
    }
    dummy.rotateX((dice() - 0.5) * (sponge ? 0.08 : 0.25));
    dummy.scale.set(radius, radius * vertical, radius * (0.64 + 0.46 * dice()));
    dummy.updateMatrix();
    const hue = new THREE.Color(
      0.77 + 0.49 * dice(),
      0.81 + 0.29 * dice(),
      0.73 + 0.38 * dice(),
    ).multiplyScalar(shade);
    if (branches) {
      const tones =
        type >= 10
          ? [0xd79542, 0xb74623, 0xc56a38, 0xb77751, 0xb5773f, 0xb76249, 0x965335]
          : type === 9
            ? [0xa0654e, 0xba8470, 0xc69065, 0x987762]
            : [0xa38961, 0x9a6159, 0xba8b63, 0x81596b, 0x8a8968, 0xc09874];
      hue.multiply(new THREE.Color(tones[Math.floor(dice() * tones.length)]));
    }
    // Finish consuming the pose and pigment samples before rejecting.
    if (parent && (!parent.pose || !clearSite(pos, radius, vertical))) return;
    // A broad colony growing off the lip of a ledge can expose its
    // entire buried side through the next face. Fit the holdfast inside
    // the rock, checking all around it, not just at the centre sample.
    if (!branches && !rooted && !hull && !encrusting) {
      const anchor = dummy.position.clone();
      const width = dummy.scale.clone();
      let supported = false;
      for (const scale of [1, .69, .43]) {
        dummy.position.lerpVectors(pos, anchor, scale);
        dummy.scale.copy(width).multiplyScalar(scale);
        dummy.updateMatrix();
        supported = true;
        for (let i = 0; i < 8; i++) {
          const angle = i * Math.PI / 4;
          target.set(.72 * Math.cos(angle), -.14, .72 * Math.sin(angle)).applyMatrix4(dummy.matrix);
          if (target.y > bed.stoneTop(target.x, target.z) + .018 && target.y > bed.height(target.x, target.z)) {
            supported = false;
            break;
          }
        }
        if (supported) break;
      }
      if (!supported) return;
      radius = dummy.scale.x;
    }
    if (sponge || hull) {
      // Allow smaller colonies in tight spaces but keep their mouths and
      // branch tips out of the adjacent steps, deck and bulwark.
      let clear = false;
      const height = radius * vertical;
      for (const scale of [1, 0.68, 0.46]) {
        const h = scale * height;
        target.copy(pos).addScaledVector(outward, h * 0.65);
        const clearance = Math.min(h * 0.62, scale * radius * 0.59);
        slide(probe.copy(target), still, clearance);
        if (target.distanceToSquared(probe) > 1e-10) continue;
        dummy.position.lerp(pos, 1 - scale);
        dummy.scale.multiplyScalar(scale);
        dummy.updateMatrix();
        radius *= scale;
        clear = true;
        break;
      }
      if (!clear) return;
    }
    if (encrusting) hue.multiply(new THREE.Color(type === 3 ? 0x916268 : type === 1 ? 0x9b705a : 0x886e5d));
    if (type === 8 || type === 9) {
      const anchor = dummy.position.clone(), span = dummy.scale.clone();
      let fits = false;
      for (const fraction of [1, .75, .5, .33]) {
        dummy.position.lerpVectors(pos, anchor, fraction);
        dummy.scale.copy(span).multiplyScalar(fraction);
        dummy.updateMatrix();
        if (roomForCrown(type, dummy.matrix)) {
          fits = true;
          break;
        }
      }
      if (!fits) return;
      reserve(dummy.matrix, type === 9);
      radius = dummy.scale.x;
    }
    if (hull) holdfasts.push(new THREE.Vector4(pos.x, pos.y, pos.z, radius * (sponge ? .81 : .99)));
    const pose = dummy.matrix.clone();
    const size = radius * Math.max(1, vertical);
    sites[encrusting ? stock + (type % 3) : type].push({
      pose,
      hue,
      size,
      rooted,
      center: pos.clone(),
    });
    if (rooted) bed.settle(pos.x, pos.z, radius, vertical * radius, size > shadowThreshold);
    if (branches && radius * vertical > 0.235) {
      obstacles.push({
        center: pos.clone().addScaledVector(direction, radius * vertical * 0.29),
        radius: radius * 0.39,
      });
    }
    if (radius * vertical > 0.34 && rooted) {
      const r = radius * Math.min(0.84, 0.69 * vertical);
      obstacles.push({ center: pos.clone().addScaledVector(outward, -0.07 * radius), radius: r });
    }
    return pose;
  };

  // Clumps separated by open tongues of carbonate sand. Set the orientation
  // from the same terrain triangles that support the swimmer.
  function plant(x: number, z: number, size: number, type: number, flatness: number) {
    const h = bed.height,
      y = h(x, z),
      d = Math.max(0.083, size * 0.42);
    if (bed.stoneTop(x, z) > y + 0.09) return;
    normal.set(h(x - d, z) - h(x + d, z), 2 * d, h(x, z - d) - h(x, z + d)).normalize();
    if (y < -36 && normal.y > 0.89 && dice() < 0.66) return;
    const v = (0.57 + dice() * 0.59) * flatness;
    point.set(x, y, z);
    const support = substrate(type, point, normal, size, v, 0.74 + 0.39 * dice(), true);
    if (size > 0.54 && y > -30 && dice() < 0.84) {
      const height = [0.73, 0.97, 0.69, 0.59, 0.91, 0.61, 0.65, 0.82][type];
      point.addScaledVector(normal, size * v * (height - 0.355));
      substrate(
        dice() > 0.4 ? 8 : 9,
        point,
        normal,
        size * (0.59 + dice() * 0.5),
        0.57 + dice() * 0.42,
        0.92,
        false,
        false,
        false,
        { kind: type, pose: support },
      );
    }
  }
  const pick = (n: number) => Math.floor(dice() * n);
  for (let i = 0; i < 460; i++) {
    const x = dice() * 85 - 42.5,
      z = dice() * 66 - 40;
    if (Math.abs(x) < 13.8 && z > -14 && z < 6) continue;
    const ridge = Math.sin(0.37 * x + 0.34 * z) + 0.41 * Math.cos(0.78 * z - 0.36 * x);
    const depth = -bed.height(x, z);
    if (depth > 35 && dice() < 0.47) continue;
    const patch = depth > 32 ? 6 + pick(2) : depth > 14 ? 4 + pick(4) : pick(8);
    const radius = (0.29 + dice() ** 1.6 * 1.55) * (ridge < -0.42 ? 0.56 : 1);
    const spread = 4 + pick(8);
    for (let j = 0; j < spread; j++) {
      const ang = j * 2.4 + dice() * 0.77;
      const reach = Math.sqrt(j) * radius * (0.53 + 0.75 * dice());
      const r = radius * (j === 0 ? 1 : 0.17 + dice() ** 2 * 0.52);
      plant(
        x + reach * Math.cos(ang),
        z + reach * Math.sin(ang),
        r,
        j % 3 === 2 && depth < 27 ? pick(8) : patch,
        depth > 34 ? 0.5 : 1,
      );
    }
  }
  // Individual colonies grow on area-weighted triangles. This includes the
  // backs of table corals, the deck, bulwarks, keel, and vertical outcrops.
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3();
  const ab = new THREE.Vector3(),
    ac = new THREE.Vector3();
  scene.traverse((mesh) => {
    if (!(mesh instanceof THREE.Mesh)) return;
    const stone = mesh.parent?.name === 'Reef_Rocks';
    const head = mesh.name === 'Coral_Bommie';
    const ship = mesh.parent?.name === 'Reef_Wreck' && /dutch_ship|pinnace/.test(mesh.material.name);
    if (!stone && !ship && !head) return;
    const p = mesh.geometry.getAttribute('position'),
      idx = mesh.geometry.index;
    const weight = mesh.geometry.getAttribute('coverage');
    if (!idx) return;
    const table = head && mesh.material.defines?.TABLE_CORAL === 1;
    let accum = dice();
    for (let k = 0; k < idx.count; k += 3) {
      a.fromBufferAttribute(p, idx.getX(k));
      b.fromBufferAttribute(p, idx.getX(k + 1));
      c.fromBufferAttribute(p, idx.getX(k + 2));
      if (a.y < bed.height(a.x, a.z) - 0.1) continue;
      const tissue = table
        ? (weight.getX(idx.getX(k)) + weight.getX(idx.getX(k + 1)) + weight.getX(idx.getX(k + 2))) / 3
        : 0;
      const occupied = tissue > 0.56;
      normal.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a));
      const area = normal.length() * 0.5;
      if (area < 0.0000001) continue;
      normal.normalize();
      if (normal.y < -0.56 && !ship) continue;
      // Colonies occupy patches of similar light and current. The outcrop
      // has a continuous crown, so colonise any exposed surface around it.
      const belt =
        Math.sin(2.7 * a.x + 1.8 * a.z) +
        Math.cos(3.1 * a.y - 1.49 * a.x) +
        0.64 * Math.sin(5.8 * a.z - 2.3 * a.y);
      if (belt < 0.06 && !table) continue;
      const density = table
        ? occupied
          ? 1.4
          : tissue > 0.01
            ? 45
            : Math.max(8, 27 + 13 * belt)
        : head
          ? 1.32
          : ship
            ? 1.56
            : 1.28;
      accum += area * density * (0.65 + 0.45 * normal.y);
      while (accum >= 1) {
        accum--;
        const u = Math.sqrt(dice()),
          v = dice();
        point
          .copy(a)
          .addScaledVector(ab, u * (1 - v))
          .addScaledVector(ac, u * v);
        if (point.y < bed.height(point.x, point.z) + 0.036) continue;
        if (table) {
          const shelf = tissue < 0.04 && normal.y > -0.1 && normal.y < 0.59 && dice() < 0.24;
          const radius = occupied ? 0.037 + dice() * 0.03 : 0.054 + dice() ** 1.57 * (shelf ? 0.24 : 0.126);
          const tone = 0.67 + 0.13 * normal.y + 0.33 * dice();
          const warm = Math.sin(point.x * 5.7 + point.z * 4.5) + Math.cos(5.9 * point.y);
          const kind = warm > 0.36 ? 3 : warm < -0.21 ? 1 : 2;
          substrate(shelf ? 9 : kind, point, normal, radius, 0.51 + 0.55 * dice(), tone, false, !shelf, true);
          continue;
        }
        const size = ship
          ? 0.085 + dice() ** 2 * 0.235
          : head
            ? 0.087 + dice() ** 2 * 0.254
            : 0.15 + dice() ** 1.7 * 0.45;
        const shadow = (0.54 + 0.47 * Math.max(0, normal.y)) * (ship ? 0.75 : 1);
        const type =
          point.y < -30
            ? [5, 6, 7, 9][pick(4)]
            : head || ship || dice() < 0.78
              ? dice() < 0.72
                ? 8
                : 9
              : 2 + pick(6);
        substrate(
          type,
          point,
          normal,
          size,
          ship ? 0.44 + 0.53 * dice() : 0.51 + dice() * 0.53,
          shadow,
          false,
          false,
          ship,
        );
      }
    }
    // Keep the established distribution of colonies on the other banks
    // independent of the sampling density on the rebuilt limestone stack.
    if (table) seed = 606818626;
  });
  // Sample the steep walls in surface area, including vertical faces that
  // receive very few samples from a top-down distribution.
  const cliff = bed.floor.getAttribute('position'),
    triangles = bed.floor.index!;
  let cover = 0;
  for (let k = 0; k < triangles.count; k += 3) {
    a.fromBufferAttribute(cliff, triangles.getX(k));
    if (a.y > -10.2 || a.y < -44 || Math.abs(a.x) > 38) continue;
    b.fromBufferAttribute(cliff, triangles.getX(k + 1));
    c.fromBufferAttribute(cliff, triangles.getX(k + 2));
    normal.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a));
    const area = normal.length() * 0.5;
    if (area < 1e-8) continue;
    normal.normalize();
    if (normal.y > 0.59) continue;
    const patch =
      Math.cos(2.4 * a.x + a.z) + Math.sin(1.7 * a.y - 0.73 * a.z) + 0.46 * Math.sin(a.x * 5 + a.y * 4);
    if (patch < 0) continue;
    const deep = THREE.MathUtils.smoothstep(-a.y, 17, 30);
    cover += area * (0.4 + 0.51 * patch) * (1 + .59 * deep);
    if (cover < 1) continue;
    cover--;
    const u = Math.sqrt(dice()),
      v = dice();
    point
      .copy(a)
      .addScaledVector(ab, u * (1 - v))
      .addScaledVector(ac, u * v);
    const scale = 0.12 + (0.45 + .21 * deep) * dice() ** 2;
    // Broad, low colonies and sponges hold to the darker rock below.
    const kind = dice() < .62 ? 7 : dice() < deep ? 10 : 5;
    const support = substrate(kind, point, normal, scale, .76 + dice() * .38, .65 + .28 * deep, true);
    if (kind !== 10 && scale > 0.32 && dice() < 0.37) {
      point.addScaledVector(normal, 0.37 * scale);
      substrate(9, point, normal, scale * 0.78, 0.49, 0.82, false, false, false, { kind, pose: support });
    }
  }
  // Current-facing growth on real supporting triangles. A separate seed
  // leaves the placement of older colonies and the surrounding sand intact.
  seed = 194514;
  scene.traverse((mesh) => {
    if (!(mesh instanceof THREE.Mesh)) return;
    const ship = mesh.parent?.name === 'Reef_Wreck' && /dutch_ship|pinnace/.test(mesh.material.name);
    const head = mesh.name === 'Coral_Bommie';
    const stone = mesh.parent?.name === 'Reef_Rocks' || mesh.name === 'LimestoneLedges';
    const drum = mesh.material.defines?.DRUM === 1;
    if (!head && !ship && !stone && !drum) return;
    const previousSeed = seed;
    if (drum) seed = 16207;
    const geo = mesh.geometry as THREE.BufferGeometry;
    const p = geo.getAttribute('position'),
      idx = geo.index!;

    if (head && mesh.material.defines?.TABLE_CORAL === 1) return;
    let accum = dice(),
      crust = 0;
    for (let k = 0; k < idx.count; k += 3) {
      const id = idx.getX(k);
      a.fromBufferAttribute(p, id);
      if (a.y < -31 || a.y < bed.height(a.x, a.z) - 0.08) continue;

      b.fromBufferAttribute(p, idx.getX(k + 1));
      c.fromBufferAttribute(p, idx.getX(k + 2));
      normal.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a));
      const area = normal.length() * 0.5;
      if (area < 1e-8) continue;
      normal.normalize();
      if (normal.y < -0.35) continue;
      // Small colonies break up the exposed, current-facing rims. A
      // separate seed keeps the scatter on the rest of the wreck intact.
      if (drum) {
        accum += area * 15;
        while (accum >= 1) {
          accum--;
          const u = Math.sqrt(dice()), v = dice();
          point.copy(a).addScaledVector(ab, u * (1 - v)).addScaledVector(ac, u * v);
          if (point.y - bed.height(point.x, point.z) < .063) continue;
          const radius = .017 + .087 * dice() ** 2;
          const kind = dice() < .35 ? 9 : 8;
          substrate(kind, point, normal, radius, .48 + .42 * dice(), .93, false, false, true);
        }
        continue;
      }
      // Low mounds of encrusting coral on broken limestone and timber.
      // Deposit in pockets rather than spacing colonies across every face.
      if ((head || ship) && normal.y < 0.79) {
        const pocket =
          Math.sin(a.x * 4.7 + a.z * 3.3) +
          0.71 * Math.sin(a.z * 5.88 + a.y * 7.2) +
          0.47 * Math.cos(a.x * 11.3 + a.y * 13.4);
        if (pocket > 0.44) crust += area * (pocket - 0.35) * (ship ? 5 : 13);
        while (crust >= 1) {
          crust--;
          const u = Math.sqrt(dice()),
            v = dice();
          point
            .copy(a)
            .addScaledVector(ab, u * (1 - v))
            .addScaledVector(ac, u * v);
          if (point.y < bed.height(point.x, point.z) + 0.036) continue;
          const size = (0.053 + 0.111 * dice() ** 1.47) * (ship ? 0.79 : 1);
          const species = ship ? (dice() < 0.38 ? 5 : 3) : [7, 7, 3, 2, 0][pick(5)];
          substrate(
            species,
            point,
            normal,
            size,
            0.45 + dice() * 0.32,
            0.61 + 0.2 * dice(),
            false,
            head,
            ship,
          );
        }
      }
      const density = ship ? 3.6 : head ? 2.65 : 0.74;
      accum += area * density;
      while (accum >= 1) {
        accum--;
        const u = Math.sqrt(dice()),
          v = dice();
        point
          .copy(a)
          .addScaledVector(ab, u * (1 - v))
          .addScaledVector(ac, u * v);
        const { x, y, z } = point;
        const cover =
          0.53 * Math.sin(4.7 * x + 3.4 * y - 1.7 * z) +
          0.41 * Math.cos(5.3 * z - 2.1 * x) +
          0.39 * Math.cos(9.4 * y - 0.78 * z + 4.9 * x) +
          0.29 * Math.sin(17 * x - 6 * z + y);
        if (cover < (ship ? 0.36 : 0.74) || y < bed.height(x, z) + 0.05) continue;
        if (!ship && bed.stoneTop(x, z) > y + 0.14) continue;
        const size = (0.058 + 0.117 * dice() ** 1.66) * (0.82 + 0.35 * cover);
        const type = dice() < 0.82 ? 10 : 11;
        const thickness = 0.58 + dice() * 0.51;
        const patina = 0.67 + 0.31 * dice();
        substrate(type, point, normal, size, thickness, patina, false, false, ship);
      }
    }
    if (drum) seed = previousSeed;
  });
  // Broken patches on lit reef and weathered stone. Colonies within a patch
  // share pigment and branching habit. They grow from actual face samples,
  // including the flanks, with their living tips inside the swimmer clearance.
  seed = 721335;

  const pigments = [
    [0xb88667, 0xa76d53, 0x975e58, 0xb78e79, 0xa67c5b],
    [0xb99b60, 0x95835d, 0xbb9082, 0xa1846b, 0x977652],
    [0x897767, 0xb28c77, 0x875d65, 0xb19979, 0x886755],
  ].map((row) => row.map((v) => new THREE.Color(v)));
  scene.traverse((mesh) => {
    if (!(mesh instanceof THREE.Mesh)) return;
    const head = mesh.name === 'Coral_Bommie';
    const stone = mesh.parent?.name === 'Reef_Rocks';
    if ((!stone && !head) || mesh.material.defines?.TABLE_CORAL) return;
    const geo = mesh.geometry as THREE.BufferGeometry;
    const p = geo.getAttribute('position'),
      idx = geo.index!;
    const cover = geo.getAttribute('coverage');
    let mass = dice();
    for (let k = 0; k < idx.count; k += 3) {
      const id = idx.getX(k);
      a.fromBufferAttribute(p, id);
      if (a.y < -26 || a.y < bed.height(a.x, a.z) - 0.06) continue;
      b.fromBufferAttribute(p, idx.getX(k + 1));
      c.fromBufferAttribute(p, idx.getX(k + 2));
      normal.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a));
      const area = normal.length() * 0.5;
      if (area < 1e-8) continue;
      normal.normalize();
      if (normal.y < -0.18) continue;
      const strength = head ? 1 - 0.74 * cover.getX(id) : 0.2;
      mass += area * (0.34 + 0.66 * Math.max(normal.y, 0)) * strength * 31;
      while (mass >= 1) {
        mass--;
        const u = Math.sqrt(dice()),
          v = dice();
        point
          .copy(a)
          .addScaledVector(ab, u * (1 - v))
          .addScaledVector(ac, u * v);
        const { x, y, z } = point;
        if (y < bed.height(x, z) + 0.056 || bed.stoneTop(x, z) > y + 0.15) continue;
        const current = Math.sin(x * 2.3 + y * 1.7) + Math.cos(z * 2.7 - y * 2.9 + Math.sin(x * 3.1));
        const patch = current + 0.6 * Math.sin(x * 5.1 + 6 * z) + 0.33 * Math.sin(z * 11.8 - x * 9.1);
        if (patch < dice() * 1.61 - 1.29) continue;
        const warm = Math.cos(x * 2.7 - z * 3.1 + Math.sin(y * 4.9));
        if (stone && crabSpots.some(([cx, cz]) => Math.hypot(cx - x, cz - z) < 0.54)) continue;
        const kind = normal.y < 0.36 || patch < -0.42 ? 2 : dice() < 0.23 ? pick(3) : warm > 0 ? 0 : 1;
        const radius = (0.058 + dice() ** 1.35 * 0.241) * (stone ? 0.77 : 1);
        const height = Math.min(0.208, radius * (0.58 + 0.46 * dice()));
        if (reserved.some((q) => q.distanceToSquared(point) < (radius + 0.34) ** 2) || y + height > -1.72)
          continue;
        dummy.position.copy(point).addScaledVector(normal, -0.047 * height);
        dummy.quaternion.setFromUnitVectors(up, normal);
        dummy.rotateY(dice() * Math.PI * 2);
        dummy.scale.set(radius, height, radius * (0.72 + dice() * 0.39));
        dummy.updateMatrix();
        const palette = pigments[kind];
        const tone = 0.5 + 0.28 * Math.sin(x * 3.4 - y * 1.7) + 0.19 * Math.sin(z * 5.1 + x * 1.8);
        const hue = palette[dice() < 0.28 ? pick(5) : Math.floor(tone * 5)].clone();
        hue.multiplyScalar((0.69 + 0.52 * dice()) * (0.74 + 0.26 * Math.max(normal.y, 0)));
        const site = { pose: dummy.matrix.clone(), hue, size: radius, center: point.clone() };
        sites[stock + kind].push(site);
      }
    }
  });
  // All sides use the same world-space holdfast locations, including the keel.
  function shadeRoots(fans: THREE.InstancedMesh) {
    type Root = Pick<Site, 'center' | 'size'>;
    const feet: Root[] = anchors.slice();
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < fans.count; i++) {
      fans.getMatrixAt(i, matrix);
      feet.push({
        center: new THREE.Vector3(0, 0.074, 0).applyMatrix4(matrix),
        size: 0.137 * matrix.getMaxScaleOnAxis(),
      });
    }
    const roots = new Map<number, Root[]>();
    const bucket = (x: number, y: number, z: number) => x * 1048576 + y * 1024 + z;
    for (const patch of [...sites, feet]) {
      for (const site of patch) {
        if (site.size > 0.48) continue;
        const { x, y, z } = site.center;
        const r = site.size * 1.1;
        for (let i = Math.floor((x - r) * 2); i <= Math.floor((x + r) * 2); i++)
          for (let j = Math.floor((y - r) * 2); j <= Math.floor((y + r) * 2); j++)
            for (let l = Math.floor((z - r) * 2); l <= Math.floor((z + r) * 2); l++) {
              const key = bucket(i, j, l);
              if (!roots.has(key)) roots.set(key, []);
              roots.get(key)!.push(site);
            }
      }
    }
    scene.traverse((mesh) => {
      if (!(mesh instanceof THREE.Mesh)) return;
      const geo = mesh.geometry as THREE.BufferGeometry;
      const access = geo.getAttribute('access');
      if (!access) return;
      const p = geo.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        point.fromBufferAttribute(p, i);
        const near = roots.get(
          bucket(Math.floor(point.x * 2), Math.floor(point.y * 2), Math.floor(point.z * 2)),
        );
        if (!near) continue;
        let shade = 1;
        for (const root of near) {
          const r2 = point.distanceToSquared(root.center) / (root.size * root.size);
          shade = Math.min(shade, 0.36 + 0.64 * THREE.MathUtils.smoothstep(r2, 0.08, 1.21));
        }
        access.setX(i, shade * access.getX(i));
      }
    });
  }
  // Use the permanent coarse colony skeletons to cast shadows independently
  // of which level the player is currently seeing.
  library.forEach(({ geos }, i) => {
    bed.shadeGardens(geos[2], sites[i].filter((s) => s.size > shadowThreshold));
  });
  bed.finishSunMap();
  const batches = library.map(({ geos, mat, shape }, k) =>
    geos.map((geo, level) => {
      const mesh = new THREE.InstancedMesh(geo, mat, sites[k].length);
      mesh.name = shape + '_' + level;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, new THREE.Color());
      mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      group.add(mesh);
      return mesh;
    }),
  );
  const update = drawGardens(batches, sites, stock, bed.hidden);
  // Test the high-resolution surface even when its draw batch is empty.
  function neighbours(
    origin: THREE.Vector3,
    radius: number,
    visit: (g: THREE.BufferGeometry, m: THREE.Matrix4) => void,
  ) {
    sites.forEach((patch, k) => {
      for (const site of patch) {
        if (origin.distanceToSquared(site.center) <= (radius + site.size * 1.6) ** 2)
          visit(library[k].geos[0], site.pose);
      }
    });
  }
  function crowded(p: THREE.Vector3, radius: number) {
    return sites.some(patch => patch.some(site =>
      site.rooted && site.center.distanceToSquared(p) < (site.size + radius) ** 2));
  }
  return { group, update, shadeRoots, neighbours, holdfasts, crowded, sites, stock };
}

/** Shows the colonies in view, each at the detail its size on screen needs. */
export function drawGardens(batches: THREE.InstancedMesh[][], sites: Site[][], stock: number, hidden: Hidden) {
  const frustum = new THREE.Frustum(),
    matrix = new THREE.Matrix4(),
    bounds = new THREE.Sphere();
  const lastIds = batches.map((levels, i) => levels.map(() => new Int32Array(sites[i].length).fill(-1)));
  const prevCounts = batches.map((levels) => new Int32Array(levels.length));
  const dirtyLevels = batches.map((levels) => new Uint8Array(levels.length));
  return (camera: THREE.Camera, sharedFrustum?: THREE.Frustum) => {
    const activeFrustum = sharedFrustum ?? frustum;
    if (!sharedFrustum) {
      frustum.setFromProjectionMatrix(
        matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      );
    }
    const camPos = camera.position;
    const projY = camera.projectionMatrix.elements[5];
    for (let i = 0; i < batches.length; i++) {
      const levels = batches[i];
      const levelLastIds = lastIds[i];
      const levelPrevCounts = prevCounts[i];
      const levelDirty = dirtyLevels[i];
      for (let lvl = 0; lvl < levels.length; lvl++) {
        levels[lvl].count = 0;
        levelDirty[lvl] = 0;
      }
      const speciesSites = sites[i];
      const close = i >= stock ? 0.254 : i >= 8 ? 0.32 : 0.245;
      const mid = i >= stock ? 0.08 : 0.092;
      for (let sIdx = 0; sIdx < speciesSites.length; sIdx++) {
        const s = speciesSites[sIdx];
        const maxDist = 32 + s.size;
        const d2 = s.center.distanceToSquared(camPos);
        if (d2 > maxDist * maxDist || !activeFrustum.intersectsSphere(bounds.set(s.center, s.size * 1.6))) continue;
        if (hidden(camPos, bounds)) continue;
        const distance = Math.sqrt(d2);
        const angular = (s.size * projY) / Math.max(distance, 0.01);
        const lvl = angular > close ? 0 : angular > mid ? 1 : 2;
        const mesh = levels[lvl];
        const slot = mesh.count++;
        const last = levelLastIds[lvl];
        if (last[slot] !== sIdx) {
          last[slot] = sIdx;
          levelDirty[lvl] = 1;
          mesh.setMatrixAt(slot, s.pose);
          mesh.setColorAt(slot, s.hue);
        }
      }
      for (let lvl = 0; lvl < levels.length; lvl++) {
        const mesh = levels[lvl];
        const count = mesh.count;
        const prev = levelPrevCounts[lvl];
        if (count < prev) levelLastIds[lvl].fill(-1, count, prev);
        levelPrevCounts[lvl] = count;
        mesh.visible = count > 0;
        if (!mesh.visible || !levelDirty[lvl]) continue;
        const matAttr = mesh.instanceMatrix;
        matAttr.clearUpdateRanges();
        matAttr.addUpdateRange(0, count * matAttr.itemSize);
        matAttr.needsUpdate = true;
        const colAttr = mesh.instanceColor;
        if (colAttr) {
          colAttr.clearUpdateRanges();
          colAttr.addUpdateRange(0, count * colAttr.itemSize);
          colAttr.needsUpdate = true;
        }
      }
    }
  };
}
