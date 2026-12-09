import type { CatalogItem } from '@ed/catalog';
import type { CableKind, Id, PathPoint, Project, RouteLaying } from '@ed/core';
import {
  type Vec2,
  type WallAxis,
  floorWalls,
  projectOnSegment,
  resolveDevice,
  segmentIntersection,
} from '@ed/geometry';
import type { RulesProfile } from '@ed/rules';
import { type CableSpec, cableSpecs } from './specs';
import { type RoutingWeights, routingWeights } from './weights';
import { type WallZoneBands, inVerticalZone, wallZoneBands } from './zones';

/**
 * Automatické vedení kabelů po trasách (SPEC Modul 4, M4 §3). Čisté funkce nad modelem: cesty
 * nezamčených kabelů se neukládají, počítají se živě a memoizují podle identity částí modelu
 * (immer sdílí nezměněné objekty), takže posun prvku přepočítá jen jeho kabely.
 */

export interface RoutingOptions {
  itemOf: (code: string) => CatalogItem | null;
  profile: RulesProfile;
}

export type CableStatus = 'route' | 'free' | 'frozen' | 'noRoute';

export type CableFinding =
  | 'noRoute'
  | 'free'
  | 'reservesMissing'
  | 'frozenEdgeMissing'
  | 'heightUnknown'
  | 'outsideZone'
  | 'typeUnknown';

export interface RoutedCable {
  deviceId: Id;
  kind: CableKind;
  toDeviceId: Id;
  toPanel: boolean;
  lineId: Id | null;
  cableType: string | null;
  status: CableStatus;
  /** Lomená čára kabelu od prvku k cíli (body nesou podlaží a výšku nad podlahou). */
  points: PathPoint[];
  /** Hrany tras, kterými kabel vede (i částečně). */
  edgeIds: Id[];
  /** Délka po trasách (u volného kabelu přímá vzdálenost), mm. */
  pathMm: number;
  /** Svislé a vodorovné úseky od prvků k trase, mm. */
  stubMm: number;
  /** Rezervy v krabicích a rozvaděči, mm (nezadané = 0 + nález). */
  reserveMm: number;
  /** Celková délka; null = kabel nemá trasu. */
  lengthMm: number | null;
  findings: CableFinding[];
}

// ---------------------------------------------------------------- graf tras

interface GNode {
  id: Id;
  floorId: Id;
  x: number;
  y: number;
  z: number;
  absZ: number;
}

interface GEdge {
  id: Id;
  a: Id;
  b: Id;
  /** null = stoupačka. */
  floorId: Id | null;
  laying: RouteLaying;
  wallId: Id | null;
  len: number;
  cost: number;
}

interface Graph {
  nodes: Map<Id, GNode>;
  edges: Map<Id, GEdge>;
  adj: Map<Id, GEdge[]>;
  byFloor: Map<Id, GEdge[]>;
  walls: Map<Id, WallAxis[]>;
  zones: Map<Id, WallZoneBands | null>;
  weights: RoutingWeights;
  paths: Map<string, PathResult | null>;
}

interface GraphEntry {
  deps: unknown[];
  graph: Graph;
}

const graphCache = new WeakMap<object, GraphEntry>();

const depsOf = (p: Project, profile: RulesProfile) => [
  p.routeNodes,
  p.walls,
  p.wallNodes,
  p.openings,
  p.floors,
  p.cables,
  p.routingWeights,
  p.rulesOverrides,
  profile,
];

function crossings(walls: readonly WallAxis[], a: Vec2, b: Vec2, own: Id | null): number {
  let n = 0;
  for (const w of walls) {
    if (w.id === own) continue;
    if (segmentIntersection(a, b, w.a, w.b)) n += 1;
  }
  return n;
}

