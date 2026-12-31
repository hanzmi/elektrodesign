import type { Id, Point, Project } from '@ed/core';
import type { FoundationPlan } from './foundation-plan';
import { foundationTakeoff } from './foundation';
import { pointInPolygon } from './polygon';
import { projectOnSegment, segmentIntersection } from './segment';
import { distance, lerp } from './vec2';

type RoutePoint = FoundationPlan['routes'][number]['a'];
export interface TraceStep {
  edgeId: Id;
  routeId: Id;
  label: string;
  discipline: FoundationPlan['routes'][number]['discipline'];
  /** Ve směru od místa, kde sledování začalo; výšky os v mm nad ±0. */
  from: RoutePoint;
  to: RoutePoint;
  /** Úsek, ze kterého se sem přišlo; null = začátek. */
  parentId: Id | null;
  /** node = společný uzel, place = konec jiné trasy stejného druhu přesně ve stejném místě. */
  link: 'start' | 'node' | 'place';
  /** down = za dolním koncem prvního úseku, up = za horním. */
  side: 'down' | 'up';
  /** Uzel před úsekem se dělí. */
  branch: boolean;
  lengthMm: number;
  /** Pokles ve směru sledování v %; null = svislý úsek. */
  fallPct: number | null;
  /** Půdorysný odskok konce od začátku sledování. */
  offsetMm: number;
  /** Úrovně řezu, kterými úsek prochází. */
  levels: string[];
  /** Průchod deskou; openingId null = otvor chybí. */
  slab: { x: number; y: number; zMm: number; openingId: Id | null } | null;
  /** Úsek vede tělesem pasu v těchto výškách. */
  strips: { stripId: Id; runId: Id; lowMm: number; highMm: number }[];
}
export interface FoundationTrace {
  origin: Point;
  steps: TraceStep[];
  /** Jiné trasy stejného druhu, které svislicí jen procházejí; spojené nejsou. */
  near: { edgeId: Id; label: string; distanceMm: number }[];
}

/** Části úsečky uvnitř mnohoúhelníku jako dvojice parametrů 0 až 1. */
function insideParts(a: Point, b: Point, polygon: Point[]): [number, number][] {
  if (distance(a, b) < 1) return pointInPolygon(a, polygon) ? [[0, 1]] : [];
  const cuts = polygon.flatMap((v, i) => {
    const hit = segmentIntersection(a, b, v, polygon[(i + 1) % polygon.length]!);
    return hit ? [hit.t] : [];
  });
  const ts = [0, ...cuts, 1].sort((x, y) => x - y);
  return ts.slice(1).flatMap((t, i): [number, number][] => {
    const s = ts[i]!;
    return t - s > 1e-6 && pointInPolygon(lerp(a, b, (s + t) / 2), polygon) ? [[s, t]] : [];
  });
}

/**
 * Jde po skutečných vazbách trasy, ne po blízkosti v půdorysu. Nic nespojuje ani nezakládá: trasa
 * má dál jedno ID a jednu délku, chybějící otvor v desce jen ohlásí.
 */
