import type { Id, Plot, PlotArea, PlotProfile, Point, Project, TerrainState } from '@ed/core';
import { applyPlacement } from './calibration';
import { convexHull } from './equipment-shape';
import { floorWalls } from './plan';
import { area, areaM2, pointInPolygon, signedArea } from './polygon';
import { wallOutlines } from './outline';
import { roomFloors } from './resolve';
import { segmentIntersection } from './segment';
import { triangulate } from './triangulate';
import { openingViews } from './twin';
import { distance } from './vec2';

/** Terén, plochy a sklony pozemku. Výška se bere jen ze zadaných bodů a mezi nimi. */
export type Spot = Point & { zMm: number };
export type TerrainTriangle = readonly [Spot, Spot, Spot];
export interface TerrainIssue {
  code: 'fewPoints' | 'duplicate' | 'breaksCross';
  state: TerrainState;
  /** Počet míst. */
  n: number;
}

// ---- rovinné pomůcky

/** Část konvexního mnohoúhelníku, kde je lineární funkce `f` nezáporná. */
function clipBy(poly: readonly Point[], f: (q: Point) => number): Point[] {
  const out: Point[] = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    const [fa, fb] = [f(a), f(b)];
    if (fa >= 0) out.push(a);
    if (fa > 0 !== fb > 0 && Math.abs(fa - fb) > 1e-12 && fa * fb < 0) {
      const t = fa / (fa - fb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  });
  return out.length > 2 && area(out) > 1e-3 ? out : [];
}
const edges = (ring: readonly Point[]) => {
  const turn = signedArea([...ring]) >= 0 ? 1 : -1;
  return ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    return (q: Point) => turn * ((b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x));
  });
};
export function intersectConvex(poly: readonly Point[], convex: readonly Point[]): Point[] {
  let rest: Point[] = [...poly];
  for (const f of edges(convex)) if (rest.length) rest = clipBy(rest, f);
  return rest;
}
export function subtractConvex(poly: readonly Point[], convex: readonly Point[]): Point[][] {
  const out: Point[][] = [];
  let rest: Point[] = [...poly];
  for (const f of edges(convex)) {
    const outside = clipBy(rest, (q) => -f(q));
    if (outside.length) out.push(outside);
    rest = clipBy(rest, f);
    if (!rest.length) break;
  }
  return out;
}
const pieces = (polygon: readonly Point[]): Point[][] =>
  triangulate(polygon).map((t) => t.map((i) => polygon[i]!));
const without = (list: readonly (readonly Point[])[], cuts: readonly (readonly Point[])[]) => {
  let rest: (readonly Point[])[] = [...list];
  for (const c of cuts) {
    const [x0, x1, y0, y1] = box(c);
    rest = rest.flatMap((r) => {
      const [a0, a1, b0, b1] = box(r);
      return a1 <= x0 || a0 >= x1 || b1 <= y0 || b0 >= y1 ? [r] : subtractConvex(r, c);
    });
  }
  return rest;
};
function box(r: readonly Point[]) {
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const q of r) {
    if (q.x < x0) x0 = q.x;
    if (q.x > x1) x1 = q.x;
    if (q.y < y0) y0 = q.y;
    if (q.y > y1) y1 = q.y;
  }
  return [x0, x1, y0, y1] as const;
}
const sumArea = (list: readonly (readonly Point[])[]) => list.reduce((s, r) => s + area(r), 0);

// ---- síť terénu