function graphOf(p: Project, profile: RulesProfile): Graph {
  const deps = depsOf(p, profile);
  const hit = graphCache.get(p.routeEdges);
  if (hit && hit.deps.every((d, i) => d === deps[i])) return hit.graph;
  const weights = routingWeights(p);
  const nodes = new Map<Id, GNode>();
  for (const n of Object.values(p.routeNodes)) {
    const floor = p.floors[n.floorId];
    if (!floor) continue;
    nodes.set(n.id, {
      id: n.id,
      floorId: n.floorId,
      x: n.x,
      y: n.y,
      z: n.zMm,
      absZ: floor.elevationMm + n.zMm,
    });
  }
  const walls = new Map<Id, WallAxis[]>();
  for (const f of p.floorOrder) walls.set(f, floorWalls(p, f));
  // obsazenost: kabely se zmrazenou cestou (zamčené); ostatní se počítají nezávisle (M4 §3)
  const occupancy = new Map<Id, number>();
  for (const c of Object.values(p.cables))
    for (const e of new Set(c.frozen?.edgeIds ?? [])) occupancy.set(e, (occupancy.get(e) ?? 0) + 1);
  const edges = new Map<Id, GEdge>();
  const adj = new Map<Id, GEdge[]>();
  const byFloor = new Map<Id, GEdge[]>();
  const ordered = Object.values(p.routeEdges).sort((x, y) => x.id.localeCompare(y.id));
  for (const e of ordered) {
    const a = nodes.get(e.a);
    const b = nodes.get(e.b);
    if (!a || !b) continue;
    const riser = e.laying === 'riser';
    const horizontal = Math.hypot(a.x - b.x, a.y - b.y);
    const len = horizontal + Math.abs(a.absZ - b.absZ);
    const cross = riser ? 0 : crossings(walls.get(a.floorId) ?? [], a, b, e.wallId);
    const cost =
      len * weights.laying[e.laying] * (1 + (occupancy.get(e.id) ?? 0) * weights.occupancyPct) +
      cross * weights.wallCrossingMm;
    const g: GEdge = {
      id: e.id,
      a: e.a,
      b: e.b,
      floorId: riser ? null : a.floorId,
      laying: e.laying,
      wallId: e.wallId,
      len,
      cost,
    };
    edges.set(e.id, g);
    for (const n of [e.a, e.b]) {
      const list = adj.get(n) ?? [];
      list.push(g);
      adj.set(n, list);
    }
    if (g.floorId) {
      const list = byFloor.get(g.floorId) ?? [];
      list.push(g);
      byFloor.set(g.floorId, list);
    }
  }
  const zones = new Map<Id, WallZoneBands | null>();
  for (const w of Object.keys(p.walls) as Id[])
    zones.set(w, wallZoneBands(p, w, profile, p.rulesOverrides));
  const graph: Graph = { nodes, edges, adj, byFloor, walls, zones, weights, paths: new Map() };
  graphCache.set(p.routeEdges, { deps, graph });
  return graph;
}

// ---------------------------------------------------------------- konce kabelu

interface End {
  floorId: Id;
  x: number;
  y: number;
  z: number;
  absZ: number;
  zoneOk: boolean;
  heightUnknown: boolean;
}

function endOf(p: Project, g: Graph, deviceId: Id, opts: RoutingOptions): End | null {
  const d = p.devices[deviceId];
  const floor = d ? p.floors[d.floorId] : undefined;
  if (!d || !floor) return null;
  const res = resolveDevice(p, d);
  if (!res) return null;
  let z: number | null;
  if (d.mounting === 'ceiling') z = floor.clearHeightMm;
  else if (d.mounting === 'floor') z = res.heightMm ?? 0;
  else {
    const cat = opts.itemOf(d.catalogCode)?.category;
    z = res.heightMm ?? (cat ? (p.placementDefaults.heightsMm[cat] ?? null) : null);
  }
  let zoneOk = true;
  const wallId = res.pose.wallId;
  if (wallId && d.mounting === 'wall') {
    const bands = g.zones.get(wallId) ?? null;
    const w = p.walls[wallId];
    const a = w ? p.wallNodes[w.startNode] : undefined;
    const b = w ? p.wallNodes[w.endNode] : undefined;
    if (bands && a && b) {
      const s = projectOnSegment(res.pose, a, b).t * Math.hypot(b.x - a.x, b.y - a.y);
      zoneOk = inVerticalZone(bands, s);
    }
  }
  return {
    floorId: d.floorId,
    x: res.pose.x,
    y: res.pose.y,
    z: z ?? 0,
    absZ: floor.elevationMm + (z ?? 0),
    zoneOk,
    heightUnknown: z === null,
  };
}

// ---------------------------------------------------------------- hledání cesty

/** Napojení konce na hranu: bod Q na hraně v parametru t, úsek konec → Q. */
interface Attach {
  edge: GEdge;
  t: number;
  q: PathPoint;
  stubLen: number;
  stubCost: number;
}

const ATTACH_CANDIDATES = 3;

