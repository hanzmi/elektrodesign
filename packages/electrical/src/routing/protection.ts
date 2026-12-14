import type { PathPoint } from '@ed/core';
import type { WallAxis } from '@ed/geometry';
import type { WallZoneBands } from './zones';

type Interval = [number, number];

/** Interval parametru t na úsečce, kde souřadnice leží v daném pásu. */
function band(a: number, b: number, min: number, max: number): Interval | null {
  if (a === b) return a >= min && a <= max ? [0, 1] : null;
  const x = (min - a) / (b - a),
    y = (max - a) / (b - a);
  const lo = Math.max(0, Math.min(x, y)),
    hi = Math.min(1, Math.max(x, y));
  return lo < hi ? [lo, hi] : null;
}

/** Průnik se stěnou po odečtení sjednocení pásů. Povrchy podlahy a stropu vynecháváme. */
export function outsideIntervals(
  a: PathPoint,
  b: PathPoint,
  w: WallAxis,
  h: number,
  zones: WallZoneBands,
): Interval[] {
  if (
    a.floorId !== b.floorId ||
    (a.zMm === b.zMm && (a.zMm <= 0 || a.zMm >= h || (a.x === b.x && a.y === b.y)))
  )
    return [];
  const dx = w.b.x - w.a.x,
    dy = w.b.y - w.a.y,
    len = Math.hypot(dx, dy);
  if (!len) return [];
  const along = (p: PathPoint) => ((p.x - w.a.x) * dx + (p.y - w.a.y) * dy) / len;
  const across = (p: PathPoint) => ((p.y - w.a.y) * dx - (p.x - w.a.x) * dy) / len;
  const s = along(a),
    t = along(b),
    r = w.thicknessMm / 2 + 0.001;
  const x = band(s, t, 0, len),
    y = band(across(a), across(b), -r, r),
    z = band(a.zMm, b.zMm, 0, h);
  if (!x || !y || !z) return [];
  let cursor = Math.max(x[0], y[0], z[0]);
  const end = Math.min(x[1], y[1], z[1]);
  if (cursor >= end) return [];
  const covered = [
    ...zones.horizontal.map((v) => band(a.zMm, b.zMm, v.zFrom, v.zTo)),
    ...zones.vertical.map((v) => band(s, t, v.sFrom, v.sTo)),
  ]
    .filter((v): v is Interval => v !== null)
    .sort((u, v) => u[0] - v[0]);
  const gaps: Interval[] = [];
  for (const [lo, hi] of covered) {
    if (lo >= end) break;
    if (lo > cursor + 1e-9) gaps.push([cursor, lo]);
    cursor = Math.max(cursor, hi);
  }
  if (cursor + 1e-9 < end) gaps.push([cursor, end]);
  return gaps;
}

/** Sjednocení požadavků sousedních stěn pro jeden úsek jednoho kabelu. */
export function sleeveSegments(a: PathPoint, b: PathPoint, intervals: Interval[]) {
  const merged: Interval[] = [];
  for (const [lo, hi] of intervals.sort((x, y) => x[0] - y[0])) {
    const last = merged.at(-1);
    if (last && lo <= last[1] + 1e-9) last[1] = Math.max(last[1], hi);
    else merged.push([lo, hi]);
  }
  const point = (t: number) => ({
    floorId: a.floorId,
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    zMm: a.zMm + (b.zMm - a.zMm) * t,
  });
  const length = Math.hypot(b.x - a.x, b.y - a.y, b.zMm - a.zMm);
  return merged.map(([lo, hi]) => ({
    start: point(lo),
    end: point(hi),
    lengthMm: length * (hi - lo),
  }));
}