/** Delaunayova síť; lomové hrany se dělí, dokud v ní neleží celé. */
export function terrainMesh(
  spots: readonly Spot[],
  breaks: readonly (readonly Spot[])[] = [],
): { triangles: TerrainTriangle[]; duplicates: number; crossings: number; split: number } {
  const points: Spot[] = [];
  const at = new Map<string, number>();
  let duplicates = 0;
  const add = (q: Spot) => {
    const k = `${Math.round(q.x)},${Math.round(q.y)}`;
    const i = at.get(k);
    if (i !== undefined) {
      if (Math.abs(points[i]!.zMm - q.zMm) > 0.5) duplicates += 1;
      return i;
    }
    at.set(k, points.length);
    points.push({ x: q.x, y: q.y, zMm: q.zMm });
    return points.length - 1;
  };
  spots.forEach(add);
  let segments = breaks.flatMap((line) =>
    line.slice(1).map((b, i): [number, number] => [add(line[i]!), add(b)]),
  );
  // křížení dvou hran: v místě křížení může být jen jedna výška
  let crossings = 0;
  for (let i = 0; i < segments.length; i++)
    for (let j = i + 1; j < segments.length; j++) {
      const [a, b] = segments[i]!.map((k) => points[k]!) as [Spot, Spot];
      const [c, d] = segments[j]!.map((k) => points[k]!) as [Spot, Spot];
      const x = segmentIntersection(a, b, c, d);
      if (!x) continue;
      const q = 'point' in x ? (x as { point: Point }).point : (x as unknown as Point);
      const z = (p0: Spot, p1: Spot) =>
        p0.zMm + ((p1.zMm - p0.zMm) * distance(p0, q)) / (distance(p0, p1) || 1);
      if (Math.abs(z(a, b) - z(c, d)) > 1) crossings += 1;
      if ([a, b, c, d].some((v) => distance(v, q) < 1)) continue;
      const m = add({ x: q.x, y: q.y, zMm: z(a, b) });
      const [i1, i2] = segments[i]!;
      const [j1, j2] = segments[j]!;
      segments[i] = [i1, m];
      segments[j] = [j1, m];
      segments.push([m, i2], [m, j2]);
    }
  segments = segments.filter(([a, b]) => a !== b);
  let split = 0;
  let mesh: [number, number, number][] = [];
  for (let round = 0; round < 12; round++) {
    mesh = delaunay(points);
    const has = new Set(
      mesh.flatMap(([a, b, c]) =>
        [
          [a, b],
          [b, c],
          [c, a],
        ].map(([x, y]) => (x! < y! ? `${x},${y}` : `${y},${x}`)),
      ),
    );
    let changed = false;
    segments = segments.flatMap(([a, b]): [number, number][] => {
      if (has.has(a < b ? `${a},${b}` : `${b},${a}`)) return [[a, b]];
      const [p, q] = [points[a]!, points[b]!];
      if (distance(p, q) < 20) return [[a, b]];
      const m = add({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, zMm: (p.zMm + q.zMm) / 2 });
      if (m === a || m === b) return [[a, b]];
      changed = true;
      split += 1;
      return [
        [a, m],
        [m, b],
      ];
    });
    if (!changed) break;
  }
  return {
    triangles: mesh.map((t) => t.map((i) => points[i]!) as unknown as TerrainTriangle),
    ...{ duplicates, crossings, split },
  };
}
function delaunay(points: readonly Point[]): [number, number, number][] {
  if (points.length < 3) return [];
  const [x0, x1, y0, y1] = box(points);
  const c = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  // souřadnice od středu drží přesnost i u pozemků daleko od počátku
  const r = Math.max(x1 - x0, y1 - y0, 1);
  const q = [
    ...points.map((v) => ({ x: (v.x - c.x) / r, y: (v.y - c.y) / r })),
    ...[
      { x: -1e3, y: -1e3 },
      { x: 1e3, y: -1e3 },
      { x: 0, y: 1e3 },
    ],
  ];
  const n = points.length;
  interface T {
    v: [number, number, number];
    x: number;
    y: number;
    r2: number;
  }
  const tri = (a: number, b: number, d: number): T | null => {
    const [p, s, t] = [q[a]!, q[b]!, q[d]!];
    const k = 2 * ((s.x - p.x) * (t.y - p.y) - (s.y - p.y) * (t.x - p.x));
    if (Math.abs(k) < 1e-12) return null;
    const [bb, cc] = [(s.x - p.x) ** 2 + (s.y - p.y) ** 2, (t.x - p.x) ** 2 + (t.y - p.y) ** 2];
    const x = ((t.y - p.y) * bb - (s.y - p.y) * cc) / k;
    const y = ((s.x - p.x) * cc - (t.x - p.x) * bb) / k;
    return { v: k > 0 ? [a, b, d] : [a, d, b], x: p.x + x, y: p.y + y, r2: x * x + y * y };
  };
  let list: T[] = [tri(n, n + 1, n + 2)!];
  for (let i = 0; i < n; i++) {
    const v = q[i]!;
    const rim = new Map<string, [number, number]>();
    const keep: T[] = [];
    for (const t of list) {
      if ((v.x - t.x) ** 2 + (v.y - t.y) ** 2 > t.r2 * (1 + 1e-10)) {
        keep.push(t);
        continue;
      }
      for (const [a, b] of [
        [t.v[0], t.v[1]],
        [t.v[1], t.v[2]],
        [t.v[2], t.v[0]],
      ] as const) {
        const back = `${b},${a}`;
        if (rim.has(back)) rim.delete(back);
        else rim.set(`${a},${b}`, [a, b]);
      }
    }
    for (const [a, b] of rim.values()) {
      const t = tri(a, b, i);
      if (t) keep.push(t);
    }
    list = keep;
  }
  return list.flatMap((t) => (t.v.every((k) => k < n) ? [t.v] : []));
}
/** Výška v rovině trojúhelníku. */
function planeOf([a, b, c]: TerrainTriangle) {
  const k = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const gx = ((b.zMm - a.zMm) * (c.y - a.y) - (c.zMm - a.zMm) * (b.y - a.y)) / k;
  const gy = ((c.zMm - a.zMm) * (b.x - a.x) - (b.zMm - a.zMm) * (c.x - a.x)) / k;
  return {
    z: (q: Point) => a.zMm + gx * (q.x - a.x) + gy * (q.y - a.y),
    /** Poměr skutečné a půdorysné plochy. */
    stretch: Math.hypot(1, gx, gy),
  };
}
export function terrainAt(mesh: readonly TerrainTriangle[], q: Point): number | null {
  for (const t of mesh) {
    const inside = edges(t).every((f) => f(q) >= -1e-3);
    if (inside) return planeOf(t).z(q);
  }
  return null;
}