function attaches(g: Graph, end: End): Attach[] {
  const list = g.byFloor.get(end.floorId) ?? [];
  const pre: Attach[] = [];
  for (const e of list) {
    const a = g.nodes.get(e.a)!;
    const b = g.nodes.get(e.b)!;
    const pr = projectOnSegment(end, a, b);
    const zq = a.z + pr.t * (b.z - a.z);
    const vert = Math.abs(end.z - zq);
    const stubLen = vert + pr.distance;
    const stubCost =
      vert * (end.zoneOk ? 1 : g.weights.outsideZoneFactor) +
      pr.distance * g.weights.stubHorizontalFactor;
    pre.push({
      edge: e,
      t: pr.t,
      q: { floorId: end.floorId, x: pr.point.x, y: pr.point.y, zMm: zq },
      stubLen,
      stubCost,
    });
  }
  const byCost = (x: Attach, y: Attach) =>
    x.stubCost - y.stubCost || x.edge.id.localeCompare(y.edge.id);
  pre.sort(byCost);
  const walls = g.walls.get(end.floorId) ?? [];
  const best = pre.slice(0, ATTACH_CANDIDATES * 2).map((c) => ({
    ...c,
    stubCost: c.stubCost + crossings(walls, end, c.q, null) * g.weights.wallCrossingMm,
  }));
  return best.sort(byCost).slice(0, ATTACH_CANDIDATES);
}

/** Začátek nebo konec úseku hledání: bod napojení na hraně, nebo uzel trasy (průchozí bod). */
type Terminus = { kind: 'attach'; list: Attach[] } | { kind: 'node'; id: Id };

interface Leg {
  cost: number;
  /** Body od začátku k cíli (bez koncového prvku). */
  points: PathPoint[];
  edgeIds: Id[];
  pathMm: number;
  stubMm: number;
}

interface PathResult {
  points: PathPoint[];
  edgeIds: Id[];
  pathMm: number;
  stubMm: number;
}

class Heap {
  private items: { node: Id; cost: number }[] = [];
  get size() {
    return this.items.length;
  }
  push(node: Id, cost: number) {
    const a = this.items;
    a.push({ node, cost });
    let i = a.length - 1;
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (a[j]!.cost < a[i]!.cost || (a[j]!.cost === a[i]!.cost && a[j]!.node <= a[i]!.node)) break;
      [a[i], a[j]] = [a[j]!, a[i]!];
      i = j;
    }
  }
  pop(): { node: Id; cost: number } {
    const a = this.items;
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        const less = (x: number, y: number) =>
          a[x]!.cost < a[y]!.cost || (a[x]!.cost === a[y]!.cost && a[x]!.node < a[y]!.node);
        if (l < a.length && less(l, m)) m = l;
        if (r < a.length && less(r, m)) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m]!, a[i]!];
        i = m;
      }
    }
    return top;
  }
}

const nodePoint = (n: GNode): PathPoint => ({ floorId: n.floorId, x: n.x, y: n.y, zMm: n.z });

/** Vstupy do grafu: uzel, cena a jak se k němu došlo ze začátku. */
interface Entry {
  node: Id;
  cost: number;
  pathMm: number;
  stubMm: number;
  head: PathPoint[];
  edgeIds: Id[];
}

function entries(g: Graph, t: Terminus, reverse: boolean): Entry[] {
  if (t.kind === 'node')
    return [{ node: t.id, cost: 0, pathMm: 0, stubMm: 0, head: [], edgeIds: [] }];
  const out: Entry[] = [];
  for (const c of t.list) {
    for (const [node, frac] of [
      [c.edge.a, c.t],
      [c.edge.b, 1 - c.t],
    ] as const) {
      const partial = frac * c.edge.len;
      out.push({
        node,
        cost: c.stubCost + frac * c.edge.cost,
        pathMm: partial,
        stubMm: c.stubLen,
        head: reverse ? [c.q] : [c.q],
        edgeIds: frac > 1e-9 ? [c.edge.id] : [],
      });
    }
  }
  return out;
}

