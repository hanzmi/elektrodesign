/** Držené klávesy a tlačítka procházky. Všechno se pustí najednou, když aplikace ztratí vstup. */
export const WALK_MOVES = [
  'forward',
  'back',
  'left',
  'right',
  'turnLeft',
  'turnRight',
  'up',
  'down',
] as const;
export type WalkMoveKey = (typeof WALK_MOVES)[number];
const KEYS: Record<string, WalkMoveKey> = {
  ...{ KeyW: 'forward', ArrowUp: 'forward', KeyS: 'back', ArrowDown: 'back' },
  ...{ KeyA: 'left', KeyD: 'right', ArrowLeft: 'turnLeft', ArrowRight: 'turnRight' },
  ...{ PageUp: 'up', PageDown: 'down' },
};
export const moveOf = (code: string): WalkMoveKey | undefined => KEYS[code];

const held = new Set<WalkMoveKey>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((f) => f());
export const walkInput = {
  held: held as ReadonlySet<WalkMoveKey>,
  press(k: WalkMoveKey) {
    held.add(k);
    tell();
  },
  release(k: WalkMoveKey) {
    if (held.delete(k)) tell();
  },
  /** Přerušený dotyk, přepnutí aplikace nebo opuštění pohledu. */
  stop() {
    if (!held.size) return;
    held.clear();
    tell();
  },
  subscribe(f: () => void) {
    listeners.add(f);
    return () => void listeners.delete(f);
  },
};
/** Posun a otočení za jeden snímek: vpřed a vpravo v mm, otočení ve stupních. */
export function walkStep(
  held: ReadonlySet<WalkMoveKey>,
  yawDeg: number,
  speedMs: number,
  dt: number,
) {
  const axis = (plus: WalkMoveKey, minus: WalkMoveKey) =>
    Number(held.has(plus)) - Number(held.has(minus));
  const [f, r] = [axis('forward', 'back'), axis('right', 'left')];
  const mm = (speedMs * 1000 * dt) / (Math.hypot(f, r) || 1);
  const a = (yawDeg * Math.PI) / 180;
  return {
    delta: {
      x: (Math.cos(a) * f - Math.sin(a) * r) * mm,
      y: (Math.sin(a) * f + Math.cos(a) * r) * mm,
    },
    forward: f * mm,
    turnDeg: axis('turnRight', 'turnLeft') * 75 * dt,
    liftMm: axis('up', 'down') * speedMs * 1000 * dt,
  };
}
