import { type Vec2, add, cross, distance, dot, lerp, scale, sub } from './vec2';

export interface Projection {
  /** Parametr na úsečce 0..1 (oříznutý). */
  t: number;
  point: Vec2;
  distance: number;
}

/** Nejbližší bod úsečky a–b k bodu p. */
export function projectOnSegment(p: Vec2, a: Vec2, b: Vec2): Projection {
  const ab = sub(b, a);
  const len2 = dot(ab, ab);
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, dot(sub(p, a), ab) / len2));
  const point = lerp(a, b, t);
  return { t, point, distance: distance(p, point) };
}

/** Průsečík přímek p + s·r a q + u·w; null pro rovnoběžky. Vrací parametry s, u. */
export function lineIntersection(
  p: Vec2,
  r: Vec2,
  q: Vec2,
  w: Vec2,
  eps = 1e-9,
): { s: number; u: number; point: Vec2 } | null {
  const denom = cross(r, w);
  if (Math.abs(denom) < eps * Math.max(1, Math.hypot(r.x, r.y) * Math.hypot(w.x, w.y))) return null;
  const qp = sub(q, p);
  const s = cross(qp, w) / denom;
  const u = cross(qp, r) / denom;
  return { s, u, point: add(p, scale(r, s)) };
}

/** Průsečík dvou úseček včetně koncových bodů; null, pokud se neprotínají. */
export function segmentIntersection(
  a: Vec2,
  b: Vec2,
  c: Vec2,
  d: Vec2,
): { t: number; u: number; point: Vec2 } | null {
  const hit = lineIntersection(a, sub(b, a), c, sub(d, c));
  if (!hit) return null;
  const e = 1e-9;
  if (hit.s < -e || hit.s > 1 + e || hit.u < -e || hit.u > 1 + e) return null;
  return { t: hit.s, u: hit.u, point: hit.point };
}