function leg(g: Graph, from: Terminus, to: Terminus): Leg | null {
  const starts = entries(g, from, false);
  const ends = entries(g, to, true);
  const endBy = new Map<Id, Entry[]>();
  for (const e of ends) endBy.set(e.node, [...(endBy.get(e.node) ?? []), e]);
  let best: Leg | null = null;
  // oba konce na stejné hraně: přímo po ní
  if (from.kind === 'attach' && to.kind === 'attach') {
    for (const a of from.list)
      for (const b of to.list) {
        if (a.edge.id !== b.edge.id) continue;
        const frac = Math.abs(a.t - b.t);
        const cost = a.stubCost + b.stubCost + frac * a.edge.cost;
        if (!best || cost < best.cost - 1e-9)
          best = {
            cost,
            points: [a.q, b.q],
            edgeIds: frac > 1e-9 ? [a.edge.id] : [],
            pathMm: frac * a.edge.len,
            stubMm: a.stubLen + b.stubLen,
          };
      }
  }
  const dist = new Map<Id, number>();
  const prev = new Map<Id, { from: Id | null; edge: GEdge | null; start: Entry | null }>();
  const heap = new Heap();
  for (const s of starts) {
    if (!g.nodes.has(s.node)) continue;
    if (s.cost < (dist.get(s.node) ?? Infinity) - 1e-9) {
      dist.set(s.node, s.cost);
      prev.set(s.node, { from: null, edge: null, start: s });
      heap.push(s.node, s.cost);
    }
  }
  let bestEnd: { node: Id; end: Entry } | null = null;
  let bestCost = best?.cost ?? Infinity;
  while (heap.size) {
    const { node, cost } = heap.pop();
    if (cost > (dist.get(node) ?? Infinity) + 1e-9) continue;
    if (cost >= bestCost) break;
    for (const e of endBy.get(node) ?? []) {
      if (cost + e.cost < bestCost - 1e-9) {
        bestCost = cost + e.cost;
        bestEnd = { node, end: e };
      }
    }
    for (const e of g.adj.get(node) ?? []) {
      const other = e.a === node ? e.b : e.a;
      const nc = cost + e.cost;
      if (nc < (dist.get(other) ?? Infinity) - 1e-9) {
        dist.set(other, nc);
        prev.set(other, { from: node, edge: e, start: null });
        heap.push(other, nc);
      }
    }
  }
  if (!bestEnd) return best;
  // rekonstrukce
  const nodesRev: Id[] = [];
  const edgesRev: GEdge[] = [];
  let cur: Id | null = bestEnd.node;
  let start: Entry | null = null;
  while (cur) {
    nodesRev.push(cur);
    const pr: { from: Id | null; edge: GEdge | null; start: Entry | null } = prev.get(cur)!;
    if (pr.edge) edgesRev.push(pr.edge);
    if (pr.start) start = pr.start;
    cur = pr.from;
  }
  const nodes = nodesRev.reverse();
  const viaEdges = edgesRev.reverse();
  const end = bestEnd.end;
  const points = [...start!.head, ...nodes.map((n) => nodePoint(g.nodes.get(n)!)), ...end.head];
  return {
    cost: bestCost,
    points,
    edgeIds: [...start!.edgeIds, ...viaEdges.map((e) => e.id), ...end.edgeIds],
    pathMm: start!.pathMm + viaEdges.reduce((s, e) => s + e.len, 0) + end.pathMm,
    stubMm: start!.stubMm + end.stubMm,
  };
}

const endKey = (e: End) => [e.floorId, e.x.toFixed(2), e.y.toFixed(2), e.z, e.zoneOk].join(',');

function findPath(g: Graph, from: End, to: End, waypoints: Id[]): PathResult | null {
  const key = `${endKey(from)}|${endKey(to)}|${waypoints.join(',')}`;
  if (g.paths.has(key)) return g.paths.get(key)!;
  const stops: Terminus[] = [
    { kind: 'attach', list: attaches(g, from) },
    ...waypoints.filter((w) => g.nodes.has(w)).map((id): Terminus => ({ kind: 'node', id })),
    { kind: 'attach', list: attaches(g, to) },
  ];
  const result: PathResult = { points: [], edgeIds: [], pathMm: 0, stubMm: 0 };
  let ok = stops.every((s) => s.kind === 'node' || s.list.length > 0);
  for (let i = 0; ok && i + 1 < stops.length; i++) {
    const l = leg(g, stops[i]!, stops[i + 1]!);
    if (!l) {
      ok = false;
      break;
    }
    const pts = i > 0 && l.points.length && result.points.length ? l.points.slice(1) : l.points;
    result.points.push(...pts);
    result.edgeIds.push(...l.edgeIds);
    result.pathMm += l.pathMm;
    result.stubMm += l.stubMm;
  }
  const out = ok
    ? {
        ...result,
        points: [
          { floorId: from.floorId, x: from.x, y: from.y, zMm: from.z },
          ...result.points,
          { floorId: to.floorId, x: to.x, y: to.y, zMm: to.z },
        ],
      }
    : null;
  g.paths.set(key, out);
  return out;
}

