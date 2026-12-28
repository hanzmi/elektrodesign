import {
  type Id,
  type Passage,
  type PathPoint,
  type Project,
  type RouteDiscipline,
  effectiveRouteNodes,
  isPipe,
} from '@ed/core';
import { type Solid, type Vec2, buildingModel } from '@ed/geometry';
import { wallCrossings } from './penetrations';
import type { RoutedCable } from './route';

/**
 * Prostupy a kolize rozvodů všech profesí se stavbou. Poloha je u stěny ve středu tloušťky, u
 * stropu v půdorysu. Průměr kabelu neznáme, bere se jeho osa; u potrubí poloměr trasy.
 */
export type SpaceKind = 'wall' | 'slab' | 'lintel' | 'ring' | 'crossing';
/** approved = schválený prostup, planned = navržený bez schválení, open = není navržený. */
export type SpaceState = 'approved' | 'planned' | 'open';
export interface SpaceItem {
  key: string;
  kind: SpaceKind;
  state: SpaceState;
  floorId: Id;
  x: number;
  y: number;
  /** Výška nad čistou podlahou; null = prostup stropem nad podlažím. */
  zMm: number | null;
  wallId: Id | null;
  /** Nejmenší světlý rozměr pro vedení (šířka × výška), mm; bez izolace a dilatace. */
  needMm: { width: number; height: number };
  /** Trasy potrubí, kterých se místo týká. */
  routeIds: Id[];
  cables: { deviceId: Id; toDeviceId: Id; kind: RoutedCable['kind'] }[];
  passageId: Id | null;
}
export interface SpaceReport {
  items: SpaceItem[];
  /** Prostupy, kterými nic nevede. */
  unused: Id[];
  /** Potrubí bez průměru; počítá se jen jeho osa. */
  noDiameter: Id[];
}

interface Line {
  points: PathPoint[];
  r: number;
  routeId: Id | null;
  discipline: RouteDiscipline;
  cable: RoutedCable | null;
}
type V3 = [number, number, number];

/** Potrubí jako lomené čáry: hrany navazující v uzlu stupně dva tvoří jednu čáru. */
export function pipeLines(p: Project): Line[] {
  const nodes = effectiveRouteNodes(p);
  const lines: Line[] = [];
  for (const route of Object.values(p.routes)) {
    if (!isPipe(route.discipline)) continue;
    const edges = Object.values(p.routeEdges).filter(
      (e) => e.routeId === route.id && nodes[e.a] && nodes[e.b],
    );
    const at = new Map<Id, typeof edges>();
    for (const e of edges) for (const n of [e.a, e.b]) at.set(n, [...(at.get(n) ?? []), e]);
    const used = new Set<Id>();
    const walk = (start: Id) => {
      for (const first of at.get(start) ?? []) {
        if (used.has(first.id)) continue;
        const path = [start];
        let edge: (typeof edges)[number] | undefined = first;
        while (edge) {
          used.add(edge.id);
          const next: Id = edge.a === path.at(-1) ? edge.b : edge.a;
          path.push(next);
          const rest: typeof edges = at.get(next) ?? [];
          edge = rest.length === 2 ? rest.find((e) => !used.has(e.id)) : undefined;
        }
        lines.push({
          points: path.map((id) => nodes[id]!),
          r: (route.diameterMm ?? 0) / 2,
          routeId: route.id,
          discipline: route.discipline,
          cable: null,
        });
      }
    };
    // nejdřív z konců a odboček, potom zbylé smyčky
    for (const [n, list] of at) if (list.length !== 2) walk(n);
    for (const n of at.keys()) walk(n);
  }
  return lines;
}

