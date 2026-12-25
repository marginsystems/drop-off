# DROP-OFF

[Play full screen](https://drop-off-thalassophobia.openwebarcade.com/) · [Open Web Arcade listing](https://openwebarcade.com/games/drop-off-thalassophobia)

Open Web Arcade also lists other [open-source horror games you can play in a browser](https://openwebarcade.com/collections/open-source-horror-games).

![A whale passing through a school of sardines in DROP-OFF](cover.jpg)

Recover five beacons from the shallows, the wrecks and the reef wall. A great white patrols the open water. Use the reef for cover or take a guided swim to explore the dive site.

## Play

Use a browser with WebGL 2 on a computer, phone or tablet. Click **Start dive** to take control. Sound starts muted.

| Control | Action |
| --- | --- |
| Mouse, WASD | Look and swim |
| Q, E | Descend and rise |
| Shift or Space | Dash |
| V or right mouse | Bio-sense |
| H, F | Hide the display and change lens |
| C | Toggle the guided dive |
| M | Toggle sound |
| R | Restart |
| Esc | Release the mouse |

On a phone or tablet, the left thumb swims and the right thumb looks. Look down to dive deeper. Buttons on the screen dash, switch bio-sense and turn the sound on.

On Open Web Arcade every beacon counts: it is worth 1,000 points, and up to 200 more when you find it quickly. The fifth one also submits the swim time in milliseconds. Guided dives and camera presets cannot post a score. Press R for a fresh attempt.

## Run locally

Use Node 22.23 or newer and npm. All models, recordings and textures load from the same server as the game.

```sh
npm ci
npm test
npm run dev
```

Open http://localhost:5196/ in your browser. Stop the dev server before using `npm run preview` on the same port. Run `npm run build` to type-check and create the static site in `dist/`. The built site works under a subdirectory. Serve it over HTTP.

## Remix it

Tell your AI agent "remix this game, but make the shark a cat". [REMIX.md](REMIX.md) shows it how the game is built, and the fun numbers are in one file, `src/remix.config.ts`. Then [publish your remix](https://openwebarcade.com/games/drop-off-thalassophobia/remix) on Open Web Arcade.

## Phones and tablets

A phone's browser closes a page that takes too much memory, and building the reef would hold up its page for over a minute. So a coarse pointer gets the same reef from `public/phone/`: smaller pictures, and the finished reef with fewer triangles, which only has to be unpacked (`src/world/ready-reef.ts`). Rock and coral more than 4.5 and 10 metres away have fewer triangles still. It also draws fewer pixels, half the sardines and a smaller map of the light in the water (`src/phone.ts`). `?phone=1` shows that version on a computer and `?phone=0` shows the full one on a phone. `?times=1` writes on the page what each step of loading took there, the frames per second and how long a fixed loop of a million steps takes. The steps are in `window.__loadTimes` too.

After changing a picture or a model, run `node tools/phone-pictures.mjs`, which needs `ffmpeg` and `basisu`. After that, and after any change to how the reef is built or shaded, run `node --experimental-strip-types tools/phone-reef.mjs`. `npm test` fails when the saved reef is not the one the game would build.

## Assets and code

The game uses TypeScript and Three.js. The scene is rendered in real time. The reef, animal models and lighting data in `public/` are the runtime assets. The decoder in `src/world/packed-assets.ts` restores Zstandard-compressed byte planes, integer indices and vertex attributes. The loader retains triangle order for baked lighting and collision. The asset test reconstructs the scene and checks indices and beacon count without starting a browser or sound.

Developed by Margin Systems with AI assistance. The code is [MIT licensed](LICENSE). The photographs, models, recordings and reef artwork have [separate credits and licensing terms](public/reef/CREDITS.txt). The cover is a gameplay capture.
