import { interiorPoint } from './interior';
import { pointInPolygon, signedArea } from './polygon';
import type { Vec2 } from './vec2';

/** Pásy nižší než tohle (mm) vznikají jen zaokrouhlením souřadnic. */
const THIN = 1e-7;
/** Hrany bližší než tohle (mm) se dotýkají. */
const TOUCH = 1e-4;

/** Díl plochy mezi dvěma vodorovnými řezy: levá a pravá hrana u spodního (0) a horního (1). */
export interface Trap {
  v0: number;
  v1: number;
  l0: number;
  l1: number;
  r0: number;
  r1: number;
}

/**
 * Projde plochu všech tvarů po dílech, uvnitř kterých se nic neláme, a u každého řekne, které tvary
 * ho kryjí. Pásy vedou mezi všemi vrcholy a průsečíky hran, plocha dílu je proto přesná.
 */
function sweep(
  shapes: readonly (readonly Vec2[])[],
  visit: (inside: readonly boolean[], mm2: number, at: Trap) => void,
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
      .map((e) => ({ ...e, x: e.a.x + (y - e.a.y) * e.dx }))
      .sort((a, b) => a.x - b.x);
    inside.fill(false);
    row.forEach((e, n) => {
      inside[e.k] = !inside[e.k];
      const next = row[n + 1];
      if (next && next.x > e.x) {
        const at = (v: typeof e, w: number) => v.a.x + (w - v.a.y) * v.dx;
        visit(inside, (next.x - e.x) * (y1 - y0), {
          v0: y0,
          v1: y1,
          l0: at(e, y0),
          l1: at(e, y1),
          r0: at(next, y0),
          r1: at(next, y1),
        });
      }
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

/** Místa, která vyhoví podmínce, jako lichoběžníky; sousedy ve stejném pásu spojí. */
export function regionTraps(
  shapes: readonly (readonly Vec2[])[],
  keep: (inside: readonly boolean[]) => boolean,
): Trap[] {
  const traps: Trap[] = [];
  sweep(shapes, (inside, _mm2, at) => {
    if (!keep(inside) || Math.max(at.r0 - at.l0, at.r1 - at.l1) < TOUCH) return;
    const prev = traps.at(-1);
    if (
      prev?.v0 === at.v0 &&
      Math.abs(prev.r0 - at.l0) < TOUCH &&
      Math.abs(prev.r1 - at.l1) < TOUCH
    ) {
      prev.r0 = at.r0;
      prev.r1 = at.r1;
    } else traps.push({ ...at });
  });
  return traps;
}

export interface Box {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}
export interface RegionPart extends Box {
  traps: Trap[];
  areaMm2: number;
}

/** Část lichoběžníku v obdélníku; hrany jsou přímé, meze proto leží na koncích výšky. */
function clip(t: Trap, box: Box): Trap | null {
  let [v0, v1] = [Math.max(t.v0, box.v0), Math.min(t.v1, box.v1)];
  const at = (a: number, b: number, v: number) => a + ((b - a) * (v - t.v0)) / (t.v1 - t.v0);
  // výška, ve které je levá hrana před koncem a pravá za začátkem obdélníku
  const above = (a: number, b: number, limit: number, sign: number) => {
    const [p, q] = [sign * (a - limit), sign * (b - limit)];
    if (p <= 0 && q <= 0) v1 = v0;
    else if (p * q < 0) {
      const v = t.v0 + ((t.v1 - t.v0) * p) / (p - q);
      if (p > 0) v1 = Math.min(v1, v);
      else v0 = Math.max(v0, v);
    }
  };
  above(t.l0, t.l1, box.u1, -1);
  above(t.r0, t.r1, box.u0, 1);
  if (v1 - v0 < TOUCH) return null;
  const cut = {
    v0,
    v1,
    l0: Math.max(box.u0, at(t.l0, t.l1, v0)),
    l1: Math.max(box.u0, at(t.l0, t.l1, v1)),
    r0: Math.min(box.u1, at(t.r0, t.r1, v0)),
    r1: Math.min(box.u1, at(t.r0, t.r1, v1)),
  };
  return Math.max(cut.r0 - cut.l0, cut.r1 - cut.l1) < TOUCH ? null : cut;
}

/** Souvislé části plochy, případně jen v obdélníku. Dotyk v bodě části nespojí. */
export function regionParts(traps: readonly Trap[], box?: Box): RegionPart[] {
  const list = (box ? traps.flatMap((t) => clip(t, box) ?? []) : [...traps]).sort(
    (a, b) => a.v0 - b.v0,
  );
  const group = list.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i]!)));
  list.forEach((a, i) => {
    for (let j = i + 1; j < list.length && list[j]!.v0 <= a.v1 + TOUCH; j++) {
      const b = list[j]!;
      if (Math.abs(b.v0 - a.v1) > TOUCH) continue;
      if (Math.min(a.r1, b.r0) - Math.max(a.l1, b.l0) > TOUCH) group[root(j)] = root(i);
    }
  });
  const parts = new Map<number, RegionPart>();
  list.forEach((t, i) => {
    const k = root(i);
    const old = parts.get(k);
    const areaMm2 = ((t.r0 - t.l0 + t.r1 - t.l1) / 2) * (t.v1 - t.v0);
    const part = old ?? { u0: Infinity, u1: -Infinity, v0: t.v0, v1: t.v1, traps: [], areaMm2: 0 };
    part.u0 = Math.min(part.u0, t.l0, t.l1);
    part.u1 = Math.max(part.u1, t.r0, t.r1);
    part.v0 = Math.min(part.v0, t.v0);
    part.v1 = Math.max(part.v1, t.v1);
    part.traps.push(t);
    part.areaMm2 += areaMm2;
    parts.set(k, part);
  });
  return [...parts.values()];
}