const clipAxis = (x: number, y: number, lo: number, hi: number, range: [number, number]) => {
  if (Math.abs(y - x) < 1e-9) return x > lo && x < hi;
  const s = (lo - x) / (y - x);
  const t = (hi - x) / (y - x);
  range[0] = Math.max(range[0], Math.min(s, t));
  range[1] = Math.min(range[1], Math.max(s, t));
  return range[0] < range[1];
};
/** Střed úseku a→b uvnitř kvádru zvětšeného o poloměr vedení; jen dotyk se nepočítá. */
function insideBox(solid: Solid, a: V3, b: V3, r: number): V3 | null {
  const [o, u, , v] = solid.polygon as [Vec2, Vec2, Vec2, Vec2];
  const len = Math.hypot(u.x - o.x, u.y - o.y);
  const ax = { x: (u.x - o.x) / len, y: (u.y - o.y) / len };
  const side = (q: { x: number; y: number }) => (q.y - o.y) * ax.x - (q.x - o.x) * ax.y;
  const depth = side(v);
  const [d0, d1] = depth < 0 ? [depth, 0] : [0, depth];
  const local = (q: V3): V3 => {
    const w = { x: q[0], y: q[1] };
    return [(w.x - o.x) * ax.x + (w.y - o.y) * ax.y, side(w), q[2]];
  };
  const [p, q] = [local(a), local(b)];
  const range: [number, number] = [0, 1];
  // vedení přímo na líci leží v drážce, proto malá tolerance do stran
  if (
    !clipAxis(p[0], q[0], -r, len + r, range) ||
    !clipAxis(p[1], q[1], d0 - r - 0.01, d1 + r + 0.01, range) ||
    !clipAxis(p[2], q[2], solid.z0 - r, solid.z1 + r, range)
  )
    return null;
  const size = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
  if ((range[1] - range[0]) * size < 1) return null;
  const t = (range[0] + range[1]) / 2;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Nejbližší body dvou úseček. */
export function closest(a: V3, b: V3, c: V3, d: V3): { gap: number; at: V3 } {
  const sub = (x: V3, y: V3): V3 => [x[0] - y[0], x[1] - y[1], x[2] - y[2]];
  const dot = (x: V3, y: V3) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  const [u, v, w] = [sub(b, a), sub(d, c), sub(a, c)];
  const [uu, vv, uv, uw, vw] = [dot(u, u), dot(v, v), dot(u, v), dot(u, w), dot(v, w)];
  const det = uu * vv - uv * uv;
  let s = det > 1e-9 * uu * vv ? clamp((uv * vw - vv * uw) / det) : 0;
  let t = vv ? clamp((uv * s + vw) / vv) : 0;
  s = uu ? clamp((uv * t - uw) / uu) : 0;
  t = vv ? clamp((uv * s + vw) / vv) : 0;
  const p: V3 = [a[0] + u[0] * s, a[1] + u[1] * s, a[2] + u[2] * s];
  const q: V3 = [c[0] + v[0] * t, c[1] + v[1] * t, c[2] + v[2] * t];
  return {
    gap: Math.hypot(...sub(p, q)),
    at: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2],
  };
}

