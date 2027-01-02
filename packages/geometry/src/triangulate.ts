import { signedArea } from './polygon';
import type { Vec2 } from './vec2';

const cross2 = (a: Vec2, b: Vec2, c: Vec2) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

/** Trojúhelníky rovinné plochy s otvory jako indexy do `[obrys, ...otvory]` za sebou. */
export function triangulate(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[] = []) {
  const points = [outline, ...holes].flat();
  let start = outline.length;
  let ring = outline.map((_, i) => i);
  if (signedArea([...outline]) < 0) ring.reverse();
  const inner = holes
    .map((h) => {
      const ids = h.map((_, i) => start + i);
      start += h.length;
      // otvor jde proti směru obrysu
      return signedArea([...h]) > 0 ? ids.reverse() : ids;
    })
    .filter((h) => h.length > 2)
    .sort((a, b) => maxX(points, b) - maxX(points, a));
  for (const hole of inner) ring = bridge(points, ring, hole);
  return ears(points, ring);
}
const maxX = (points: readonly Vec2[], ids: readonly number[]) =>
  Math.max(...ids.map((i) => points[i]!.x));

/** Připojí otvor k obrysu nejkratší spojnicí, která nic nekříží. */
function bridge(points: readonly Vec2[], ring: number[], hole: number[]) {
  const edges = [ring, hole].flatMap((r) => r.map((a, i) => [a, r[(i + 1) % r.length]!] as const));
  const pairs = ring
    .flatMap((a, i) => hole.map((b, j) => ({ a, b, i, j, d: gap(points[a]!, points[b]!) })))
    .sort((x, y) => x.d - y.d);
  const free = pairs.find(({ a, b }) =>
    edges.every(
      ([c, d]) =>
        same(points[c]!, points[a]!) ||
        same(points[d]!, points[a]!) ||
        same(points[c]!, points[b]!) ||
        same(points[d]!, points[b]!) ||
        !crossing(points[a]!, points[b]!, points[c]!, points[d]!),
    ),
  );
  if (!free) return ring;
  const turned = [...hole.slice(free.j), ...hole.slice(0, free.j + 1)];
  return [...ring.slice(0, free.i + 1), ...turned, ...ring.slice(free.i)];
}
const gap = (a: Vec2, b: Vec2) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const same = (a: Vec2, b: Vec2) => a.x === b.x && a.y === b.y;
function crossing(a: Vec2, b: Vec2, c: Vec2, d: Vec2) {
  const [p, q] = [cross2(a, b, c), cross2(a, b, d)];
  const [r, s] = [cross2(c, d, a), cross2(c, d, b)];
  return p * q <= 0 && r * s <= 0 && !(p === 0 && q === 0);
}

function ears(points: readonly Vec2[], input: number[]) {
  const ring = [...input];
  const out: [number, number, number][] = [];
  let guard = ring.length * ring.length + 10;
  let i = 0;
  while (ring.length > 3 && guard-- > 0) {
    const n = ring.length;
    const [a, b, c] = [ring[i % n]!, ring[(i + 1) % n]!, ring[(i + 2) % n]!];
    const [p, q, r] = [points[a]!, points[b]!, points[c]!];
    const turn = cross2(p, q, r);
    const flat = Math.abs(turn) < 1e-9;
    const clear =
      turn > 0 &&
      ring.every((k) => {
        const x = points[k]!;
        if (same(x, p) || same(x, q) || same(x, r)) return true;
        return !(cross2(p, q, x) >= 0 && cross2(q, r, x) >= 0 && cross2(r, p, x) >= 0);
      });
    if (flat || clear) {
      if (!flat) out.push([a, b, c]);
      ring.splice((i + 1) % n, 1);
      i = Math.max(0, (i % n) - 1);
    } else i++;
  }
  if (
    ring.length === 3 &&
    Math.abs(cross2(points[ring[0]!]!, points[ring[1]!]!, points[ring[2]!]!)) > 1e-9
  )
    out.push([ring[0]!, ring[1]!, ring[2]!]);
  return out;
}
