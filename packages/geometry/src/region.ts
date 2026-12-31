import type { Vec2 } from './vec2';

/** Pásy nižší než tohle (mm) vznikají jen zaokrouhlením souřadnic. */
const THIN = 1e-7;

/**
 * Projde plochu všech tvarů po dílech, uvnitř kterých se nic neláme, a u každého řekne, které tvary
 * ho kryjí. Pásy vedou mezi všemi vrcholy a průsečíky hran, plocha dílu je proto přesná.
 */
function sweep(
  shapes: readonly (readonly Vec2[])[],
  visit: (inside: readonly boolean[], mm2: number) => void,
) {
  const edges = shapes.flatMap((shape, k) =>
    shape.flatMap((p, i) => {
      const q = shape[(i + 1) % shape.length]!;
      if (p.y === q.y) return [];
      const [a, b] = p.y < q.y ? [p, q] : [q, p];
      return [{ k, a, b, dx: (b.x - a.x) / (b.y - a.y) }];
    }),
  );
  edges.sort((e, f) => e.a.y - f.a.y);
  const cuts = new Set(edges.flatMap((e) => [e.a.y, e.b.y]));
  edges.forEach((e, i) => {
    for (let j = i + 1; j < edges.length && edges[j]!.a.y < e.b.y; j++) {
      const f = edges[j]!;
      if (e.dx === f.dx) continue;
      const y = (f.a.x - e.a.x + e.dx * e.a.y - f.dx * f.a.y) / (e.dx - f.dx);
      if (y > f.a.y && y < e.b.y && y < f.b.y) cuts.add(y);
    }
  });
  const ys = [...cuts].sort((a, b) => a - b);
  const inside = shapes.map(() => false);
  ys.slice(1).forEach((y1, i) => {
    const y0 = ys[i]!;
    if (y1 - y0 < THIN) return;
    const y = (y0 + y1) / 2;
    const row = edges
      .filter((e) => e.a.y < y && e.b.y > y)
      .map((e) => ({ k: e.k, x: e.a.x + (y - e.a.y) * e.dx }))
      .sort((a, b) => a.x - b.x);
    inside.fill(false);
    row.forEach((e, n) => {
      inside[e.k] = !inside[e.k];
      const next = row[n + 1];
      if (next && next.x > e.x) visit(inside, (next.x - e.x) * (y1 - y0));
    });
  });
}

/** Plocha míst, která vyhoví podmínce podle toho, ve kterých tvarech leží, m². */
export function regionAreaM2(
  shapes: readonly (readonly Vec2[])[],
  keep: (inside: readonly boolean[]) => boolean,
): number {
  let sum = 0;
  sweep(shapes, (inside, mm2) => {
    if (keep(inside)) sum += mm2;
  });
  return sum / 1e6;
}

/** Plocha každého tvaru bez míst, která kryje některý z předchozích, m². */
export function sharedAreasM2(shapes: readonly (readonly Vec2[])[]): number[] {
  const sums = shapes.map(() => 0);
  sweep(shapes, (inside, mm2) => {
    const owner = inside.indexOf(true);
    if (owner >= 0) sums[owner]! += mm2;
  });
  return sums.map((s) => s / 1e6);
}

/** Plocha rozdělená podle toho, komu díl patří: `owner` vrátí pořadí vlastníka nebo -1, m². */
export function ownedAreasM2(
  shapes: readonly (readonly Vec2[])[],
  count: number,
  owner: (inside: readonly boolean[]) => number,
): number[] {
  const sums = new Array<number>(count).fill(0);
  sweep(shapes, (inside, mm2) => {
    const k = owner(inside);
    if (k >= 0) sums[k]! += mm2;
  });
  return sums.map((s) => s / 1e6);
}