// ---- pozemek

const round = (n: number, k = 1000) => Math.round(n * k) / k || 0;
/** Půdorys domu v nejnižším podlaží jako konvexní díly. */
export function houseFootprint(p: Project): Point[][] {
  const floorId = [...p.floorOrder].sort(
    (a, b) => p.floors[a]!.elevationMm - p.floors[b]!.elevationMm,
  )[0];
  if (!floorId) return [];
  const at = (q: Point) => applyPlacement(q, p.floors[floorId]!.placement);
  const walls = [...wallOutlines(floorWalls(p, floorId)).values()].map((o) => o.map(at));
  const rooms = roomFloors(p, floorId).outlines.flatMap((o) => pieces(o.map(at)));
  return [...walls.flatMap((w) => pieces(w)), ...rooms];
}
const HARD = new Set(['drive', 'path', 'terrace', 'pool']);
export interface PlotAreaRow {
  id: string;
  /** Plocha v průmětu po odečtení domu, výřezů a zpevněných ploch. */
  projectedM2: number;
  minusM2: number;
  /** Skutečná šikmá plocha; null, když terén plochu celou nepokrývá. */
  slopedM2: number | null;
  /** Kolik z plochy leží na zadaném terénu. */
  coveredPct: number;
  layers: { name: string; thicknessMm: number; m3: number }[];
}
export interface PlotSegment {
  lengthMm: number;
  riseMm: number;
  /** Sklon ve směru trasy; null u nulové vodorovné délky. */
  pct: number | null;
  slopedMm: number;
}
/** Vodorovná délka a sklon úseků. Opačný směr má opačné znaménko. */
export const profileSegments = (points: readonly Spot[]): PlotSegment[] =>
  points.slice(1).map((b, i) => {
    const a = points[i]!;
    const lengthMm = distance(a, b);
    const riseMm = b.zMm - a.zMm;
    return {
      lengthMm: round(lengthMm),
      riseMm: round(riseMm),
      pct: lengthMm < 0.5 ? null : round((riseMm / lengthMm) * 100),
      slopedMm: round(Math.hypot(lengthMm, riseMm)),
    };
  });