export interface RegionFace {
  polygon: Vec2[];
  holes: Vec2[][];
}
/** Obrysy plochy, která vyhoví podmínce; obrys vede proti směru hodin, díry po směru. */
export function regionFaces(
  shapes: readonly (readonly Vec2[])[],
  keep: (inside: readonly boolean[]) => boolean,
): RegionFace[] {
  const traps = regionTraps(shapes, keep);
  const key = (v: Vec2) => `${Math.round(v.x * 100)},${Math.round(v.y * 100)}`;
  const from = new Map<string, { a: Vec2; b: Vec2 }[]>();
  const push = (a: Vec2, b: Vec2) => {
    if (key(a) !== key(b)) from.set(key(a), [...(from.get(key(a)) ?? []), { a, b }]);
  };
  const levels = new Map<number, { up: [number, number][]; down: [number, number][] }>();
  const level = (y: number) => {
    const k = Math.round(y * 100);
    const old = levels.get(k) ?? { up: [], down: [] };
    levels.set(k, old);
    return old;
  };
  for (const t of traps) {
    push({ x: t.r0, y: t.v0 }, { x: t.r1, y: t.v1 });
    push({ x: t.l1, y: t.v1 }, { x: t.l0, y: t.v0 });
    level(t.v0).up.push([t.l0, t.r0]);
    level(t.v1).down.push([t.l1, t.r1]);
  }
  // vodorovná hrana zůstane jen tam, kde je plocha z jedné strany
  for (const [k, { up, down }] of levels) {
    const y = k / 100;
    const xs = [...new Set([...up, ...down].flat())].sort((a, b) => a - b);
    xs.slice(1).forEach((x1, i) => {
      const x0 = xs[i]!;
      const mid = (x0 + x1) / 2;
      const on = (list: [number, number][]) => list.some(([l, r]) => l < mid && r > mid);
      const [above, below] = [on(up), on(down)];
      if (above && !below) push({ x: x0, y }, { x: x1, y });
      if (below && !above) push({ x: x1, y }, { x: x0, y });
    });
  }
  const loops: Vec2[][] = [];
  const angle = (e: { a: Vec2; b: Vec2 }) => Math.atan2(e.b.y - e.a.y, e.b.x - e.a.x);
  for (const list of from.values())
    while (list.length) {
      const first = list.pop()!;
      const loop = [first.a];
      let edge = first;
      while (key(edge.b) !== key(first.a)) {
        loop.push(edge.b);
        const next = from.get(key(edge.b));
        if (!next?.length) break;
        // ve společném vrcholu zahne co nejvíc doleva, ať se plochy neslijí
        const back = angle({ a: edge.b, b: edge.a });
        const turn = (e: { a: Vec2; b: Vec2 }) => {
          const d = (back - angle(e)) % (2 * Math.PI);
          return d <= 1e-9 ? d + 2 * Math.PI : d;
        };
        const best = next.reduce((a, b) => (turn(b) < turn(a) ? b : a));
        next.splice(next.indexOf(best), 1);
        edge = best;
      }
      const clean = loop.filter((v, i) => {
        const [a, b] = [loop.at(i - 1)!, loop[(i + 1) % loop.length]!];
        const cross = (v.x - a.x) * (b.y - v.y) - (v.y - a.y) * (b.x - v.x);
        return Math.abs(cross) > 0.01 * Math.hypot(b.x - a.x, b.y - a.y);
      });
      if (clean.length >= 3) loops.push(clean);
    }
  const faces = loops
    .filter((x) => signedArea(x) > 0)
    .map((polygon): RegionFace => ({ polygon, holes: [] }));
  for (const hole of loops.filter((x) => signedArea(x) < 0)) {
    const at = interiorPoint(hole)!;
    faces
      .filter((f) => pointInPolygon(at, f.polygon))
      .sort((a, b) => signedArea(a.polygon) - signedArea(b.polygon))[0]
      ?.holes.push(hole);
  }
  return faces;
}