export function foundationTrace(
  p: Project,
  plan: FoundationPlan,
  startId: Id,
  at: Point | null = null,
  toleranceMm = 25,
): FoundationTrace | null {
  const byId = new Map(plan.routes.map((r) => [r.id, r]));
  const start = byId.get(startId);
  if (!start) return null;
  const { slab, layers } = foundationTakeoff(p);
  const same = plan.routes.filter((r) => r.discipline === start.discipline);
  const place = (v: RoutePoint) => [v.x, v.y, v.zMm].map(Math.round).join();
  const nodeIds = (id: Id) => [p.routeEdges[id]!.a, p.routeEdges[id]!.b] as const;
  const ends = new Map<string, { id: Id; first: boolean }[]>();
  for (const r of same)
    for (const first of [true, false]) {
      const key = place(first ? r.a : r.b);
      ends.set(key, [...(ends.get(key) ?? []), { id: r.id, first }]);
    }
  const down = start.a.zMm >= start.b.zMm;
  const [top, bottom] = down ? [start.a, start.b] : [start.b, start.a];
  const origin = at ?? { x: top.x, y: top.y };

  const floors = plan.levels.filter((l) => l.kind === 'floor');
  const levelsOf = (low: number, high: number, inSlab: boolean, inStrip: boolean) =>
    plan.levels.flatMap((l) => {
      const over = (from: number, to: number) =>
        low === high ? low >= from && low < to : low < to - 1e-6 && high > from + 1e-6;
      const i = floors.indexOf(l);
      const lowest = slab ? slab.z1 : plan.lowerFaceMm!;
      const base = i === floors.length - 1 ? lowest : l.elevationMm!;
      const hit =
        l.kind === 'floor'
          ? over(base, floors[i - 1]?.elevationMm ?? Infinity)
          : l.kind === 'slab'
            ? inSlab
            : l.kind === 'layers'
              ? layers.some((x) => over(x.z0, x.z1))
              : l.kind === 'services'
                ? low < plan.lowerFaceMm!
                : inStrip;
      return hit ? [l.id] : [];
    });

  const crossSlab = (a: RoutePoint, b: RoutePoint): TraceStep['slab'] => {
    if (!slab || Math.min(a.zMm, b.zMm) > slab.z0 || Math.max(a.zMm, b.zMm) < slab.z1) return null;
    const zMm = (slab.z0 + slab.z1) / 2;
    const v = lerp(a, b, (zMm - a.zMm) / (b.zMm - a.zMm));
    if (!plan.polygons.some((x) => pointInPolygon(v, x))) return null;
    const opening = plan.features.find((x) => x.kind === 'opening' && pointInPolygon(v, x.polygon));
    return { x: v.x, y: v.y, zMm, openingId: opening?.id ?? null };
  };
  const inStrips = (a: RoutePoint, b: RoutePoint) =>
    plan.pieces.flatMap((x) => {
      const zs = insideParts(a, b, x.polygon).flatMap(([s, t]) => {
        const [u, v] = [a.zMm + s * (b.zMm - a.zMm), a.zMm + t * (b.zMm - a.zMm)];
        const [lowMm, highMm] = [Math.max(Math.min(u, v), x.z0), Math.min(Math.max(u, v), x.z1)];
        const flat = u === v && u > x.z0 && u < x.z1;
        return flat || highMm - lowMm > 1e-6 ? [lowMm, highMm] : [];
      });
      return zs.length
        ? [
            {
              ...{ stripId: x.stripId, runId: x.runId },
              ...{ lowMm: Math.min(...zs), highMm: Math.max(...zs) },
            },
          ]
        : [];
    });

  const steps: TraceStep[] = [];
  const seen = new Set<Id>([startId]);
  const add = (
    id: Id,
    [from, to]: [RoutePoint, RoutePoint],
    x: Pick<TraceStep, 'parentId' | 'link' | 'side' | 'branch'>,
  ) => {
    const { routeId, label, discipline } = byId.get(id)!;
    const flat = distance(from, to);
    const through = crossSlab(from, to);
    const strips = inStrips(from, to);
    const [low, high] = [Math.min(from.zMm, to.zMm), Math.max(from.zMm, to.zMm)];
    steps.push({
      ...{ edgeId: id, routeId, label, discipline, from, to, ...x },
      lengthMm: Math.hypot(flat, to.zMm - from.zMm),
      fallPct: flat < 1 ? null : ((from.zMm - to.zMm) / flat) * 100,
      offsetMm: distance(origin, to),
      levels: levelsOf(low, high, !!through, strips.length > 0),
      ...{ slab: through, strips },
    });
  };
  add(startId, [top, bottom], { parentId: null, link: 'start', side: 'down', branch: false });
  const walk = (parentId: Id, end: RoutePoint, endNode: Id, side: TraceStep['side']) => {
    // zásobník místo rekurze, trasa může mít tisíce úseků
    const stack = [{ parentId, end, endNode }];
    while (stack.length) {
      const from = stack.pop()!;
      const { medium } = byId.get(from.parentId)!;
      const next = (ends.get(place(from.end)) ?? []).filter(
        (x) =>
          !seen.has(x.id) &&
          // studená a teplá voda se stejným místem spojené nejsou, vodiče uzemnění ano
          (nodeIds(x.id)[x.first ? 0 : 1] === from.endNode ||
            start.discipline === 'earthing' ||
            byId.get(x.id)!.medium === medium),
      );
      for (const x of next) seen.add(x.id);
      const found = next.map(({ id, first }) => {
        const r = byId.get(id)!;
        const [near, far] = nodeIds(id);
        const [node, other] = first ? [near, far] : [far, near];
        const points: [RoutePoint, RoutePoint] = first ? [r.a, r.b] : [r.b, r.a];
        return { id, points, other, link: node === from.endNode ? 'node' : 'place' } as const;
      });
      // hlavní směr dolů napřed
      found.sort((x, y) => x.points[1].zMm - y.points[1].zMm);
      for (const x of found) {
        const branch = found.length > 1;
        add(x.id, x.points, { parentId: from.parentId, link: x.link, side, branch });
      }
      for (const x of [...found].reverse())
        stack.push({ parentId: x.id, end: x.points[1], endNode: x.other });
    }
  };
  const [first, second] = nodeIds(startId);
  walk(startId, bottom, down ? second : first, 'down');
  walk(startId, top, down ? first : second, 'up');
  const near = same.flatMap((r) => {
    const { distance: distanceMm } = projectOnSegment(origin, r.a, r.b);
    if (seen.has(r.id) || distanceMm > toleranceMm + 1e-6) return [];
    return [{ edgeId: r.id, label: r.label, distanceMm }];
  });
  return { origin, steps, near };
}
