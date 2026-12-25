# Remix DROP-OFF

DROP-OFF is a dive seen through the eyes of a small fish: five beacons lie on a coral reef, on two shipwrecks and on a wall that drops into the deep. The player swims to all five as fast as possible while one great white shark patrols the open water; a bite throws the fish back to the start, and nobody can lose for good. It is built with TypeScript, Vite and Three.js, with no physics engine and no server.

## Start here

Node 22.23 or newer. No key, no Blender and no other download is needed.

```bash
npm ci
npm run dev       # http://localhost:5196
npm test          # must stay green
npm run build     # type check, then the finished game in dist/
```

To publish, follow `https://openwebarcade.com/games/drop-off-thalassophobia/remix.md`.

## Change the numbers

They are all in `src/remix.config.ts`, with the unit and a sensible range next to each. Change values, never delete keys. These work on computers and phones at once, with nothing to rebuild.

| Value | What a player notices | Range |
| --- | --- | --- |
| `player.swimPower`, `player.strafePower`, `player.risePower` | How fast the fish swims ahead, sideways, up and down. 11.2 is about 4.8 m/s | 5 to 25, 3 to 15, 3 to 15 |
| `player.drag` | How soon the fish stops | 1.2 to 5 |
| `player.dashSpeed`, `player.dashPause`, `player.dashCost`, `player.dashRefill` | How strong a dash is and how often it works | 2 to 12, 0.2 to 3, 0.05 to 0.7, 0.1 to 1 |
| `player.start`, `player.lookSpeed` | Where a dive starts, how fast the mouse turns | open water, 0.001 to 0.005 |
| `shark.patrolSpeed`, `shark.huntSpeed`, `shark.rushSpeed`, `shark.rushDistance` | How dangerous it is. A hunter slower than you never catches you, so raise `huntSpeed`, `rushSpeed` and `huntTurn` by the same share as `swimPower` | 1 to 6, 2 to 8, 3 to 10, 3 to 20 |
| `shark.patrolTurn`, `shark.huntTurn` | How easy it is to dodge | 0.5 to 3, 0.8 to 4 |
| `shark.sight`, `shark.dashNoise` | From how far it notices you, and how much a dash gives you away | 8 to 40, 0 to 25 |
| `shark.biteDistance`, `shark.bitePause`, `shark.retreatSpeed`, `shark.retreatSeconds` | How near it must come, and your rest after a bite | 1.5 to 5, 1 to 15, 2 to 8, 2 to 20 |
| `shark.start`, `shark.patrolWidth`, `shark.patrolDepth`, `shark.patrolDive` | Where it waits and patrols | deep water, 5 to 28, 8 to 20, 0 to 15 |
| `shark.biteText`, `shark.glow`, `shark.glowEdge` | The words after a bite, its color in bio-sense | short, 0 to 3 each |
| `beacons.names`, `beacons.counterText`, `beacons.foundText` | What the beacons are called | short |
| `beacons.points`, `beacons.quickPoints`, `beacons.quickSeconds` | The score: each beacon, the bonus for finding it quickly, and how fast that melts away | 100 to 10000, at most a fifth of `beacons.points`, 20 to 600 |
| `beacons.reach`, `beacons.flashes`, `beacons.lightColor` | How near you must swim, how they blink | 0.8 to 5, 0.2 to 3, hex |
| `animals.sardines`, `animals.deepSardines` | Fish in the two big schools (even numbers) | 200 to 5000, 100 to 2000 |
| `animals.sardineSpeed`, `animals.deepSardineSpeed`, `animals.whaleSpeed`, `animals.mantaSpeed`, `animals.turtleSpeed` | How lively the water is | in the file |
| `animals.chromisColor`, `animals.anthiasColor` | Tint of the small blue and orange reef fish | hex |
| `animals.octopusShyness`, `animals.jellyfish` | When the octopus changes color; sixteen glowing jellyfish that are hidden today | 0.5 to 4, true or false |
| `light.sunColor`, `light.sunStrength`, `light.skyColor`, `light.floorColor`, `light.skyStrength` | Light on the animals and the reef | hex, 0.5 to 6, 0.2 to 2 |
| `light.exposure`, `light.deepExposure` | How bright the picture is, and how much more in the deep | 0.6 to 2.5, 0 to 1 |
| `zones.shelf`, `zones.ledge`, `zones.abyss`, `zones.abyssDanger`, `zones.shallows`, `zones.ledgeDepth`, `zones.abyssDepth` | The words at the top left and the depths where they change | short, metres |
| `sound.volume`, `sound.dangerDrone`, `sound.heartbeat`, `sound.whaleCallPause` | Loudness, the fear sounds, how often whales call | 0 to 1, 0 to 0.6, 0 to 0.5, 3 to 60 |

