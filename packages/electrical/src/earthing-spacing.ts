import type { Point } from '@ed/core';
import { interiorPoint, pointInPolygon, signedArea } from '@ed/geometry';

export interface WireEdge {
  a: Point;
  b: Point;
  lengthM: number;
}
const at = (v: Point) => `${Math.round(v.x)},${Math.round(v.y)}`;

/**
 * Rozestup svodů po obvodu budovy, m; null = nejde určit.
 *
 * Základový zemnič má příčné spoje a bývá propojený s vedlejší budovou, proto nestačí jedna
 * smyčka. Vedení se v půdorysu rozdělí na oka: oko mezi dvěma budovami (bez místnosti, sousedí
 * se dvěma skupinami ok s místnostmi) se vynechá a měří se po vnějším obvodu každé skupiny.
 * `downs` jsou místa svodu ve vedení, `rooms` obrysy místností.
 */
export function downSpacing(
  wires: readonly WireEdge[],
  downs: readonly (readonly Point[])[],
  rooms: readonly (readonly Point[])[],
): number[] | null {
  const pos = new Map<string, Point>();
  const links = new Map<string, Map<string, number>>();
  for (const { a, b, lengthM } of wires) {
    const [i, j] = [at(a), at(b)];
    if (i === j) continue;
    pos.set(i, a).set(j, b);
    for (const [from, to] of [
      [i, j],
      [j, i],
    ] as const) {
      const near = links.get(from) ?? new Map<string, number>();
      near.set(to, Math.min(lengthM, near.get(to) ?? Infinity));
      links.set(from, near);
    }
  }
  // odbočky ke svodu, přípojnici nebo tyči; svod na jejich konci patří k místu připojení
  const branch = new Map<string, string>();
  for (let again = true; again;) {
    again = false;
    for (const [n, near] of links)
      if (near.size === 1) {
        const [to] = near.keys();
        branch.set(n, to!);
        links.get(to!)!.delete(n);
        near.clear();
        again = true;
      }
  }

  // oka: v každém uzlu se pokračuje první hranou po směru hodin od té, kterou se přišlo
  const angle = (from: string, to: string) => {
    const [p, q] = [pos.get(from)!, pos.get(to)!];
    return Math.atan2(q.y - p.y, q.x - p.x);
  };
  const turn = new Map(
    [...links].map(([n, near]) => [n, [...near.keys()].sort((a, b) => angle(n, a) - angle(n, b))]),
  );
  const seen = new Set<string>();
  const faces: { edges: string[]; polygon: Point[] }[] = [];
  for (const [start, list] of turn)
    for (const first of list) {
      if (seen.has(`${start}>${first}`)) continue;
      const path: string[] = [];
      let [from, to] = [start, first];
      while (!seen.has(`${from}>${to}`)) {
        seen.add(`${from}>${to}`);
        path.push(from);
        const round = turn.get(to)!;
        const next = round[(round.indexOf(from) - 1 + round.length) % round.length]!;
        [from, to] = [to, next];
      }
      const polygon = path.map((n) => pos.get(n)!);
      if (signedArea(polygon) <= 0) continue;
      faces.push({
        edges: path.map((n, i) => [n, path[(i + 1) % path.length]!].sort().join('|')),
        polygon,
      });
    }
  if (!faces.length) return null;

  const groups = (list: readonly number[]) => {
    const left = new Set(list);
    const out: number[][] = [];
    for (const f of list) {
      if (!left.delete(f)) continue;
      const group = [f];
      for (const g of group)
        for (const h of [...left])
          if (faces[h]!.edges.some((e) => faces[g]!.edges.includes(e))) {
            left.delete(h);
            group.push(h);
          }
      out.push(group);
    }
    return out;
  };
  const all = faces.map((_, i) => i);
  const inRooms = rooms.flatMap((r) => interiorPoint(r) ?? []);
  const lived = all.filter((i) => {
    const { polygon } = faces[i]!;
    const own = interiorPoint(polygon);
    return (
      inRooms.some((q) => pointInPolygon(q, polygon)) ||
      (own !== null && rooms.some((r) => pointInPolygon(own, r)))
    );
  });
  const buildings = groups(lived);
  const between = (i: number) =>
    !lived.includes(i) &&
    buildings.filter((g) => g.some((f) => faces[f]!.edges.some((e) => faces[i]!.edges.includes(e))))
      .length > 1;

  const result: (number | null)[] = downs.map(() => null);
  for (const group of groups(all.filter((i) => !between(i)))) {
    const uses = new Map<string, number>();
    for (const f of group) for (const e of faces[f]!.edges) uses.set(e, (uses.get(e) ?? 0) + 1);
    const ring = new Map<string, string[]>();
    let size = 0;
    for (const [e, n] of uses) {
      if (n !== 1) continue;
      const [a, b] = e.split('|') as [string, string];
      ring.set(a, [...(ring.get(a) ?? []), b]);
      ring.set(b, [...(ring.get(b) ?? []), a]);
      size += 1;
    }
    if (!size || [...ring.values()].some((x) => x.length !== 2)) continue;
    const run = new Map<string, number>();
    let total = 0;
    let before = '';
    let here = [...ring.keys()][0]!;
    while (!run.has(here)) {
      run.set(here, total);
      const [x, y] = ring.get(here)! as [string, string];
      const next = x === before ? y : x;
      total += links.get(here)!.get(next)!;
      [before, here] = [here, next];
    }
    if (run.size !== size) continue;
    const hits = downs.flatMap((points, i) => {
      for (const v of points) {
        let n: string | undefined = at(v);
        while (n !== undefined && !run.has(n)) n = branch.get(n);
        if (n !== undefined) return [{ i, s: run.get(n)! }];
      }
      return [];
    });
    hits.sort((a, b) => a.s - b.s);
    hits.forEach((h, k) => {
      const next = hits[k + 1];
      result[h.i] = next ? next.s - h.s : total - h.s + hits[0]!.s;
    });
  }
  return result.includes(null) ? null : (result as number[]);
}
