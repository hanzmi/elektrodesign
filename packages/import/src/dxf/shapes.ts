import type { PdfSegment, Pt } from '../pdf/types';

/** Tvary entit DXF jako úsečky a Bézierovy křivky v souřadnicích výkresu (y nahoru). */

/** Afinní zobrazení [a b c d e f]: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Matrix = readonly [number, number, number, number, number, number];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** Nejdřív `n`, potom `m`. */
export const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

export const apply = (m: Matrix, p: Pt): Pt => ({
  x: m[0] * p.x + m[2] * p.y + m[4],
  y: m[1] * p.x + m[3] * p.y + m[5],
});

export const mapSegment = (s: PdfSegment, f: (p: Pt) => Pt): PdfSegment =>
  s.kind === 'line'
    ? { kind: 'line', a: f(s.a), b: f(s.b) }
    : { kind: 'curve', a: f(s.a), c1: f(s.c1), c2: f(s.c2), b: f(s.b) };

export const rad = (deg: number) => (deg * Math.PI) / 180;

/**
 * Oblouk c + u·cos t + v·sin t od a0 do a1 (rad). Čtvrtkruh a menší je jediná křivka, aby ho
 * rozpoznání poznalo jako dveřní křídlo.
 */
export function arc(c: Pt, u: Pt, v: Pt, a0: number, a1: number): PdfSegment[] {
  const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 2 + 1e-3)));
  const step = (a1 - a0) / n;
  const k = (4 / 3) * Math.tan(step / 4);
  const at = (t: number): Pt => ({
    x: c.x + u.x * Math.cos(t) + v.x * Math.sin(t),
    y: c.y + u.y * Math.cos(t) + v.y * Math.sin(t),
  });
  const tangent = (t: number): Pt => ({
    x: -u.x * Math.sin(t) + v.x * Math.cos(t),
    y: -u.y * Math.sin(t) + v.y * Math.cos(t),
  });
  return Array.from({ length: n }, (_, i) => {
    const [t0, t1] = [a0 + i * step, a0 + (i + 1) * step];
    const [a, b, ta, tb] = [at(t0), at(t1), tangent(t0), tangent(t1)];
    return {
      kind: 'curve',
      a,
      c1: { x: a.x + k * ta.x, y: a.y + k * ta.y },
      c2: { x: b.x - k * tb.x, y: b.y - k * tb.y },
      b,
    };
  });
}

/** Kruhový oblouk proti směru hodin, úhly ve stupních. */
export function circleArc(c: Pt, r: number, fromDeg: number, toDeg: number): PdfSegment[] {
  let sweep = (toDeg - fromDeg) % 360;
  if (sweep <= 0) sweep += 360;
  return arc(c, { x: r, y: 0 }, { x: 0, y: r }, rad(fromDeg), rad(fromDeg + sweep));
}

/** Vrchol lomené čáry; `bulge` = tečna čtvrtiny úhlu oblouku k dalšímu vrcholu. */
export interface BulgePt extends Pt {
  bulge: number;
}

export function polyline(pts: readonly BulgePt[], closed: boolean): PdfSegment[] {
  const out: PdfSegment[] = [];
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const d = { x: b.x - a.x, y: b.y - a.y };
    if (d.x === 0 && d.y === 0) continue;
    if (Math.abs(a.bulge) < 1e-9) {
      out.push({ kind: 'line', a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y } });
      continue;
    }
    const h = (1 - a.bulge * a.bulge) / (4 * a.bulge);
    const c = { x: (a.x + b.x) / 2 - d.y * h, y: (a.y + b.y) / 2 + d.x * h };
    const r = Math.hypot(a.x - c.x, a.y - c.y);
    const from = Math.atan2(a.y - c.y, a.x - c.x);
    out.push(...arc(c, { x: r, y: 0 }, { x: 0, y: r }, from, from + 4 * Math.atan(a.bulge)));
  }
  return out;
}

export const lines = (pts: readonly Pt[], closed: boolean) =>
  polyline(
    pts.map((p) => ({ ...p, bulge: 0 })),
    closed,
  );

const SPLINE_STEPS = 8;

/** B-spline (de Boor) jako lomená čára; bez řídicích bodů prochází zadanými body. */
export function spline(
  degree: number,
  knots: readonly number[],
  ctrl: readonly Pt[],
  weights: readonly number[],
  fit: readonly Pt[],
): PdfSegment[] {
  if (ctrl.length <= degree || degree < 1 || knots.length < ctrl.length + degree + 1)
    return lines(fit.length > 1 ? fit : ctrl, false);
  const w = ctrl.map((_, i) => weights[i] ?? 1);
  const at = (t: number, span: number): Pt => {
    const d = Array.from({ length: degree + 1 }, (_, j) => {
      const i = span - degree + j;
      return { x: ctrl[i]!.x * w[i]!, y: ctrl[i]!.y * w[i]!, w: w[i]! };
    });
    for (let r = 1; r <= degree; r++)
      for (let j = degree; j >= r; j--) {
        const i = span - degree + j;
        const den = knots[i + degree - r + 1]! - knots[i]!;
        const f = den === 0 ? 0 : (t - knots[i]!) / den;
        const [p, q] = [d[j - 1]!, d[j]!];
        d[j] = {
          x: p.x + (q.x - p.x) * f,
          y: p.y + (q.y - p.y) * f,
          w: p.w + (q.w - p.w) * f,
        };
      }
    const e = d[degree]!;
    return { x: e.x / e.w, y: e.y / e.w };
  };
  const pts: Pt[] = [];
  for (let s = degree; s < ctrl.length; s++) {
    const [t0, t1] = [knots[s]!, knots[s + 1]!];
    if (t1 <= t0) continue;
    for (let i = pts.length ? 1 : 0; i <= SPLINE_STEPS; i++)
      pts.push(at(t0 + ((t1 - t0) * i) / SPLINE_STEPS, s));
  }
  return lines(pts, false);
}
