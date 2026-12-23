import { type PathPoint, type Project, effectiveRouteNodes } from '@ed/core';
import { channelParts, floorWalls, frameFeed } from '@ed/geometry';
import type { RoutedCable } from './route';

type Span = [number, number];
/** Odečte obsazenou část i při částečném překrytí. */
function subtract(spans: Span[], lo: number, hi: number): Span[] {
  const out: Span[] = [];
  for (const [a, b] of spans) {
    if (a < lo) out.push([a, Math.min(b, lo)]);
    if (b > hi) out.push([Math.max(a, hi), b]);
  }
  return out;
}

type Cable = Pick<
  RoutedCable,
  'status' | 'points' | 'deviceId' | 'toDeviceId' | 'edgeIds' | 'risers'
>;
const same = (a: PathPoint, b: PathPoint) =>
  a.floorId === b.floorId && Math.hypot(a.x - b.x, a.y - b.y, a.zMm - b.zMm) < 0.01;
/** Odhad práce po osách ve zdivu. Sdílený úsek připadne prvnímu kabelu v pořadí routeAll. */
export function chaseLengths(p: Project, cables: readonly Cable[]) {
  const used = new Map<string, Span[]>();
  const nodes = effectiveRouteNodes(p);
  const walls = new Map(
    p.floorOrder.map((f) => [
      f,
      floorWalls(p, f)
        .filter((w) => p.walls[w.id]?.type !== 'drywall')
        .map((w) => {
          const dx = w.b.x - w.a.x,
            dy = w.b.y - w.a.y,
            len = Math.hypot(dx, dy);
          const project = (v: PathPoint) => ({
            s: ((v.x - w.a.x) * dx + (v.y - w.a.y) * dy) / len,
            d: ((v.y - w.a.y) * dx - (v.x - w.a.x) * dy) / len,
          });
          return {
            ...w,
            len,
            project,
            h: Math.min(p.floors[f]!.clearHeightMm, p.walls[w.id]!.heightMm),
            holes: Object.values(p.openings).filter((o) => o.wallId === w.id),
          };
        }),
    ]),
  );
  return cables.map((c) => {
    const total = { vertical: 0, horizontal: 0 };
    if (c.status === 'noRoute') return total;
    const start = frameFeed(p, c.deviceId).id,
      end = frameFeed(p, c.toDeviceId).id;
    if (start === end && c.points.length === 2) return total;
    for (let i = 1; i < c.points.length; i++) {
      if (
        c.status !== 'frozen' &&
        ((i === 1 && start !== c.deviceId) || (i === c.points.length - 1 && end !== c.toDeviceId))
      )
        continue;
      const a = c.points[i - 1]!,
        b = c.points[i]!;
      if (a.floorId !== b.floorId) continue;
      // krabice, která se kanálu dotýká, drážku k němu nepotřebuje
      const inBox = c.risers?.some(
        ({ touches, points: [u, v] }) =>
          touches && u && v && ((same(a, u) && same(b, v)) || (same(a, v) && same(b, u))),
      );
      if (inBox) continue;
      const vertical = Math.hypot(a.x - b.x, a.y - b.y) < 0.01;
      if (!vertical && Math.abs(a.zMm - b.zMm) > 0.01) continue;
      const edge = c.edgeIds
        .map((id) => p.routeEdges[id])
        .find((e) => {
          if (!e) return false;
          const u = nodes[e.a],
            v = nodes[e.b];
          if (!u || !v || u.floorId !== a.floorId || v.floorId !== a.floorId) return false;
          const dist = (x: PathPoint, y: PathPoint) =>
            Math.hypot(x.x - y.x, x.y - y.y, x.zMm - y.zMm);
          const on = (q: PathPoint) => dist(u, q) + dist(q, v) <= dist(u, v) + 0.001;
          return on(a) && on(b);
        });
      if (edge && edge.laying !== 'wallChase') continue;
      const matches: { key: string; spans: Span[]; distance: number }[] = [];
      for (const w of walls.get(a.floorId) ?? []) {
        if (!w.len || (edge?.wallId && edge.wallId !== w.id)) continue;
        const u = w.project(a),
          v = w.project(b);
        if (
          Math.abs(u.d - v.d) > 0.01 ||
          Math.abs(u.d) > w.thicknessMm / 2 + (edge?.wallId ? 50 : 0.01)
        )
          continue;
        const fixed = vertical ? u.s : a.zMm;
        if (vertical ? fixed < 0 || fixed > w.len : fixed <= 0 || fixed >= w.h) continue;
        const x = vertical ? a.zMm : u.s,
          y = vertical ? b.zMm : v.s;
        const lo = Math.max(0, Math.min(x, y)),
          hi = Math.min(vertical ? w.h : w.len, Math.max(x, y));
        if (hi - lo < 0.01) continue;
        const distance = Math.abs(Math.abs(u.d) - w.thicknessMm / 2);

        let spans: Span[] = [[lo, hi]];
        for (const o of w.holes) {
          const left = o.offsetMm - o.widthMm / 2,
            right = left + o.widthMm,
            top = o.sillMm + o.heightMm;
          if (vertical && fixed > left && fixed < right) spans = subtract(spans, o.sillMm, top);
          if (!vertical && fixed > o.sillMm && fixed < top) spans = subtract(spans, left, right);
        }
        // kanálem ve tvárnicích se kabel protáhne bez sekání
        if (vertical)
          for (const [u, v] of channelParts(p, w.id, a, b)) spans = subtract(spans, u, v);
        matches.push({
          key: [w.id, u.d < -0.01 ? 'left' : 'right', vertical, Math.round(fixed * 100)].join('/'),
          spans,
          distance,
        });
      }
      // V rohu přiřadíme svislici jen jednomu líci. Vodorovná drážka může pokračovat přes více stěn.
      if (vertical) matches.sort((a, b) => a.distance - b.distance);
      for (const best of vertical ? matches.slice(0, 1) : matches) {
        const taken = used.get(best.key) ?? [];
        let spans = best.spans;
        for (const [lo, hi] of taken) spans = subtract(spans, lo, hi);
        for (const [lo, hi] of spans) total[vertical ? 'vertical' : 'horizontal'] += hi - lo;
        taken.push(...spans);
        used.set(best.key, taken);
      }
    }
    return total;
  });
}
