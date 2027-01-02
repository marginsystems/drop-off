import { PHONE } from './phone.ts';

/** What loading took, step by step, in milliseconds. A phone has no console, so this can be read from the page. */
interface Step {
  step: string;
  at: number;
  took: number;
  /** The longest the page stood still in this step, and what it was doing. */
  stood: number;
  by?: string;
}
const steps: Step[] = [];
let ticker: ReturnType<typeof setInterval> | undefined;
let last = 0;
let doing: string | undefined;

function look(now = performance.now()) {
  const step = steps[steps.length - 1];
  step.took = Math.round(now - step.at);
  const stood = Math.round(now - last);
  if (stood > step.stood) Object.assign(step, { stood, by: doing });
  last = now;
}

export function loading(step: string): void {
  if (!PHONE) return;
  const now = performance.now();
  if (steps.length) look(now);
  else {
    last = now;
    ticker = setInterval(look, 50);
    Object.assign(window, { __loadTimes: steps });
  }
  steps.push({ step, at: Math.round(now), took: 0, stood: 0 });
  doing = undefined;
}

/** Names the part of the step that comes now. */
export function part(name: string): void {
  if (steps.length) look();
  doing = name;
}

export function loaded(): void {
  if (!PHONE) return;
  look();
  stopLoadTimes();
}

export function stopLoadTimes(): void {
  if (ticker !== undefined) {
    clearInterval(ticker);
    ticker = undefined;
  }
}

/** Lets the page draw before the next part of the work. */
export function breath(): Promise<void> {
  return new Promise((next) => {
    let done = false;
    let inner: ReturnType<typeof setTimeout> | undefined;
    let rafId: number | undefined;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(fallback);
      if (inner !== undefined) clearTimeout(inner);
      if (rafId !== undefined && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      next();
    };
    // A page in the background gets no frames.
    const fallback = setTimeout(finish, 100);
    rafId = requestAnimationFrame(() => {
      if (!done) inner = setTimeout(finish);
    });
  });
}

const cells = new Float64Array(256).fill(1);
/** A million reads and writes. Compiled code takes a millisecond or two, code that is not compiled over fifty. */
function arithmetic(): number {
  const from = performance.now();
  for (let i = 0; i < 1_000_000; i++) cells[i & 255] = 0.5 * cells[(i * 7 + 3) & 255] + 0.25 * cells[(i + 1) & 255] + 1;
  return performance.now() - from;
}

/** `?times=1` writes on the page how loading went, how many pictures it draws in a second and how fast its code runs. */
export function showTimes(): void {
  const text = document.createElement('pre');
  text.id = 'times';
  document.body.append(text);
  let frames = 0, seconds = 0, loop = 0, since = performance.now();
  const count = () => {
    frames++;
    requestAnimationFrame(count);
  };
  count();
  setInterval(() => {
    const now = performance.now(), rate = (1000 * frames) / (now - since);
    frames = 0;
    since = now;
    if (seconds++ % 5 === 0) loop = arithmetic();
    const rows = steps.map(({ step, took, stood, by }) => `${step} ${took}, longest ${stood}${by ? ' ' + by.slice(0, 40) : ''}`);
    const end = steps[steps.length - 1];
    text.textContent = [
      `${rate.toFixed(0)} fps, loop ${loop.toFixed(1)} ms`,
      ...(end ? [`loading ${((end.at + end.took) / 1000).toFixed(1)} s, in ms:`, ...rows] : []),
    ].join('\n');
  }, 1000);
}
