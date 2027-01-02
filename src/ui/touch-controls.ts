/** What the thumbs can do. The dive decides what each one means. */
export interface TouchActions {
  /** Left thumb: strafe and swim, each from -1 to 1. */
  swim: (strafe: number, forward: number) => void;
  /** Right thumb: how far the finger moved since the last call, in pixels. */
  look: (dx: number, dy: number) => void;
  dash: (held: boolean) => void;
  /** Any touch, so the browser lets sound play. */
  wake: () => void;
}

/** How far the thumb travels from where it landed to swim at full speed. */
const REACH = 44;

/** The stick's push for a thumb that moved this far: full at REACH, never more, and still near the centre. */
export function stickPush(dx: number, dy: number): { strafe: number; forward: number } {
  const far = Math.hypot(dx, dy);
  if (far < 5) return { strafe: 0, forward: 0 };
  const scale = Math.min(far, REACH) / REACH / far;
  return { strafe: dx * scale, forward: -dy * scale };
}

/** Follows one finger from the moment it lands on an area until it lifts or the browser takes it away. */
function follow(
  area: HTMLElement,
  on: { down?: (x: number, y: number) => void; move?: (x: number, y: number) => void; up?: () => void },
  signal?: AbortSignal,
): void {
  const opts = signal ? { signal } : undefined;
  let finger: number | null = null;
  area.addEventListener('pointerdown', (e) => {
    if (finger !== null) return;
    e.preventDefault();
    finger = e.pointerId;
    area.setPointerCapture(e.pointerId);
    on.down?.(e.clientX, e.clientY);
  }, opts);
  area.addEventListener('pointermove', (e) => {
    if (e.pointerId === finger) on.move?.(e.clientX, e.clientY);
  }, opts);
  const end = (e: PointerEvent) => {
    if (e.pointerId !== finger) return;
    finger = null;
    on.up?.();
  };
  area.addEventListener('pointerup', end, opts);
  area.addEventListener('pointercancel', end, opts);
  area.addEventListener('lostpointercapture', end, opts);
  // A call or another app can take the page away without lifting the finger.
  const letGo = () => {
    if (finger === null) return;
    finger = null;
    on.up?.();
  };
  window.addEventListener('blur', letGo, opts);
  document.addEventListener('visibilitychange', () => { if (document.hidden) letGo(); }, opts);
}

export function installTouchControls(actions: TouchActions, signal?: AbortSignal): void {
  const part = (id: string) => document.getElementById(id)!;
  const stick = part('touch-stick');
  const knob = stick.firstElementChild as HTMLElement;
  const dash = part('touch-dash');

  let homeX = 0;
  let homeY = 0;
  let restX: number | null = null;
  let restY: number | null = null;
  window.addEventListener('resize', () => {
    restX = null;
    restY = null;
  }, signal ? { signal } : undefined);
  follow(part('touch-swim'), {
    down: (x, y) => {
      actions.wake();
      homeX = x;
      homeY = y;
      if (restX === null || restY === null) {
        const box = stick.getBoundingClientRect();
        const at = new DOMMatrix(getComputedStyle(stick).transform);
        restX = box.left + box.width / 2 - at.e;
        restY = box.top + box.height / 2 - at.f;
      }
      stick.style.transform = `translate(${x - restX}px, ${y - restY}px)`;
      stick.classList.add('held');
    },
    move: (x, y) => {
      const push = stickPush(x - homeX, y - homeY);
      actions.swim(push.strafe, push.forward);
      knob.style.transform = `translate(${push.strafe * REACH}px, ${-push.forward * REACH}px)`;
    },
    up: () => {
      actions.swim(0, 0);
      stick.classList.remove('held');
      stick.style.transform = '';
      knob.style.transform = '';
    },
  }, signal);

  let lastX = 0;
  let lastY = 0;
  follow(part('touch-look'), {
    down: (x, y) => {
      actions.wake();
      lastX = x;
      lastY = y;
    },
    move: (x, y) => {
      actions.look(x - lastX, y - lastY);
      lastX = x;
      lastY = y;
    },
  }, signal);

  follow(dash, {
    down: () => {
      actions.wake();
      dash.classList.add('held');
      actions.dash(true);
    },
    up: () => {
      dash.classList.remove('held');
      actions.dash(false);
    },
  }, signal);
}