## Change what things are

All animals are made and moved in `src/world/marine-life.ts`. One unit is a metre, y is up, y = 0 is the surface, and an animal faces +z with its middle at the origin. The six models are loaded in `loadPhotorealCreatures`; how each body bends is a piece of shader code in `src/world/swimming.ts`, which looks only at where a corner is, so any shape of about the same size swims.

| Thing | Look | Size, and what moves it | Bends in `swimming` |
| --- | --- | --- | --- |
| Shark | `great_white_shark`, `this.shark` | 5.8 m long, nose at z = 2.8, tail at z = -2.9. Hunts in `update` | `shark` |
| Manta ray, sea turtle | `giant_manta_ray`, `sea_turtle` | 4.2 m wide, 1.35 m long. Fixed loops in `update` | `manta`, `turtle` |
| Octopus | `reef_octopus` | Sits at `octopusSite`, bent to fit the rock there | `octopus` |
| Crabs, seahorses | `blue_crab`, `seahorse` | Hand-sized. `update` moves the whole model | nothing |
| Blue whale | `blueWhaleGeometry` in `src/world/rorqual.ts` | 21 m long. `whaleCruise` in the same file | `whale` |
| Sardines | `pilchardSchool` in `src/world/pilchard.ts` | `sardineRun` in `src/world/sardines.ts` | in their own shader |
| Small reef fish | `chromis` in `src/world/chromis.ts`, `lyretail` in `src/world/anthias.ts` | 20 cm, `update` | in `shoalPaint` |
| Beacons | the constructor of `OceanMarineLife` | 60 cm tall, on a socket. `update` blinks them | nothing |

- **The player's fish** is never seen: the camera is its eye. Its size is `fishRad` and its moves are in `update`, both in `src/sim/fish-controller.ts`. There are no weapons and no vehicles, only the dash and the bio-sense (`toggleBioSense` in `src/main.ts`).
- **Colors and skin**: `patchCreature` gives every loaded model the underwater light. The great white's skin is painted by `swimmerSkin` in `src/render/swimmer-skin.ts`, only on materials with `coat` or `eye` in their name, so do not use those words for your own materials.
- **The touch of an animal**: `src/world/swimmer-contact.ts` holds invisible balls along the shark, manta, turtle and whale. The player bumps into them, sardines flee them, and the shark bites with the last one, its nose. Keep the length and the nose of a new animal where the old ones were and there is nothing you must change; legs, ears and a raised tail just pass through the player.
- **A model of your own**: put a `.glb` in the new folder `public/phone/remix/` (computers may load it too; `npm test` fails if a phone loads a file from anywhere else). Load it in `loadPhotorealCreatures` with `const own = await loader.parseAsync((await loadBytes('./phone/remix/cat.glb')).buffer as ArrayBuffer, '');`, add `loadBytes` to the import from `./packed-assets.ts`, and use `own.scene`. No skeleton, all transforms applied to the mesh, standard materials, facing +z, in metres, under 3 MB and 30,000 triangles. A phone's download is close to the limit in `tests/assets.mjs`: raise the 45 in `downloadMB<45` by the megabytes of your file.

### Example: turn the shark into a swimming cat

The cat keeps the brain, the size and the bite of the shark. It is built in code, so no model file changes, and phones get it as well.

1. Make this new file:

```ts
// src/world/cat.ts
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
const COAT = 0xe8842c, STRIPE = 0x7a3208, WHITE = 0xfff4e2, PINK = 0xf0808c, IRIS = 0x9cf23c, BLACK = 0x050505;

/** A swimming cat as long as the shark: 5.8 m, facing +z, its nose at z = 2.8 and its middle at the origin. */
export function buildCat(): THREE.Group {
  const parts: THREE.BufferGeometry[] = [];
  // Every part is moved into place by its corners, never by the mesh, and gets its colour in its corners too.
  function add(shape: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0, stripes = false): void {
    shape.translate(x, y, z);
    const p = shape.getAttribute('position'), colors = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const bar = Math.sin(p.getZ(i) * 9 + 1.5 * Math.abs(p.getX(i))) > 0.45 && p.getY(i) > -0.3;
      new THREE.Color(!stripes ? color : bar ? STRIPE : p.getY(i) < -0.52 ? WHITE : color).toArray(colors, 3 * i);
    }
    shape.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(shape);
  }
  const ball = (r: number) => new THREE.SphereGeometry(r, 24, 18);
  const tube = (points: number[][], r: number) =>
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), 48, r, 12);
  // The trunk needs many rings along z, because the shader bends it there.
  add(new THREE.CapsuleGeometry(0.52, 2.7, 12, 28, 90).rotateX(Math.PI / 2), COAT, 0, -0.15, 0.1, true);
  add(tube([[0, 0, -1.6], [0, 0.15, -2.1], [0, 0.6, -2.5], [0, 1.15, -2.6], [0, 1.5, -2.9]], 0.13), COAT, 0, 0, 0, true);
  add(ball(0.15), WHITE, 0, 1.5, -2.9);
  // The head.
  add(ball(0.66).scale(1.05, 0.95, 0.9), COAT, 0, 0.12, 2.05);
  add(ball(0.17), WHITE, 0, -0.27, 2.5);
  add(ball(0.075), PINK, 0, 0.03, 2.73);
  for (const x of [-0.14, 0, 0.14]) add(new THREE.BoxGeometry(0.055, 0.34, 0.03), STRIPE, x, 0.56, 2.42);
  for (const s of [-1, 1]) {
    add(new THREE.ConeGeometry(0.25, 0.55, 20).rotateZ(-s * 0.3), COAT, s * 0.4, 0.82, 1.98);
    add(new THREE.ConeGeometry(0.15, 0.38, 20).rotateZ(-s * 0.3), PINK, s * 0.4, 0.8, 2.1);
    add(ball(0.2), WHITE, s * 0.15, -0.1, 2.56);
    add(ball(0.17), IRIS, s * 0.27, 0.24, 2.53);
    add(ball(0.11).scale(0.45, 1.15, 0.5), BLACK, s * 0.29, 0.25, 2.665);
    for (const y of [-0.12, 0, 0.12])
      add(new THREE.CylinderGeometry(0.009, 0.009, 0.8, 6).rotateZ(Math.PI / 2 + s * y), WHITE, s * 0.68, -0.08 + y, 2.55);
    // The legs hang below the trunk. The paddling is in swimming.ts.
    for (const z of [1.15, -1.15]) {
      add(tube([[s * 0.3, -0.35, z], [s * 0.33, -0.8, z - 0.05], [s * 0.33, -1.25, z + 0.05]], 0.15), COAT);
      add(ball(0.2).scale(1, 0.75, 1.25), WHITE, s * 0.33, -1.3, z + 0.12);
    }
  }
  const cat = new THREE.Group();
  const fur = new THREE.MeshStandardMaterial({ name: 'fur', vertexColors: true, roughness: 0.85, metalness: 0 });
  cat.add(new THREE.Mesh(mergeGeometries(parts), fur));
  return cat;
}
```

2. In `src/world/marine-life.ts` add `import { buildCat } from './cat.ts';` at the top. In `loadPhotorealCreatures` replace the two lines `patchCreature(sharkGltf.scene, 0.72, 'shark');` and `this.shark.add(sharkGltf.scene);` with these three:

```ts
    const cat = buildCat();
    patchCreature(cat, 0.72, 'shark');
    this.shark.add(cat);
```

   A few lines below, change `cloneBioTwin(sharkGltf.scene, sharkBioMat)` to `cloneBioTwin(cat, sharkBioMat)`. Leave `loadModel(loader, 'great_white_shark')` where it is: `npm test` wants every model in `public/models/` to be loaded.

3. In `src/world/swimming.ts` let the legs paddle. Add this at the end of the text `shark`, after the closing `}` of `if (p.z<.94 ...)` and before the closing backtick:

```glsl
    // Whatever hangs below the trunk swings along z, left and right in turn.
    p.z += .75*max(0.,-p.y-.55)*sin(t*5.+sign(position.x)*1.57+p.z);
```

4. In `src/audio/ocean-audio.ts` replace the whole method `playSharkHit` with a meow (keep the name, others call it):

```ts
  playSharkHit(): void {
    if (!this.ctx || !this.master || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime, long = 0.9;
    const osc = this.ctx.createOscillator(), mouth = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    osc.type = 'sawtooth';
    mouth.type = 'bandpass';
    // "mee" goes up, "ow" goes down, while the mouth opens and closes.
    osc.frequency.setValueAtTime(300, t).linearRampToValueAtTime(520, t + 0.27).linearRampToValueAtTime(240, t + long);
    mouth.frequency.setValueAtTime(700, t).linearRampToValueAtTime(2200, t + 0.27).linearRampToValueAtTime(700, t + long);
    g.gain.setValueAtTime(0.0001, t).exponentialRampToValueAtTime(0.5, t + 0.08).exponentialRampToValueAtTime(0.0001, t + long);
    osc.connect(mouth).connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + long);
  }
```

5. Change the words. In the config: `shark.biteText` to `'SWATTED BY THE CAT. BACK TO THE SHALLOWS'` and `zones.abyssDanger` to `'ABYSS · CAT NEAR'`. In `index.html`: `when the shark approaches` in the subtitle and `Burst away from the shark` in the controls.

## Change the look, the sound and the levels

