// What a phone or tablet gets. A browser there closes the page when it takes too much memory, and the full
// dive takes over a gigabyte. So it gets the same reef with smaller pictures (tools/phone-pictures.mjs),
// already built and with fewer triangles (tools/phone-reef.mjs), and it draws fewer pixels.
// A computer always gets the full dive.
// `?phone=1` shows the phone's version there, `?phone=0` the full one.
export function isPhone(search: string, coarse: boolean): boolean {
  const asked = new URLSearchParams(search).get('phone');
  return asked === null ? coarse : asked !== '0';
}

export const LOOKS = {
  full: { ratio: 2, pixels: 4_000_000, least: 1, sardines: { share: 1, size: 1, room: 1 }, waterLight: { side: 256, turns: 1, steps: 10 } },
  // Keeping sardines apart is most of what a phone works out for a picture. Half of them, a little larger and
  // closer together, still make a dense school.
  // The map of the light in the water has two million pixels, three times the picture. A quarter of them, a quarter
  // of those for each picture, still shows every beam.
  phone: { ratio: 1.5, pixels: 720_000, least: 0, sardines: { share: 0.5, size: 1.12, room: 0.9 }, waterLight: { side: 128, turns: 4, steps: 6 } },
};

export const PHONE = typeof window !== 'undefined' &&
  isPhone(window.location.search, window.matchMedia('(pointer:coarse)').matches);
export const LOOK = LOOKS[PHONE ? 'phone' : 'full'];

/** Pixels to draw per CSS pixel. Every full-screen pass costs memory for each of them. */
export function pixelRatio(look: typeof LOOK, density: number, width: number, height: number): number {
  return Math.min(density, look.ratio, Math.max(look.least, Math.sqrt(look.pixels / (width * height))));
}

/** The lens is 62 degrees tall. A phone held upright would see a slit through it, so it opens until the reef fits beside the diver. */
export function lensFor(phone: boolean, aspect: number): number {
  if (!phone || aspect >= 1) return 62;
  const across = Math.tan((23 * Math.PI) / 180);
  return Math.min(84, Math.max(62, (Math.atan(across / aspect) * 360) / Math.PI));
}