export function spaceCheck(p: Project, cables: readonly RoutedCable[]): SpaceReport {
  const pipes = pipeLines(p);
  const lines: Line[] = [
    ...pipes,
    ...cables.flatMap((c): Line[] =>
      c.status === 'noRoute'
        ? []
        : [{ points: c.points, r: 0, routeId: null, discipline: 'electrical', cable: c }],
    ),
  ];
  const items = new Map<string, SpaceItem>();
  const usedPassages = new Set<Id>();
  const passages = Object.values(p.passages);
  const elevation = (id: Id) => p.floors[id]?.elevationMm ?? 0;

  const add = (
    item: Omit<SpaceItem, 'key' | 'state' | 'routeIds' | 'cables' | 'passageId'>,
    who: Line[],
    covers: (passage: Passage) => boolean,
    pair = '',
  ) => {
    const at = [item.x, item.y, item.zMm ?? 0].map((v) => Math.round(v / 10)).join(',');
    const key = [item.kind, item.floorId, item.wallId ?? '', at, pair].join('/');
    const fit = passages.filter((x) => x.floorId === item.floorId && covers(x));
    const passage = fit.find((x) => x.approval) ?? fit[0];
    if (passage) usedPassages.add(passage.id);
    const state: SpaceState = passage ? (passage.approval ? 'approved' : 'planned') : 'open';
    const old = items.get(key);
    const entry: SpaceItem = old ?? {
      ...item,
      key,
      state,
      routeIds: [],
      cables: [],
      passageId: passage?.id ?? null,
    };
    if (old) {
      // místo je schválené, jen když prostup stačí každému vedení
      const rank = { open: 0, planned: 1, approved: 2 };
      if (rank[state] < rank[old.state]) {
        old.state = state;
        old.passageId = passage?.id ?? null;
      }
      old.needMm = {
        width: Math.max(old.needMm.width, item.needMm.width),
        height: Math.max(old.needMm.height, item.needMm.height),
      };
    } else items.set(key, entry);
    for (const line of who) {
      if (line.routeId && !entry.routeIds.includes(line.routeId)) entry.routeIds.push(line.routeId);
      const c = line.cable;
      if (
        c &&
        !entry.cables.some(
          (x) => x.deviceId === c.deviceId && x.kind === c.kind && x.toDeviceId === c.toDeviceId,
        )
      )
        entry.cables.push({ deviceId: c.deviceId, toDeviceId: c.toDeviceId, kind: c.kind });
    }
  };

  // prostupy stěnou
  const wallOf = (id: Id) => {
    const w = p.walls[id]!;
    const a = p.wallNodes[w.startNode]!;
    const b = p.wallNodes[w.endNode]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    return {
      half: w.thicknessMm / 2,
      local: (q: { x: number; y: number }) => ({
        s: (q.x - a.x) * u.x + (q.y - a.y) * u.y,
        d: (q.y - a.y) * u.x - (q.x - a.x) * u.y,
      }),
      at: (s: number) => ({ x: a.x + u.x * s, y: a.y + u.y * s }),
    };
  };
  /** Vejde se kruh vedení se středem posunutým o [ds, dz] do otvoru? */
  const fits = (x: Passage, ds: number, dz: number, r: number) =>
    x.shape === 'round'
      ? Math.hypot(ds, dz) + r <= x.widthMm / 2 + 0.01
      : Math.abs(ds) + r <= x.widthMm / 2 + 0.01 && Math.abs(dz) + r <= x.heightMm / 2 + 0.01;
  /** Prostup stěnou obsahuje všechny body vedení. */
  const inWall = (wallId: Id, points: { s: number; z: number }[], r: number) => {
    const w = wallOf(wallId);
    return (x: Passage) => {
      if (x.zMm === null) return false;
      const c = w.local(x);
      return (
        Math.abs(c.d) <= w.half + 0.01 && points.every((q) => fits(x, q.s - c.s, q.z - x.zMm!, r))
      );
    };
  };
  const crossed = wallCrossings(
    p,
    lines.map((l) => ({ status: 'free', points: l.points })),
  );
  lines.forEach((line, i) => {
    for (const hit of crossed[i]!) {
      const s = (hit.from.s + hit.to.s) / 2;
      add(
        {
          kind: 'wall',
          floorId: hit.floorId,
          ...wallOf(hit.wallId).at(s),
          zMm: (hit.from.z + hit.to.z) / 2,
          wallId: hit.wallId,
          needMm: {
            width: Math.abs(hit.from.s - hit.to.s) + 2 * line.r,
            height: Math.abs(hit.from.z - hit.to.z) + 2 * line.r,
          },
        },
        [line],
        inWall(hit.wallId, [hit.from, hit.to], line.r),
      );
    }
  });

  // prostupy stropem: svislý úsek mezi podlažími projde každý strop mezi nimi
  const order = [...p.floorOrder].sort((a, b) => elevation(a) - elevation(b));
  for (const line of lines)
    line.points.slice(1).forEach((b, i) => {
      const a = line.points[i]!;
      if (a.floorId === b.floorId) return;
      const [lo, hi] = [order.indexOf(a.floorId), order.indexOf(b.floorId)].sort((x, y) => x - y);
      for (const floorId of order.slice(lo, hi))
        add(
          {
            kind: 'slab',
            floorId,
            x: (a.x + b.x) / 2,
            y: (a.y + b.y) / 2,
            zMm: null,
            wallId: null,
            needMm: {
              width: Math.abs(a.x - b.x) + 2 * line.r,
              height: Math.abs(a.y - b.y) + 2 * line.r,
            },
          },
          [line],
          (x) => x.zMm === null && [a, b].every((q) => fits(x, q.x - x.x, q.y - x.y, line.r)),
        );
    });

  // překlady a věnce
  const abs = (q: PathPoint): V3 => [q.x, q.y, elevation(q.floorId) + q.zMm];
  const concrete = buildingModel(p).solids.filter((s) => s.kind === 'lintel' || s.kind === 'ring');
  const byFloor = new Map(p.floorOrder.map((f) => [f, concrete.filter((s) => s.floorId === f)]));
  for (const line of lines)
    line.points.slice(1).forEach((b, i) => {
      const a = line.points[i]!;
      if (a.floorId !== b.floorId) return;
      for (const solid of byFloor.get(a.floorId) ?? []) {
        const at = insideBox(solid, abs(a), abs(b), line.r);
        if (!at) continue;
        const wallId = solid.kind === 'ring' ? solid.sourceId : p.openings[solid.sourceId]!.wallId;
        const w = wallOf(wallId);
        const z = (q: PathPoint) =>
          Math.max(solid.z0, Math.min(solid.z1, abs(q)[2])) - elevation(a.floorId);
        const s = w.local({ x: at[0], y: at[1] }).s;
        // svislé vedení potřebuje otvor na celou výšku betonu, vodorovné jen na svůj průměr
        const points = [z(a), z(b)].map((v) => ({ s, z: v }));
        add(
          {
            kind: solid.kind as 'lintel' | 'ring',
            floorId: a.floorId,
            ...w.at(s),
            zMm: at[2] - elevation(a.floorId),
            wallId,
            needMm: { width: 2 * line.r, height: Math.abs(z(a) - z(b)) + 2 * line.r },
          },
          [line],
          inWall(wallId, points, line.r),
        );
      }
    });

  // křížení potrubí s potrubím jiné trasy a s kabely
  const segments = lines.flatMap((line) =>
    line.points.slice(1).map((b, i) => {
      const [u, v] = [abs(line.points[i]!), abs(b)];
      return {
        line,
        a: u,
        b: v,
        min: u.map((x, k) => Math.min(x, v[k]!) - line.r) as V3,
        max: u.map((x, k) => Math.max(x, v[k]!) + line.r) as V3,
      };
    }),
  );
  const pipeSegments = segments.filter((s) => s.line.routeId);
  pipeSegments.forEach((one, i) => {
    for (const two of [...pipeSegments.slice(i + 1), ...segments.filter((s) => s.line.cable)]) {
      if (two.line.routeId === one.line.routeId) continue;
      if ([0, 1, 2].some((k) => one.min[k]! > two.max[k]! || two.min[k]! > one.max[k]!)) continue;
      const { gap, at } = closest(one.a, one.b, two.a, two.b);
      const need = one.line.r + two.line.r;
      if (gap >= Math.max(need, 1) - 0.01) continue;
      // odbočka téže profese má společný uzel, nejde o křížení
      const joined =
        one.line.discipline === two.line.discipline &&
        [one.a, one.b].some((q) =>
          [two.a, two.b].some((w) => Math.hypot(q[0] - w[0], q[1] - w[1], q[2] - w[2]) < 1),
        );
      if (joined) continue;
      const floorId = order.filter((f) => elevation(f) <= at[2] + 1).at(-1) ?? order[0]!;
      add(
        {
          kind: 'crossing',
          floorId,
          x: at[0],
          y: at[1],
          zMm: at[2] - elevation(floorId),
          wallId: null,
          needMm: { width: 2 * need, height: 2 * need },
        },
        [one.line, two.line],
        () => false,
        [one.line.routeId, two.line.routeId ?? 'cable'].sort().join('+'),
      );
    }
  });

  const rank = { crossing: 0, lintel: 1, ring: 2, wall: 3, slab: 4 };
  const state = { open: 0, planned: 1, approved: 2 };
  return {
    items: [...items.values()].sort(
      (a, b) =>
        state[a.state] - state[b.state] || rank[a.kind] - rank[b.kind] || (a.key < b.key ? -1 : 1),
    ),
    unused: passages.filter((x) => !usedPassages.has(x.id)).map((x) => x.id),
    noDiameter: [...new Set(pipes.filter((x) => !x.r).map((x) => x.routeId!))],
  };
}

/** Kolize = zásah do betonu bez schválení nebo křížení. Prostup zdí je běžný úkol, ne kolize. */
export const isCollision = (x: SpaceItem) =>
  x.kind === 'crossing' || ((x.kind === 'lintel' || x.kind === 'ring') && x.state !== 'approved');