- **Color of the water**: `shallowUp` to `deepDown` in `WATER_SCATTER_GLSL`, and how fast colors fade with distance is `sigma` in `OCEAN_OPTICS_GLSL`, both in `src/render/ocean-optics.ts`. The surface from below is `createSnellsWindowSurface` there. Colors are red, green, blue.
- **Film look**: grain, bloom, vignette and the red edge of danger are in `src/render/aaa-post.ts`; the lens is `lensFor` in `src/phone.ts` (its test expects 62 degrees).
- **Places of the beacons**: `origin` and `rotation` (`[0, 0, 0, 1]` is upright) of `b1` to `b5` in `src/world/beacon-mounts.ts`, and the same x and z in `beacons` in `public/reef_manifest.json`. Keep five of them. `b3` sits on the hull of the wreck, so leave that one.
- **Hiding places**: `shelters` in `public/reef_manifest.json`, with `center`, `radius` in metres and the `label` the player reads.
- **The reef itself**: the seabed is `baseHeight` in `src/world/seabed-and-reef.ts`, corals grow in `src/world/reef-gardens.ts` and `src/world/reef-colonies.ts`. The wrecks and rocks come from `public/models/reef_world.bin`, with light baked for exactly that shape.
- **After any change to the water shaders, the beacons' places, the hiding places, the reef, or the shapes of the whale, the sardines, the chromis and the anthias**, run `node --experimental-strip-types tools/phone-reef.mjs` (about a minute, nothing to install). Phones get a finished copy of the reef from `public/phone/world/`, and `npm test` fails while that copy is old.
- **Sounds**: replace the files in `public/audio/` under the same name. Everything else is made in code in `src/audio/ocean-audio.ts`: `playTailBurst`, `playPearlCollect`, `playBioSenseToggle`, `playSharkHit`, `playHeartbeat`. The sound starts muted; keep it so.
- **Your page on the arcade**: `openwebarcade.json` and `cover.jpg` describe the original game and are not part of the build. Write your own title and texts and take your own cover picture; the publishing guide says where they go.
- **Words**: title, subtitle, controls and the end screen are in `index.html`, the short messages are the `showToast` calls in `src/main.ts`. Colors and type of the menu: `src/style.css`.

## How the code is laid out

`src/main.ts` loads, wires everything together and runs the frame loop. `src/sim/` is the player's fish and the guided dive, `src/world/` the reef and the animals, `src/render/` water, light and film look, `src/audio/` the sound, `src/ui/` the thumbs, `src/three-kit/bounce-light/` light that bounces off the reef. `src/phone.ts` says what a phone gets.

## Keep it working

- **Paths stay relative** (`./models/...`, never `/models/...`): the game runs from a subfolder. No requests to other servers, so no fonts, scripts or pictures from a CDN.
- **No camera and no multiplayer server** in a remix. This game uses neither. It saves nothing by itself, but `localStorage` works on the arcade: wrap it in `try`.
- **Size**: the build is 89 MB zipped and the arcade takes 150, so about 60 MB are left for what you add.
- **Phones**: open `http://localhost:5196/?phone=1` to see that version on a computer. It loads the finished reef and draws half the sardines.
- **Looks unused, is needed**: all of `public/phone/`, `public/reef_manifest.json`, `tools/lighter-meshes.ts`, `window.__DROPOFF__` and `PRESETS` in `src/main.ts` (views for checking), `window.OWA` there (the arcade's score).

## Check your remix

1. `npm test` and `npm run build` pass.
2. `npx vite preview --port 5197`, open the page with the sound off and press "Start dive". Swim with W, look with the mouse, dash with Space. The first beacon is ahead on the right, low in the reef. Leave the reef toward the deep water ahead: the shark, or what you made of it, comes for you. V shows it through the rocks. After five beacons the end screen shows your time. The browser console stays free of errors.
3. For a quick look at the shark add `?preset=2` to the address: it hangs still in front of the camera. In a script, `__DROPOFF__.setPreset(2)`, `__DROPOFF__.setBioSense(1)` and `__DROPOFF__.getPose()` help. Without a graphics card the game runs in slow motion: wait for things to happen instead of counting seconds.
4. Get the uploader outside the repository and let it check the build:

```bash
curl -o ../openwebarcade.mjs https://openwebarcade.com/cli/openwebarcade.mjs
node ../openwebarcade.mjs check dist
```

## Credit

`LICENSE` (MIT) and every copyright line stay as they are. `public/reef/CREDITS.txt` stays in the build and the "Dive credits" link on the start screen stays with it: some reef photographs and the models made from them are CC BY or CC BY-SA, so an altered copy of those keeps the same terms. Add your own name next to them, not in their place. Please also keep the "Built by Mergestorm" line on the start screen (`#maker` in `index.html`) and add your own name beside it; the license does not require this, it is a request.