export interface PlotReport {
  existing: TerrainTriangle[];
  designed: TerrainTriangle[];
  /** Výsledný terén bez domu a výřezů, rozdělený na trojúhelníky. */
  surface: TerrainTriangle[];
  boundaryM2: number;
  areas: PlotAreaRow[];
  /** Objem mezi stávajícím a navrženým terénem mimo dům; null bez obou terénů. */
  earth: { cutM3: number; fillM3: number; areaM2: number } | null;
  profiles: {
    id: string;
    segments: PlotSegment[];
    /** O kolik je práh výš než konec trasy; null bez navázaného otvoru. */
    thresholdMm: number | null;
    /** Body, kde trasa nesedí s terénem, a rozdíl výšek. */
    steps: { index: number; mm: number }[];
  }[];
  objects: { id: string; baseMm: number | null }[];
  issues: TerrainIssue[];
}
const INPUTS = ['plot', 'floors', 'floorOrder', 'walls', 'wallNodes', 'rooms', 'openings'] as const;
let last: { project: Project; report: PlotReport | null } | undefined;
export function plotReport(p: Project): PlotReport | null {
  if (last && INPUTS.every((k) => last!.project[k] === p[k])) return last.report;
  const report = p.plot ? build(p, p.plot) : null;
  last = { project: p, report };
  return report;
}
function build(p: Project, plot: Plot): PlotReport {
  const issues: TerrainIssue[] = [];
  const mesh = (state: TerrainState, extra: readonly Spot[] = []) => {
    const spots = [...plot.points.filter((x) => x.state === state), ...extra];
    const lines = plot.breaks.filter((x) => x.state === state).map((x) => x.points);
    const count = spots.length + lines.flat().length;
    if (!count) return [];
    const r = terrainMesh(spots, lines);
    const note = (code: TerrainIssue['code'], n: number) => n && issues.push({ code, state, n });
    if (!r.triangles.length) note('fewPoints', count);
    note('duplicate', r.duplicates);
    note('breaksCross', r.crossings);
    return r.triangles;
  };
  const existing = mesh('existing');
  const own = [
    ...plot.points.filter((x) => x.state === 'designed'),
    ...plot.breaks.filter((x) => x.state === 'designed').flatMap((x) => x.points),
  ];
  const hull = convexHull(own);
  // stávající body drží terén tam, kam návrh nesahá
  const around = [
    ...plot.points.filter((x) => x.state === 'existing'),
    ...plot.breaks.filter((x) => x.state === 'existing').flatMap((x) => x.points),
  ].filter((q) => hull.length < 3 || !pointInPolygon(q, hull));
  const designed = own.length ? mesh('designed', around) : [];
  const finished = designed.length ? designed : existing;
  const house = houseFootprint(p);
  const cuts = [...house, ...plot.areas.filter((a) => a.cut).flatMap((a) => pieces(a.polygon))];
  const plotPieces = plot.boundary.length > 2 ? pieces(plot.boundary) : null;
  const flatten = (r: readonly Point[], t: TerrainTriangle): TerrainTriangle[] => {
    const { z } = planeOf(t);
    const s = r.map((q) => ({ ...q, zMm: z(q) }));
    return s.slice(2).map((q, i) => [s[0]!, s[i + 1]!, q] as const);
  };
  const inside = (t: readonly Point[]) =>
    plotPieces ? plotPieces.map((c) => intersectConvex(t, c)).filter((x) => x.length) : [t];
  const surface = finished.flatMap((t) => without(inside(t), cuts).flatMap((r) => flatten(r, t)));

  const areas = plot.areas.map((a): PlotAreaRow => {
    const all = pieces(a.polygon);
    const minus = [
      ...house,
      ...plot.areas
        .filter(
          (b) => b !== a && (b.cut || (HARD.has(b.kind) && !HARD.has(a.kind))) && !(a.cut && b.cut),
        )
        .flatMap((b) => pieces(b.polygon)),
    ];
    const rest = without(all, minus);
    const projected = sumArea(rest);
    let covered = 0;
    let sloped = 0;
    for (const t of finished) {
      const { stretch } = planeOf(t);
      for (const r of rest) {
        const m = area(intersectConvex(r, t));
        covered += m;
        sloped += m * stretch;
      }
    }
    const full = projected > 0 && covered > projected * 0.999;
    const projectedM2 = round(projected / 1e6);
    const slopedM2 = full ? round(sloped / 1e6) : null;
    return {
      ...{ id: a.id, projectedM2, slopedM2 },
      minusM2: round(areaM2(a.polygon) - projected / 1e6),
      coveredPct: projected ? round(Math.min(100, (covered / projected) * 100), 10) : 0,
      layers: a.layers.map((l) => ({
        ...l,
        // tloušťka je svislá, objem proto jde z průmětu
        m3: round(((projected / 1e6) * l.thicknessMm) / 1000),
      })),
    };
  });

  let earth: PlotReport['earth'] = null;
  if (existing.length && designed.length) {
    earth = { cutM3: 0, fillM3: 0, areaM2: 0 };
    for (const t of designed) {
      const a = planeOf(t);
      for (const r of without(inside(t), house))
        for (const e of existing) {
          const both = intersectConvex(r, e);
          if (!both.length) continue;
          const b = planeOf(e);
          const d = (q: Point) => a.z(q) - b.z(q);
          earth.areaM2 += area(both) / 1e6;
          for (const [sign, key] of [
            [1, 'fillM3'],
            [-1, 'cutM3'],
          ] as const) {
            const side = clipBy(both, (q) => sign * d(q));
            if (side.length > 2)
              for (let i = 2; i < side.length; i++) {
                const tri = [side[0]!, side[i - 1]!, side[i]!];
                earth[key] +=
                  (area(tri) * tri.reduce((s, q) => s + Math.max(0, sign * d(q)), 0)) / 3e9;
              }
          }
        }
    }
    earth = {
      cutM3: round(earth.cutM3),
      fillM3: round(earth.fillM3),
      areaM2: round(earth.areaM2),
    };
  }

  const view = openingViews(p);
  const profiles = plot.profiles.map((r: PlotProfile) => {
    const o = r.toOpeningId ? view(r.toOpeningId as Id) : null;
    return {
      id: r.id,
      segments: profileSegments(r.points),
      thresholdMm: o ? round(o.z0 - r.points.at(-1)!.zMm) : null,
      steps: r.points.flatMap((q, index) => {
        const z = terrainAt(finished, q);
        const mm = z === null ? 0 : round(q.zMm - z);
        return Math.abs(mm) > 1 ? [{ index, mm }] : [];
      }),
    };
  });
  const objects = plot.objects.map((x) => {
    const c = {
      x: x.points.reduce((s, q) => s + q.x, 0) / x.points.length,
      y: x.points.reduce((s, q) => s + q.y, 0) / x.points.length,
    };
    const z = x.baseMm ?? terrainAt(finished, c);
    return { id: x.id, baseMm: z === null ? null : round(z) };
  });
  return {
    ...{ existing, designed, surface, areas, earth, profiles, objects, issues },
    boundaryM2: plot.boundary.length > 2 ? round(areaM2(plot.boundary)) : 0,
  };
}
export const isHardArea = (a: Pick<PlotArea, 'kind'>) => HARD.has(a.kind);
/** Trojúhelníky plochy položené na terén; bez terénu null. */
export function drapedArea(p: Project, a: PlotArea): TerrainTriangle[] | null {
  const r = plotReport(p);
  const finished = r && (r.designed.length ? r.designed : r.existing);
  if (!finished?.length) return null;
  const rest = without(pieces(a.polygon), houseFootprint(p));
  return finished.flatMap((t) => {
    const { z } = planeOf(t);
    return rest.flatMap((c) => {
      const s = intersectConvex(c, t).map((q) => ({ ...q, zMm: z(q) }));
      return s.slice(2).map((q, i): TerrainTriangle => [s[0]!, s[i + 1]!, q]);
    });
  });
}
