// Sweep one continuous section from the newest shelf down to the holdfast.
// The top and underside meet at the growing lip. Between shelves the section
// returns to the same fluted core, so no cut edge is exposed from below.
export function foliose(
  vertex: (x: number, y: number, z: number, light: number, growth: number, face: number) => void,
  triangles: number[],
  seed: number,
  level: number,
  sides = [144, 64, 25][level],
) {
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const { sin, cos, PI } = Math;
  const layers = Array.from({ length: 6 }, (_, i) => ({
    phase: random() * 2 * PI,
    bearing: i * 2.4 + 0.4 * random(),
    reach: (0.84 + 0.21 * random()) * (1 - 0.058 * i),
    curl: 0.4 + 0.6 * random(),
  }));
  const origin = layers[0].phase;
  // Keep the broad lobes at all distances. Filter the smaller ones before
  // they alias into polygon corners on the more widely spaced samples.
  const rim = (a: number, i: number) => {
    const { phase, bearing, reach } = layers[i];
    const u = a - bearing;
    const fan = 0.5 + 0.5 * cos(u + 0.18 * sin(3 * u + phase));
    const cuts = 0.087 * (0.5 + 0.5 * sin(6 * a + 1.6 * sin(3 * a + phase))) ** 5;
    const lobes =
      0.087 * sin(4 * u + phase) +
      0.059 * cos(7 * a + bearing) +
      0.038 * cos(10 * u - phase) +
      (sides > 40 ? 0.022 * sin(17 * a + phase) + 0.014 * cos(24 * a + bearing) : 0) +
      (sides > 75
        ? 0.014 * sin(35 * a - phase) +
          0.011 * sin(43 * a + bearing) +
          (sides > 114 ? 0.007 * sin(57 * a + phase) : 0)
        : 0);
    return 0.155 + (reach - 0.13) * (0.052 + 0.948 * fan) * (0.99 + lobes - cuts);
  };
  const sections = [
    [0, 0.14, 0.29, 0.46, 0.62, 0.76, 0.87, 0.95, 0.987, 1, 0.986, 0.946, 0.84, 0.65, 0.44, 0.2, 0],
    [0, 0.25, 0.51, 0.75, 0.94, 1, 0.92, 0.71, 0.41, 0],
    [0, 0.54, 0.91, 1, 0.79, 0],
  ][level];
  const lip = sections.indexOf(1);
  const spokes = Array.from({ length: sides }, (_, k) => {
    const a = (k * 2 * PI) / sides;
    return {
      a,
      c: cos(a),
      s: sin(a),
      foot: 0.113 + 0.017 * sin(5 * a + origin) + 0.011 * sin(9 * a - origin),
      reach: layers.map((_, i) => rim(a, i)),
    };
  });
  const height = (i: number) => 0.078 * i - 0.036;
  let count = 1;
  vertex(0, height(5) - 0.023, 0, 0.41, 0, 1);
  const ring = (i: number, j: number) => {
    const { phase, curl } = layers[i];
    const base = count;
    const t = sections[j];
    const face = Math.sign(lip - j);
    for (const [k, { a, c, s, foot, reach }] of spokes.entries()) {
      const r = foot + (reach[i] - foot) * t;
      // All shelves follow the same broad saddle, with an individual curl
      // and fine radial fluting towards each lip.
      const fold = a + 0.15 * sin(2 * a + origin);
      const saddle = 0.164 * r * r + r * (0.071 * sin(3 * fold + origin) + 0.051 * sin(5 * a - origin));
      const flute =
        0.017 * sin(10 * a + origin) +
        (sides > 40 ? 0.015 * cos(19 * a + origin) + (sides > 75 ? 0.009 * sin(36 * a - origin) : 0) : 0);
      const rise = saddle + r * flute + t * (0.012 * sin(4 * a + phase) + 0.02 * curl * t);
      const thickness = (0.017 + 0.024 * (1 - t) ** 2) * (1 + 0.13 * sin(8 * a + phase));
      let y = height(i) + rise - 0.5 * (1 - face) * thickness;
      if (i === 0 && face < 0) y -= 0.118 * (1 - t) ** 4;
      // Estimate the skylight visible between the overlying shelves at
      // this azimuth. Account for the wider gap under a distant overhang.
      let open = 1;
      for (let l = i + 1; l < layers.length; l++) {
        const gap = 0.073 * (l - i);
        const extension = reach[l] - r;
        open = Math.min(open, 0.52 + 0.077 * (l - i) - (0.48 * extension) / Math.hypot(extension, gap));
      }
      const access = (0.46 + 0.54 * Math.min(1, r * 2.4)) * (0.15 + 0.85 * open * open);
      vertex(r * c, y, r * s, access, t, face);
      const b = count++,
        next = base + ((k + 1) % sides);
      if (base === 1) triangles.push(0, next, b);
      else triangles.push(b - sides, next - sides, b, next - sides, next, b);
    }
  };
  for (let i = layers.length - 1; i >= 0; --i) for (let j = 0; j < sections.length; j++) ring(i, j);
  vertex(0, -0.213, 0, 0.18, 0, -1);
  for (let k = 0; k < sides; k++) triangles.push(count, count - sides + k, count - sides + ((k + 1) % sides));
}