// ---------------------------------------------------------------- kabely

function routeSpec(p: Project, g: Graph, spec: CableSpec, opts: RoutingOptions): RoutedCable {
  const entity = Object.values(p.cables).find(
    (c) => c.deviceId === spec.deviceId && c.kind === spec.kind,
  );
  const cableType = entity?.cableType ?? spec.defaultType;
  const findings: CableFinding[] = [];
  const base = {
    deviceId: spec.deviceId,
    kind: spec.kind,
    toDeviceId: spec.toDeviceId,
    toPanel: spec.toPanel,
    lineId: spec.lineId,
    cableType,
  };
  const { boxMm, panelMm } = p.cableReserves;
  const reserveMm = (boxMm ?? 0) * (spec.toPanel ? 1 : 2) + (spec.toPanel ? (panelMm ?? 0) : 0);
  if (boxMm === null || (spec.toPanel && panelMm === null)) findings.push('reservesMissing');
  if (cableType === null) findings.push('typeUnknown');
  if (entity?.frozen) {
    if (entity.frozen.edgeIds.some((e) => !p.routeEdges[e])) findings.push('frozenEdgeMissing');
    return {
      ...base,
      status: 'frozen',
      points: entity.frozen.points,
      edgeIds: entity.frozen.edgeIds,
      pathMm: entity.frozen.lengthMm,
      stubMm: 0,
      reserveMm,
      lengthMm: entity.frozen.lengthMm + reserveMm,
      findings,
    };
  }
  const from = endOf(p, g, spec.deviceId, opts);
  const to = endOf(p, g, spec.toDeviceId, opts);
  if (!from || !to) {
    findings.push('noRoute');
    return {
      ...base,
      status: 'noRoute',
      points: [],
      edgeIds: [],
      pathMm: 0,
      stubMm: 0,
      reserveMm,
      lengthMm: null,
      findings,
    };
  }
  if (from.heightUnknown || to.heightUnknown) findings.push('heightUnknown');
  if (!from.zoneOk || !to.zoneOk) findings.push('outsideZone');
  const straight = [
    { floorId: from.floorId, x: from.x, y: from.y, zMm: from.z },
    { floorId: to.floorId, x: to.x, y: to.y, zMm: to.z },
  ];
  if (entity?.free) {
    findings.push('free');
    const pathMm = Math.hypot(from.x - to.x, from.y - to.y) + Math.abs(from.absZ - to.absZ);
    return {
      ...base,
      status: 'free',
      points: straight,
      edgeIds: [],
      pathMm,
      stubMm: 0,
      reserveMm,
      lengthMm: pathMm + reserveMm,
      findings,
    };
  }
  const path = findPath(g, from, to, entity?.waypoints ?? []);
  if (!path) {
    findings.push('noRoute');
    return {
      ...base,
      status: 'noRoute',
      points: straight,
      edgeIds: [],
      pathMm: 0,
      stubMm: 0,
      reserveMm,
      lengthMm: null,
      findings,
    };
  }
  return {
    ...base,
    status: 'route',
    points: path.points,
    edgeIds: path.edgeIds,
    pathMm: path.pathMm,
    stubMm: path.stubMm,
    reserveMm,
    lengthMm: path.pathMm + path.stubMm + reserveMm,
    findings,
  };
}

/** Všechny kabely projektu v pevném pořadí (druh, prvek). */
export function routeAll(p: Project, opts: RoutingOptions): RoutedCable[] {
  const g = graphOf(p, opts.profile);
  return cableSpecs(p, opts.itemOf).map((s) => routeSpec(p, g, s, opts));
}

/** Kabel jednoho prvku (silový nebo sběrnicový); null = prvek takový kabel nemá. */
export function routeCable(
  p: Project,
  opts: RoutingOptions,
  deviceId: Id,
  kind: CableKind,
): RoutedCable | null {
  const spec = cableSpecs(p, opts.itemOf).find((s) => s.deviceId === deviceId && s.kind === kind);
  return spec ? routeSpec(p, graphOf(p, opts.profile), spec, opts) : null;
}
