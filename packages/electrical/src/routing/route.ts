import {
  DEFAULT_AUTO_ROUTE,
  isPipe,
  canAutomationModify,
  conduitZ,
  effectiveRouteNodes,
} from '@ed/core';
import type { CatalogItem } from '@ed/catalog';
import type { CableKind, Id, PathPoint, Project, RouteLaying } from '@ed/core';
import {
  avoidLintels,
  distance,
  type Vec2,
  type WallAxis,
  applies,
  hitsZone,
  floorWalls,
  frameFeed,
  projectOnSegment,
  interiorFeed,
  resolveDevice,
  segmentIntersection,
  type WallRiser,
  wallRiser,
} from '@ed/geometry';
import { type RulesProfile, ruleParam } from '@ed/rules';
import { type CableSpec, cableSpecs, endpointKey, cablesByEndpoint, rackKey } from './specs';
import { type RoutingWeights, routingWeights } from './weights';
import { outsideIntervals, sleeveSegments } from './protection';
import {
  legacyWallZones,
  zoneParams,
  type WallZoneBands,
  inVerticalZone,
  wallZoneBands,
} from './zones';
import { circuitKey, cableTerminal } from '../connections';
import { categoryHeightMm } from '../placement';
import { ledCableType } from '../led';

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
  | 'surfaceFeed'
  | 'lintelConflict'
  | 'noRoute'
  | 'free'
  /** Stropem / podlahou nevede průchozí trasa, kabel jde v té rovině přímo. */
  | 'directPlane'
  | 'reservesMissing'
  | 'frozenEdgeMissing'
  /** Prvek nebo cíl se po zamčení posunul, uložená cesta a délka neplatí. */
  | 'frozenMoved'
  /** Prvek nebo cíl se odsunul od trasy, kterou pro něj vedl automatický návrh. */
  | 'farFromRoute'
  | 'heightUnknown'
  | 'protectionRequired'
  | 'legacyProtectionRequired'
  | 'outsideZone'
  | 'protectedArea'
  | 'outsideHorizontalZone'
  | 'typeUnknown'
  /** Kabel vede hranou trasy, kterou vede víc kabelů, než je její kapacita (M4b). */
  | 'overfull'
  /**
   * Slaboproudý kabel vede společnou trasou se silovým kabelem a trasa nemá zadané oddělení
   * (trubka / chránička, přepážka, odstup) – LV.SEPARATION_POWER, v2 S2 Q70.
   */
  | 'separationMissing'
  /** Datový kabel je delší než zadaná délka trvalého spojení (LV.PERMANENT_LINK_MAX). */
  | 'permanentLinkTooLong';

export interface RoutedCable {
  deviceId: Id;
  kind: CableKind;
  port: number;
  toDeviceId: Id;
  toPanel: boolean;
  lineId: Id | null;
  cableType: string | null;
  status: CableStatus;
  /** Cesta se na stěně odchyluje od svislice prvku (kanál ve zdivu, obchůzka překladu). */
  lintelDetour?: boolean;
  /** Svislé přívody vedené po stěně mimo osu prvku. */
  risers?: (WallRiser & { deviceId: Id })[];
  /** Lomená čára kabelu od prvku k cíli (body nesou podlaží a výšku nad podlahou). */
  points: PathPoint[];
  /** Půdorysné body bez automatických svislic pro úpravu zalomení. */
  planPoints?: PathPoint[];
  /** Hrany tras, kterými kabel vede (i částečně). */
  edgeIds: Id[];
  /** Délka po trasách (u volného kabelu včetně svislic a zalomení), mm. */
  pathMm: number;
  /** Svislé a vodorovné úseky od prvků k trase, mm. */
  stubMm: number;
  /** Rezervy v krabicích a rozvaděči, mm (nezadané = 0 + nález). */
  reserveMm: number;
  /** Celková délka; null = kabel nemá trasu. */
  lengthMm: number | null;
  sleeves?: ReturnType<typeof sleeveSegments>;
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
  routeId: Id;
  a: Id;
  b: Id;
  /** null = stoupačka. */
  floorId: Id | null;
  laying: RouteLaying;
  wallId: Id | null;
  len: number;
  outsideHorizontalZone: boolean;
  cost: number;
  /** Obvody, pro které úsek vedl automatický návrh; null = úsek pro všechny. */
  circuits: ReadonlySet<string> | null;
  /** Úsek z automatického návrhu: kabel se na něj nenapojí skrz stěnu. */
  auto: boolean;
}

interface Graph {
  entities: ReturnType<typeof cablesByEndpoint>;
  nodes: Map<Id, GNode>;
  edges: Map<Id, GEdge>;
  adj: Map<Id, GEdge[]>;
  byFloor: Map<Id, GEdge[]>;
  walls: Map<Id, WallAxis[]>;
  protectedAreas: Project['protectionZones'];
  auditBands: Map<Id, WallZoneBands | null>;
  zones: Map<Id, WallZoneBands | null>;
  weights: RoutingWeights;
  paths: Map<string, PathResult | null>;
  /** Obvody, jejichž trasu určil automatický návrh. */
  planned: ReadonlySet<string>;
}

interface GraphEntry {
  deps: unknown[];
  graph: Graph;
}

const caches: Record<CableKind, WeakMap<object, GraphEntry>> = {
  power: new WeakMap(),
  bus: new WeakMap(),
  data: new WeakMap(),
  coax: new WeakMap(),
  signal: new WeakMap(),
  alarm: new WeakMap(),
};

/** Slaboproudý kabel (datový, koaxiální, EZS) – v2 S2, S3. */
export const isLowVoltageCable = (kind: CableKind) =>
  kind === 'data' || kind === 'coax' || kind === 'alarm';

/** Smí kabel daného druhu vést trasou (v2 S2 Q70)? */
export function routeAllows(p: Pick<Project, 'routes'>, routeId: Id, kind: CableKind): boolean {
  const d = p.routes[routeId]?.discipline ?? 'all';
  if (isPipe(d)) return false;
  return d === 'all' || (d === 'lowVoltage') === isLowVoltageCable(kind);
}

const depsOf = (p: Project, profile: RulesProfile) => [
  p.protectionZones,
  p.routes,
  p.routeNodes,
  p.walls,
  p.wallNodes,
  p.openings,
  p.floors,
  p.floorOrder,
  p.cables,
  p.routingWeights,
  p.rulesOverrides,
  profile,
];

/**
 * Úseky automatického návrhu, na které uživatel nesáhl: automatické, nezamčené a bez posunutého
 * konce. Ruční uzel, ze kterého vede ručně nakreslený úsek, posunutý není – návrh na něj navázal.
 */
export function plannedEdges(p: Project): Set<Id> {
  const drawn = new Set<Id>();
  for (const e of Object.values(p.routeEdges))
    if (e.origin === 'manual') for (const n of [e.a, e.b]) drawn.add(n);
  const own = (n: Id) => {
    const node = p.routeNodes[n];
    return !!node && (canAutomationModify(node) || drawn.has(n));
  };
  return new Set(
    Object.values(p.routeEdges)
      .filter(
        (e) =>
          e.laying !== 'riser' &&
          // potrubí má vlastní návrh
          !isPipe(p.routes[e.routeId]?.discipline ?? 'all') &&
          canAutomationModify(e) &&
          own(e.a) &&
          own(e.b),
      )
      .map((e) => e.id),
  );
}

function crossings(walls: readonly WallAxis[], a: Vec2, b: Vec2, own: Id | null): number {
  let n = 0;
  for (const w of walls) {
    if (w.id === own) continue;
    if (segmentIntersection(a, b, w.a, w.b)) n += 1;
  }
  return n;
}

function graphOf(p: Project, profile: RulesProfile, kind: CableKind): Graph {
  const graphCache = caches[kind];
  const deps = depsOf(p, profile);
  const hit = graphCache.get(p.routeEdges);
  if (hit && hit.deps.every((d, i) => d === deps[i])) return hit.graph;
  const protectedAreas = Object.fromEntries(
    Object.entries(p.protectionZones).filter(([, z]) =>
      applies(z, kind === 'power' ? 'power' : 'bus'),
    ),
  ) as Project['protectionZones'];
  // kabely, kterým návrh určuje trasu po skupinách (obvod, linie KNX, rack)
  const grouped = kind !== 'signal' && kind !== 'alarm';
  const weights = routingWeights(p);
  const nodes = new Map<Id, GNode>();
  for (const n of Object.values(effectiveRouteNodes(p))) {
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
  const zones = new Map<Id, WallZoneBands | null>();
  for (const w of Object.keys(p.walls) as Id[])
    zones.set(w, wallZoneBands(p, w, profile, p.rulesOverrides));
  const edges = new Map<Id, GEdge>();
  const adj = new Map<Id, GEdge[]>();
  const byFloor = new Map<Id, GEdge[]>();
  const untouched = plannedEdges(p);
  const planned = new Set<string>();
  const ordered = Object.values(p.routeEdges).sort((x, y) => x.id.localeCompare(y.id));
  for (const e of ordered) {
    const a = nodes.get(e.a);
    const b = nodes.get(e.b);
    if (!a || !b) continue;
    if (!routeAllows(p, e.routeId, kind)) continue;
    if (
      Object.values(protectedAreas).some(
        (z) =>
          (z.floorId === a.floorId || z.floorId === b.floorId) &&
          hitsZone(z, a, b, a.floorId === b.floorId ? a.z : null, b.z),
      )
    )
      continue;
    const riser = e.laying === 'riser';
    const horizontal = Math.hypot(a.x - b.x, a.y - b.y);
    const len = horizontal + Math.abs(a.absZ - b.absZ);
    const cross = riser ? 0 : crossings(walls.get(a.floorId) ?? [], a, b, e.wallId);
    const bands = e.wallId ? zones.get(e.wallId) : null;
    const outsideHorizontalZone =
      e.laying === 'wallChase' &&
      horizontal > 0 &&
      a.z === b.z &&
      !!bands &&
      !bands.horizontal.some(({ zFrom, zTo }) => a.z >= zFrom && a.z <= zTo);
    const cost =
      len *
        (outsideHorizontalZone ? weights.outsideZoneFactor : 1) *
        weights.laying[e.laying] *
        (1 + (occupancy.get(e.id) ?? 0) * weights.occupancyPct) +
      cross * weights.wallCrossingMm;
    const g: GEdge = {
      id: e.id,
      routeId: e.routeId,
      a: e.a,
      b: e.b,
      floorId: riser ? null : a.floorId,
      laying: e.laying,
      wallId: e.wallId,
      len,
      outsideHorizontalZone,
      cost,
      auto: e.circuits !== undefined,
      circuits: grouped && e.circuits && untouched.has(e.id) ? new Set(e.circuits) : null,
    };
    if (grouped) for (const c of e.circuits ?? []) planned.add(c);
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
  // Historická předvolba pouze pro upozornění, nemění výběr trasy.
  const auditBands = zoneParams(profile, p.rulesOverrides)
    ? zones
    : new Map(
        [...zones.keys()].map((id) => [
          id,
          wallZoneBands(p, id, profile, { 'ZONE.WALL': legacyWallZones }),
        ]),
      );
  const graph: Graph = {
    entities: cablesByEndpoint(p),
    auditBands,
    protectedAreas,
    nodes,
    edges,
    adj,
    byFloor,
    walls,
    zones,
    weights,
    planned,
    paths: new Map(),
  };
  graphCache.set(p.routeEdges, { deps, graph });
  return graph;
}

// ---------------------------------------------------------------- konce kabelu

interface End {
  channelOffset?: number;
  entry: RouteLaying | null;
  /** Prvek na stropě: kabel k němu nevede podlahou (svislice by šla volným prostorem). */
  ceiling: boolean;
  floorId: Id;
  x: number;
  y: number;
  z: number;
  absZ: number;
  zoneOk: boolean;
  heightUnknown: boolean;
}

export function routingHeight(
  p: Project,
  d: Project['devices'][Id],
  explicit: number | null,
  opts: RoutingOptions,
) {
  const cat = opts.itemOf(d.catalogCode)?.category;
  const heightMm =
    d.mounting === 'ceiling'
      ? (p.floors[d.floorId]?.clearHeightMm ?? null)
      : (explicit ?? (d.mounting === 'floor' ? 0 : cat ? categoryHeightMm(p, cat) : null));
  return {
    heightMm: heightMm ?? 0,
    heightDefaulted: explicit === null || d.mounting === 'ceiling',
    heightUnknown: heightMm === null,
  };
}

function endOf(
  p: Project,
  g: Graph,
  deviceId: Id,
  opts: RoutingOptions,
  interior = false,
): End | null {
  const d = p.devices[deviceId];
  const floor = d ? p.floors[d.floorId] : undefined;
  if (!d || !floor) return null;
  const res = resolveDevice(p, d);
  if (!res) return null;
  const pose = interior ? interiorFeed(p, res.pose) : res.pose;
  const { heightMm: z, heightUnknown } = routingHeight(p, d, res.heightMm, opts);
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
    entry: d.cableEntry ?? null,
    ceiling: d.mounting === 'ceiling',
    floorId: d.floorId,
    x: pose.x,
    y: pose.y,
    z,
    absZ: floor.elevationMm + z,
    zoneOk,
    heightUnknown,
  };
}

/** O kolik smí být prvek od trasy z návrhu dál než její odstup od stěny; delší odbočka je koridor. */
export const MAX_SPUR_MM = 1000;
const SAME_PLACE_MM = 50;

/** Je konec uložené cesty jinde než prvek? */
function endMoved(
  p: Project,
  g: Graph,
  deviceId: Id,
  saved: PathPoint | undefined,
  opts: RoutingOptions,
): boolean {
  // prvek ve fasádě má konec cesty na vnitřním líci
  const ends = [endOf(p, g, deviceId, opts), endOf(p, g, deviceId, opts, true)];
  return (
    !!saved &&
    ends.every(
      (e) =>
        e &&
        (e.floorId !== saved.floorId ||
          distance(e, saved) > SAME_PLACE_MM ||
          (!e.heightUnknown && Math.abs(e.z - saved.zMm) > SAME_PLACE_MM)),
    )
  );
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

/** Smí kabel obvodu `circuit` úsekem vést? null = bez omezení na návrh. */
const open = (e: GEdge, circuit: string | null) =>
  circuit === null || e.circuits === null || e.circuits.has(circuit);

function attaches(
  g: Graph,
  end: End,
  circuit: string | null,
  /** Trasa, na kterou se kabel musí dostat: její napojení se nabídne, i když jsou jiné blíž. */
  wanted: Id | null,
  all: boolean,
): Attach[] {
  const list = g.byFloor.get(end.floorId) ?? [];
  const walls = g.walls.get(end.floorId) ?? [];
  const pre: Attach[] = [];
  for (const e of list) {
    if (!open(e, circuit)) continue;
    if (end.entry ? e.laying !== end.entry : end.ceiling && e.laying === 'floorConduit') continue;
    const a = g.nodes.get(e.a)!;
    const b = g.nodes.get(e.b)!;
    const pr = projectOnSegment(end, a, b);
    const zq = a.z + pr.t * (b.z - a.z);
    if (e.auto && pr.distance > 1 && crossings(walls, end, pr.point, null) > 0) continue;
    if (
      Object.values(g.protectedAreas).some(
        (z) =>
          z.floorId === end.floorId &&
          (hitsZone(z, end, end, end.heightUnknown ? null : end.z, zq) ||
            hitsZone(z, end, pr.point, zq)),
      )
    )
      continue;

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
  const best = pre.slice(0, all ? Infinity : ATTACH_CANDIDATES * 2).map((c) => ({
    ...c,
    stubCost: c.stubCost + crossings(walls, end, c.q, null) * g.weights.wallCrossingMm,
  }));
  if (circuit !== null) {
    // kabel návrhu odbočuje z nejbližšího koridoru kolmo a nikdy skrz stěnu
    const square = pre
      .filter((c) => {
        // trasa v jiné rovině může být v půdorysu blíž, ale je jinde
        if (c.edge.laying !== end.entry) return false;
        const d = distance(c.q, end);
        if (d < 1) return true;
        const a = g.nodes.get(c.edge.a)!;
        const b = g.nodes.get(c.edge.b)!;
        const len = distance(a, b);
        if (len < 1) return true;
        const cos =
          Math.abs((c.q.x - end.x) * (b.x - a.x) + (c.q.y - end.y) * (b.y - a.y)) / (d * len);
        return (cos < 0.02 || cos > 0.9998) && crossings(walls, end, c.q, null) === 0;
      })
      .sort((x, y) => distance(x.q, end) - distance(y.q, end) || byCost(x, y));
    const foot = square.filter((c) => distance(c.q, square[0]!.q) < 1);
    // Kanál ve zdivu může posunout patu přívodu těsně za konec koridoru.
    // Neodbočovat kvůli kolmosti až z protější strany pokoje.
    if (foot.length) {
      if (!end.channelOffset) return foot;
      const near = pre.find(
        (c) => c.edge.laying === end.entry && c.edge.auto && !crossings(walls, end, c.q, null),
      );
      if (
        !near ||
        distance(near.q, end) > 1200 ||
        distance(foot[0]!.q, end) <= distance(near.q, end) + end.channelOffset
      )
        return foot;
      return pre.filter(
        (c) => c.edge.laying === end.entry && c.edge.auto && distance(c.q, near.q) < 1,
      );
    }
  }
  const near = best.sort(byCost).slice(0, all ? Infinity : ATTACH_CANDIDATES);
  const own = wanted === null ? undefined : pre.find((c) => c.edge.routeId === wanted);
  return own && !near.some((c) => c.edge.id === own.edge.id) ? [...near, own] : near;
}

interface PathResult {
  points: PathPoint[];
  edgeIds: Id[];
  pathMm: number;
  stubMm: number;
}

class Heap {
  private items: { node: string; cost: number }[] = [];
  get size() {
    return this.items.length;
  }
  push(node: string, cost: number) {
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
  pop(): { node: string; cost: number } {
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

/** Vstup do grafu z bodu napojení: uzel, cena a část hrany od bodu napojení k uzlu. */
interface Entry {
  node: Id;
  cost: number;
  pathMm: number;
  stubMm: number;
  head: PathPoint;
  edgeIds: Id[];
  /** Trasa projeté části hrany; null = bod napojení leží v uzlu. */
  route: Id | null;
}

function entries(list: Attach[]): Entry[] {
  const out: Entry[] = [];
  for (const c of list) {
    for (const [node, frac] of [
      [c.edge.a, c.t],
      [c.edge.b, 1 - c.t],
    ] as const) {
      const used = frac > 1e-9;
      out.push({
        node,
        cost: c.stubCost + frac * c.edge.cost,
        pathMm: frac * c.edge.len,
        stubMm: c.stubLen,
        head: c.q,
        edgeIds: used ? [c.edge.id] : [],
        route: used ? c.edge.routeId : null,
      });
    }
  }
  return out;
}

/**
 * Stav hledání: uzel a kolik zvolených tras (v pořadí) už kabel projel. Projetí hranou trasy
 * `via[k]` posune stav na k + 1; cíl platí jen po projetí všech zvolených tras (M4 C7).
 */
const advance = (via: readonly Id[], k: number, route: Id | null): number =>
  k < via.length && route !== null && via[k] === route ? k + 1 : k;

const endKey = (e: End) =>
  [
    e.floorId,
    e.x.toFixed(2),
    e.y.toFixed(2),
    e.z,
    e.zoneOk,
    e.entry,
    e.ceiling,
    e.channelOffset,
  ].join(',');

function search(
  g: Graph,
  from: End,
  to: End,
  via: readonly Id[],
  circuit: string | null,
  all: boolean,
): PathResult | null {
  const startA = attaches(g, from, circuit, via[0] ?? null, all);
  const endA = attaches(g, to, circuit, via.at(-1) ?? null, all);
  if (!startA.length || !endA.length) return null;
  const n = via.length;
  let best: (PathResult & { cost: number }) | null = null;
  // oba konce na stejné hraně: přímo po ní
  for (const a of startA)
    for (const b of endA) {
      if (a.edge.id !== b.edge.id) continue;
      const frac = Math.abs(a.t - b.t);
      if (advance(via, 0, frac > 1e-9 ? a.edge.routeId : null) !== n) continue;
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
  const ends = entries(endA);
  const endBy = new Map<Id, Entry[]>();
  for (const e of ends) endBy.set(e.node, [...(endBy.get(e.node) ?? []), e]);
  type Prev = { from: string | null; edge: GEdge | null; start: Entry | null };
  const key = (node: Id, k: number) => `${k}|${node}`;
  const dist = new Map<string, number>();
  const prev = new Map<string, Prev>();
  const at = new Map<string, { node: Id; k: number }>();
  const heap = new Heap();
  const push = (node: Id, k: number, cost: number, pr: Prev) => {
    const s = key(node, k);
    // neplatná cena (NaN) by se do haldy vracela donekonečna
    if (!(cost < (dist.get(s) ?? Infinity) - 1e-9)) return;
    dist.set(s, cost);
    prev.set(s, pr);
    at.set(s, { node, k });
    heap.push(s, cost);
  };
  for (const st of entries(startA))
    if (g.nodes.has(st.node))
      push(st.node, advance(via, 0, st.route), st.cost, { from: null, edge: null, start: st });
  let bestEnd: { state: string; end: Entry } | null = null;
  let bestCost = best?.cost ?? Infinity;
  while (heap.size) {
    const { node: state, cost } = heap.pop();
    if (cost > (dist.get(state) ?? Infinity) + 1e-9) continue;
    if (cost >= bestCost) break;
    const { node, k } = at.get(state)!;
    for (const e of endBy.get(node) ?? []) {
      if (advance(via, k, e.route) !== n) continue;
      if (cost + e.cost < bestCost - 1e-9) {
        bestCost = cost + e.cost;
        bestEnd = { state, end: e };
      }
    }
    for (const e of g.adj.get(node) ?? []) {
      if (!open(e, circuit)) continue;
      const other = e.a === node ? e.b : e.a;
      push(other, advance(via, k, e.routeId), cost + e.cost, { from: state, edge: e, start: null });
    }
  }
  if (!bestEnd) return best;
  // rekonstrukce
  const nodesRev: Id[] = [];
  const edgesRev: GEdge[] = [];
  let cur: string | null = bestEnd.state;
  let start: Entry | null = null;
  while (cur) {
    nodesRev.push(at.get(cur)!.node);
    const pr: Prev = prev.get(cur)!;
    if (pr.edge) edgesRev.push(pr.edge);
    if (pr.start) start = pr.start;
    cur = pr.from;
  }
  const nodes = nodesRev.reverse();
  const viaEdges = edgesRev.reverse();
  const end = bestEnd.end;
  return {
    points: [start!.head, ...nodes.map((x) => nodePoint(g.nodes.get(x)!)), end.head],
    edgeIds: [...start!.edgeIds, ...viaEdges.map((e) => e.id), ...end.edgeIds],
    pathMm: start!.pathMm + viaEdges.reduce((sum, e) => sum + e.len, 0) + end.pathMm,
    stubMm: start!.stubMm + end.stubMm,
  };
}

function findPath(
  g: Graph,
  from: End,
  to: End,
  via: readonly Id[],
  circuit: string | null = null,
  /** Zkusit napojení na všechny trasy podlaží, ne jen na nejbližší. */
  all = false,
): PathResult | null {
  const key = `${endKey(from)}|${endKey(to)}|${via.join(',')}|${circuit ?? ''}|${all}`;
  if (g.paths.has(key)) return g.paths.get(key)!;
  const r = search(g, from, to, via, circuit, all);
  const out = r
    ? withoutTouch(g, {
        points: [
          { floorId: from.floorId, x: from.x, y: from.y, zMm: from.z },
          { ...r.points[0]!, x: from.x, y: from.y },
          ...r.points,
          { ...r.points.at(-1)!, x: to.x, y: to.y },
          { floorId: to.floorId, x: to.x, y: to.y, zMm: to.z },
        ],
        edgeIds: r.edgeIds,
        pathMm: r.pathMm,
        stubMm: r.stubMm,
      })
    : null;
  g.paths.set(key, out);
  return out;
}

// ---------------------------------------------------------------- kabely

const gap = (a: PathPoint, b: PathPoint) => Math.hypot(a.x - b.x, a.y - b.y, a.zMm - b.zMm);

/** Vrací se vodorovný kabel a → b → c v bodě b po vlastní stopě? */
function returnsAt(a: PathPoint, b: PathPoint, c: PathPoint): boolean {
  if (a.floorId !== b.floorId || b.floorId !== c.floorId) return false;
  if (a.zMm !== b.zMm || b.zMm !== c.zMm) return false;
  const u = { x: b.x - a.x, y: b.y - a.y };
  const v = { x: c.x - b.x, y: c.y - b.y };
  const size = Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y);
  return size > 1e-6 && (u.x * v.x + u.y * v.y) / size < -0.99999;
}

/**
 * Oba konce se napojily v témže bodě, po trase tedy kabel nevede ani kousek. Nemá smysl, aby si
 * pro ten bod zajížděl: v rovině trasy vede mezi konci přímo, pokud tím neprojde víc stěnami.
 */
function withoutTouch(g: Graph, path: PathResult): PathResult {
  const [from, down, ...rest] = path.points;
  const up = rest.at(-2);
  const to = rest.at(-1);
  if (path.edgeIds.length || !from || !down || !up || !to) return path;
  const inPlane = path.points.slice(1, -1);
  if (inPlane.some((q) => q.floorId !== down.floorId || Math.abs(q.zMm - down.zMm) > 0.01))
    return path;
  const walls = g.walls.get(down.floorId) ?? [];
  let through = 0;
  let along = 0;
  for (const [i, q] of inPlane.slice(1).entries()) {
    through += crossings(walls, inPlane[i]!, q, null);
    along += distance(inPlane[i]!, q);
  }
  const saved = along - distance(down, up);
  if (saved < 1 || crossings(walls, down, up, null) > through) return path;
  if (
    Object.values(g.protectedAreas).some(
      (z) => z.floorId === down.floorId && hitsZone(z, down, up, down.zMm, up.zMm),
    )
  )
    return path;
  return { ...path, points: [from, down, up, to], stubMm: path.stubMm - saved };
}

/** Prvek na okně: přívod vede po ostění nebo před lícem překladu. */
function isWindowDevice(p: Project, id: Id, opts: RoutingOptions) {
  const category = opts.itemOf(p.devices[id]?.catalogCode ?? '')?.category;
  return category === 'blind' || category === 'windowContact';
}

function routeSpec(p: Project, g: Graph, spec: CableSpec, opts: RoutingOptions): RoutedCable {
  const cable = computeCable(p, g, spec, opts);
  const first = frameFeed(p, spec.deviceId).id,
    last = frameFeed(p, spec.toDeviceId).id;
  const internal = first === last && cable.points.length === 2 && cable.status === 'route';
  const blocked = (): RoutedCable => ({
    ...cable,
    status: 'noRoute',
    points: [],
    edgeIds: [],
    pathMm: 0,
    stubMm: 0,
    lengthMm: null,
    findings: [...cable.findings, 'lintelConflict', 'noRoute'],
  });
  if (cable.status !== 'noRoute' && cable.lengthMm !== null) {
    const windowEnds = [first, last].map(
      (id) => !p.devices[id]?.wireDepthMm && isWindowDevice(p, id, opts),
    );
    const checked = avoidLintels(p, cable.points, cable.status !== 'frozen', windowEnds);
    if (!checked) return blocked();
    if (checked.surfaceFeed) cable.findings.push('surfaceFeed');
    if (checked.extra || checked.surfaceFeed) {
      cable.points = checked.points;
      cable.lintelDetour = true;
      if (cable.status === 'free') cable.pathMm += checked.extra;
      else cable.stubMm += checked.extra;
      cable.lengthMm += checked.extra;
    }
  }
  if (!internal && cable.status !== 'frozen' && cable.lengthMm !== null) {
    for (const [id, feed, atStart] of [
      [spec.deviceId, first, true],
      [spec.toDeviceId, last, false],
    ] as const) {
      const pose = resolveDevice(p, p.devices[feed]!)?.pose;
      const exterior = pose && interiorFeed(p, pose) !== pose;
      // Z vnitřního líce kolmo k hlavnímu vývodu, teprve tam propojka rámečku.
      for (const device of [...(exterior ? [feed] : []), ...(id !== feed ? [id] : [])]) {
        const end = endOf(p, g, device, opts),
          anchor = cable.points.at(atStart ? 0 : -1);
        if (!end || !anchor) continue;
        const point = { floorId: end.floorId, x: end.x, y: end.y, zMm: end.z };
        if (!avoidLintels(p, [point, anchor], false)) return blocked();
        let extra = Math.hypot(end.x - anchor.x, end.y - anchor.y, end.z - anchor.zMm);
        // kanál mezi krabicemi: kabel k němu odbočí rovnou, ne přes hlavní krabici a zpátky
        const after = cable.points.at(atStart ? 1 : -2);
        if (after && returnsAt(point, anchor, after) && avoidLintels(p, [point, after], false)) {
          extra = gap(point, after) - gap(anchor, after);
          cable.points = atStart ? cable.points.slice(1) : cable.points.slice(0, -1);
        }
        cable.points = atStart ? [point, ...cable.points] : [...cable.points, point];
        if (cable.status === 'free') cable.pathMm += extra;
        else cable.stubMm += extra;
        cable.lengthMm += extra;
      }
    }
  }
  if (!internal && cable.status !== 'noRoute')
    cable.sleeves = cable.points.flatMap((a, i) => {
      if (
        cable.status !== 'frozen' &&
        ((i === 0 && first !== spec.deviceId) ||
          (i === cable.points.length - 2 && last !== spec.toDeviceId))
      )
        return [];
      const b = cable.points[i + 1],
        floor = p.floors[a.floorId];
      if (!b || !floor || a.floorId !== b.floorId) return [];
      const intervals = (g.walls.get(a.floorId) ?? []).flatMap((w) => {
        const bands = g.auditBands.get(w.id);
        return bands ? outsideIntervals(a, b, w, floor.clearHeightMm, bands) : [];
      });
      return sleeveSegments(a, b, intervals);
    });
  if (cable.sleeves?.length)
    cable.findings.push(
      g.auditBands === g.zones ? 'protectionRequired' : 'legacyProtectionRequired',
    );
  if (
    cable.status !== 'noRoute' &&
    cable.points.some((pt, i) => {
      const next = cable.points[i + 1] ?? pt;
      return Object.values(g.protectedAreas).some(
        (z) =>
          (z.floorId === pt.floorId || z.floorId === next.floorId) &&
          hitsZone(z, pt, next, pt.floorId === next.floorId ? pt.zMm : null, next.zMm),
      );
    })
  )
    cable.findings.push('protectedArea');
  // montážní rezerva v procentech z vedené délky (po doplnění úseků k rámečku)
  const pct = p.cableReserves.pct ?? 0;
  if (pct > 0 && cable.lengthMm !== null) {
    const extra = ((cable.pathMm + cable.stubMm) * pct) / 100;
    cable.reserveMm += extra;
    cable.lengthMm += extra;
  }
  if (cable.kind === 'data' && cable.lengthMm !== null) {
    const max = ruleParam(opts.profile, p.rulesOverrides, 'LV.PERMANENT_LINK_MAX', 'maxLength_m');
    if (typeof max === 'number' && cable.lengthMm > max * 1000)
      cable.findings.push('permanentLinkTooLong');
  }
  return cable;
}

/**
 * Hrany společných tras bez zadaného oddělení, kudy vede silový (nebo sběrnicový) i slaboproudý
 * kabel (LV.SEPARATION_POWER). Velikost odstupu z normy aplikace neměří (Q70).
 */
export function separationEdges(p: Project, cables: readonly RoutedCable[]): Set<Id> {
  const power = new Set<Id>();
  const low = new Set<Id>();
  for (const c of cables)
    for (const e of c.edgeIds) (isLowVoltageCable(c.kind) ? low : power).add(e);
  const out = new Set<Id>();
  for (const e of low) {
    if (!power.has(e)) continue;
    const route = p.routes[p.routeEdges[e]?.routeId ?? ('' as Id)];
    if (route && route.discipline === 'all' && route.lvSeparation === null) out.add(e);
  }
  return out;
}
/**
 * Roviny (podlaha, strop), kudy smí návrh vést kabel, podle přednosti: volba u kabelu, prvek na
 * stropě (kabel k němu podlahou nedojde), volba u prvku, u prvku na druhém konci, jinak podlaha.
 */
export function routePlanes(
  p: Project,
  s: Pick<CableSpec, 'deviceId' | 'toDeviceId' | 'toPanel' | 'kind' | 'port'>,
  entity: Project['cables'][Id] | null = cablesByEndpoint(p).get(endpointKey(s)) ?? null,
): RouteLaying[] {
  const a = frameFeed(p, s.deviceId);
  const b = frameFeed(p, s.toDeviceId);
  const top = [a, b].find((x) => p.devices[x.id]?.mounting === 'ceiling');
  const own =
    entity?.entry ??
    (top ? (top.entry ?? ('ceilingConduit' as const)) : null) ??
    a.entry ??
    (s.toPanel ? null : b.entry);
  return own ? [own] : ['floorConduit', 'ceilingConduit'];
}

/**
 * Kudy může po stěně vést svislý přívod prvku: kanálem ve zdivu, nebo vedle překladu na jedné či
 * druhé straně (bližší první). Prázdné = svisle přímo od prvku.
 */
function risersOf(
  p: Project,
  deviceId: Id,
  end: End,
  planeZ: number | null,
  opts: RoutingOptions,
  channels = true,
): WallRiser[] {
  const device = p.devices[deviceId];
  if (planeZ === null || !device || device.mounting !== 'wall' || end.heightUnknown) return [];
  const wallId = resolveDevice(p, device)?.pose.wallId;
  if (!wallId) return [];
  const box = { floorId: end.floorId, x: end.x, y: end.y, zMm: end.z };
  // prvek na okně kanál ve zdivu nehledá, jeho přívod vede po ostění
  const own = channels && !isWindowDevice(p, deviceId, opts);
  const near = wallRiser(p, wallId, box, planeZ, { channels: own });
  if (!near || near.channel) return near ? [near] : [];
  const foot = near.points.at(-1)!;
  const both = ([1, -1] as const).flatMap(
    (side) => wallRiser(p, wallId, box, planeZ, { channels: false, side }) ?? [],
  );
  return [near, ...both.filter((r) => distance(r.points.at(-1)!, foot) > 1)];
}

/** Konec kabelu přesunutý na patu svislého přívodu. */
function movedTo(e: End, r: WallRiser | null): End {
  const foot = r?.points.at(-1);
  return foot
    ? {
        ...e,
        ...(r?.channel ? { channelOffset: distance(foot, e) } : {}),
        x: foot.x,
        y: foot.y,
        z: foot.zMm,
        absZ: e.absZ + foot.zMm - e.z,
      }
    : e;
}

/** Nejkratší spojení přes nabídnuté svislé přívody obou konců; při shodě platí bližší přívod. */
function shortest<T>(
  starts: readonly WallRiser[],
  ends: readonly WallRiser[],
  connect: (a: WallRiser | null, b: WallRiser | null) => { value: T; mm: number } | null,
): { value: T; risers: [WallRiser | null, WallRiser | null] } | null {
  let best: { value: T; mm: number; risers: [WallRiser | null, WallRiser | null] } | null = null;
  for (const a of starts.length ? starts : [null])
    for (const b of ends.length ? ends : [null]) {
      const hit = connect(a, b);
      if (!hit) continue;
      const mm = hit.mm + (a?.lengthMm ?? 0) + (b?.lengthMm ?? 0);
      if (!best || mm < best.mm - 1) best = { value: hit.value, mm, risers: [a, b] };
    }
  return best;
}

function computeCable(p: Project, g: Graph, spec: CableSpec, opts: RoutingOptions): RoutedCable {
  const entity = g.entities.get(endpointKey(spec));
  const cableType = entity?.cableType ?? spec.defaultType;
  const findings: CableFinding[] = [];
  const base = {
    deviceId: spec.deviceId,
    kind: spec.kind,
    port: spec.port,
    toDeviceId: spec.toDeviceId,
    toPanel: spec.toPanel,
    lineId: spec.lineId,
    cableType,
  };
  const { boxMm, panelMm } = p.cableReserves;
  const panels = spec.feeder ? 2 : spec.toPanel ? 1 : 0;
  const ends = [spec.deviceId, spec.toDeviceId].slice(0, 2 - panels).map((id) => {
    if (spec.kind === 'data') return p.cableReserves.ethernetMm ?? boxMm;
    return p.devices[id]?.mounting === 'ceiling' ? (p.cableReserves.ceilingMm ?? boxMm) : boxMm;
  });
  const reserveMm = ends.reduce<number>((s, n) => s + (n ?? 0), 0) + (panelMm ?? 0) * panels;
  if (ends.includes(null) || (panelMm === null && panels > 0)) findings.push('reservesMissing');
  if (cableType === null) findings.push('typeUnknown');
  if (entity?.frozen) {
    if (entity.frozen.edgeIds.some((e) => !p.routeEdges[e])) findings.push('frozenEdgeMissing');
    if (
      endMoved(p, g, spec.deviceId, entity.frozen.points[0], opts) ||
      endMoved(p, g, spec.toDeviceId, entity.frozen.points.at(-1), opts)
    )
      findings.push('frozenMoved');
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
  const start = frameFeed(p, spec.deviceId),
    finish = frameFeed(p, spec.toDeviceId);
  const local =
    start.id === finish.id &&
    spec.deviceId !== spec.toDeviceId &&
    !entity?.bends.length &&
    !entity?.viaRoutes.length;
  const from = endOf(p, g, local ? spec.deviceId : start.id, opts, !local);
  const to = endOf(p, g, local ? spec.toDeviceId : finish.id, opts, !local);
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
  from.entry = entity?.entry ?? start.entry;
  to.entry = entity?.entry ?? finish.entry;
  const straight = [
    { floorId: from.floorId, x: from.x, y: from.y, zMm: from.z },
    { floorId: to.floorId, x: to.x, y: to.y, zMm: to.z },
  ];
  if (local) {
    const pathMm = Math.hypot(from.x - to.x, from.y - to.y, from.z - to.z);
    return {
      ...base,
      status: 'route',
      points: straight,
      edgeIds: [],
      pathMm,
      stubMm: 0,
      reserveMm,
      lengthMm: pathMm + reserveMm,
      findings,
    };
  }
  if (!from.zoneOk || !to.zoneOk) findings.push('outsideZone');
  const detour = (
    a: WallRiser | null,
    b: WallRiser | null,
  ): Pick<RoutedCable, 'risers' | 'lintelDetour'> =>
    a || b
      ? {
          risers: [
            ...(a ? [{ ...a, deviceId: start.id }] : []),
            ...(b ? [{ ...b, deviceId: finish.id }] : []),
          ],
          lintelDetour: true,
        }
      : {};
  /** Kabel mimo trasy: přes body zalomení, stropem / podlahou s přívody po stěně. */
  const direct = (
    entry: RouteLaying | null,
    ends: readonly { x: number; y: number }[],
    finding: CableFinding,
  ): RoutedCable => {
    findings.push(finding);
    const plane =
      entry === 'floorConduit' || entry === 'ceilingConduit'
        ? conduitZ(p.floors[from.floorId]!, entry)
        : from.z;
    const bends = ends.map((b) => ({ floorId: from.floorId, x: b.x, y: b.y, zMm: plane }));
    const planPoints = [straight[0]!, ...bends, straight[1]!];
    // překlad se obchází hned od krabice a ve stropě se pokračuje odtud, ne zpátky nad prvkem
    const inPlane = (e: End): PathPoint => ({ floorId: e.floorId, x: e.x, y: e.y, zMm: plane });
    const found = entry
      ? shortest(
          risersOf(p, start.id, from, plane, opts, false),
          spec.toPanel ? [] : risersOf(p, finish.id, to, plane, opts, false),
          (a, b) => {
            const value = [inPlane(movedTo(from, a)), ...bends, inPlane(movedTo(to, b))];
            const mm = value.slice(1).reduce((sum, q, i) => sum + gap(value[i]!, q), 0);
            return { value, mm };
          },
        )
      : null;
    const [first, last] = found?.risers ?? [null, null];
    const points = found
      ? [
          ...(first?.points ?? [straight[0]!]),
          ...found.value,
          ...[...(last?.points ?? [straight[1]!])].reverse(),
        ]
      : planPoints;
    let pathMm = found ? 0 : Math.abs(from.absZ - to.absZ);
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1]!, points[i]!];
      pathMm += found ? gap(a, b) : distance(a, b);
    }
    return {
      ...base,
      status: 'free',
      ...detour(first, last),
      planPoints,
      points,
      edgeIds: [],
      pathMm,
      stubMm: 0,
      reserveMm,
      lengthMm: pathMm + reserveMm,
      findings,
    };
  };
  // Ruční ohyby určují půdorys. Pro svislé přechody mezi patry je nutná stoupačka.
  const sameFloor = from.floorId === to.floorId;
  const onCeiling = from.ceiling || to.ceiling;
  if (entity?.free)
    return direct(
      sameFloor ? (from.entry ?? to.entry ?? (onCeiling ? 'ceilingConduit' : null)) : null,
      entity.bends,
      'free',
    );
  const via = entity?.viaRoutes ?? [];
  // kabel obvodu z automatického návrhu jde svou trasou; když to nejde (úpravy), kterýmikoli
  const terminal =
    spec.kind === 'power' && !via.length && g.planned.size ? cableTerminal(p, spec.deviceId) : null;
  const rack = Object.values(p.racks).find((r) => r.deviceId === spec.toDeviceId);
  const circuit = terminal
    ? circuitKey(terminal)
    : spec.kind === 'bus' && !via.length && spec.lineId
      ? 'bus:' + spec.lineId
      : (spec.kind === 'data' || spec.kind === 'coax') && !via.length && rack
        ? rackKey(rack.id)
        : null;
  const pick = (from: End, to: End): PathResult | null => {
    let path: PathResult | null = null;
    if (circuit !== null && g.planned.has(circuit))
      // návrh vede celý kabel jednou rovinou; přívod rozvaděče platí jen pro ostatní kabely
      for (const entry of routePlanes(p, spec, entity ?? null)) {
        const [a, b] = [
          { ...from, entry },
          { ...to, entry },
        ];
        path = findPath(g, a, b, via, circuit) ?? findPath(g, a, b, via);
        if (path) break;
      }
    // trasa zvolená u kabelu má přednost před vedením podle prvku; přívod rozvaděče vybírá ze všech
    // tras podlaží, u rozvaděče jich totiž bývá víc a chránička v desce nebývá nejblíž
    const anyPlane = () => {
      const any = (e: End): End => ({ ...e, entry: null, ceiling: false });
      return findPath(g, any(from), any(to), via, null, true);
    };
    if (spec.feeder && !entity?.entry) path ??= anyPlane();
    path ??= findPath(g, from, to, via);
    if (via.length && !entity?.entry) path ??= anyPlane();
    return path;
  };
  let path = pick(from, to);
  let aside: ReturnType<typeof detour> = {};
  // návrh vede trasu až k prvku; delší přívod k ní znamená, že se prvek nebo trasa posunuly
  const near = (p.autoRoute?.wallOffsetMm ?? DEFAULT_AUTO_ROUTE.wallOffsetMm) + MAX_SPUR_MM;
  const far = (id: Id | undefined, end: End, q: PathPoint | undefined) =>
    !!id && !!q && !!g.edges.get(id)?.auto && distance(end, q) > near;
  if (path?.edgeIds.length)
    if (
      far(path.edgeIds[0], from, path.points[2]) ||
      far(path.edgeIds.at(-1), to, path.points.at(-3))
    )
      findings.push('farFromRoute');
  if (path) {
    // Svislý přívod po stěně vede kanálem ve zdivu nebo vedle překladu. Napojení na trasu se
    // hledá až odtud, aby se kabel nevracel nad krabici.
    const planes = [path.points[1]!.zMm, path.points.at(-2)!.zMm] as const;
    // rozvaděč není krabice, kabely do něj vstupují společně
    const starts = risersOf(p, start.id, from, spec.feeder ? null : planes[0], opts);
    const ends = risersOf(p, finish.id, to, spec.toPanel ? null : planes[1], opts);
    const found =
      starts.length || ends.length
        ? shortest(starts, ends, (a, b) => {
            const next = pick(movedTo(from, a), movedTo(to, b));
            return next &&
              next.points[1]!.zMm === planes[0] &&
              next.points.at(-2)!.zMm === planes[1]
              ? { value: next, mm: next.pathMm + next.stubMm }
              : null;
          })
        : null;
    if (found) {
      const [first, last] = found.risers;
      path = {
        ...found.value,
        points: [
          ...(first?.points.slice(0, -1) ?? []),
          ...found.value.points,
          ...(last?.points.slice(0, -1).reverse() ?? []),
        ],
        stubMm: found.value.stubMm + (first?.lengthMm ?? 0) + (last?.lengthMm ?? 0),
      };
      aside = detour(first, last);
    }
  }
  if (!path && sameFloor && !entity?.viaRoutes.length) {
    // volba u kabelu platí i bez nakreslené trasy; světlo, ke kterému vede jen podlaha, jde stropem
    if (entity?.entry) return direct(entity.entry, [], 'directPlane');
    const any = (e: End): End => ({ ...e, entry: null, ceiling: false });
    const wanted = [from, to].every((e) => e.entry !== 'floorConduit');
    if (onCeiling && wanted && findPath(g, any(from), any(to), []))
      return direct('ceilingConduit', [], 'directPlane');
  }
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
  if (path.edgeIds.some((id) => g.edges.get(id)?.outsideHorizontalZone))
    findings.push('outsideHorizontalZone');
  return {
    ...base,
    status: 'route',
    points: path.points,
    ...aside,
    planPoints: path.points.filter((_, i) => i !== 1 && i !== path.points.length - 2),
    edgeIds: path.edgeIds,
    pathMm: path.pathMm,
    stubMm: path.stubMm,
    reserveMm,
    lengthMm: path.pathMm + path.stubMm + reserveMm,
    findings,
  };
}

/** Kabelům LED pásků bez zadaného typu doplní typ podle počtu žil a spočítaného průřezu. */
function fillLedTypes(p: Project, opts: RoutingOptions, all: RoutedCable[]): void {
  const open = all.filter((c) => c.kind === 'power' && c.cableType === null);
  if (!open.length) return;
  const power = new Map(all.filter((c) => c.kind === 'power').map((c) => [c.deviceId, c]));
  const types = open.map((c) => ledCableType(p, opts.itemOf, (id) => power.get(id), c.deviceId));
  for (const [i, c] of open.entries()) {
    if (!types[i]) continue;
    c.cableType = types[i];
    c.findings = c.findings.filter((f) => f !== 'typeUnknown');
  }
}

/** Všechny kabely projektu v pevném pořadí (druh, prvek). */
export function routeAll(p: Project, opts: RoutingOptions): RoutedCable[] {
  const graphs: Partial<Record<CableKind, Graph>> = {};
  const all = cableSpecs(p, opts.itemOf).map((s) =>
    routeSpec(p, (graphs[s.kind] ??= graphOf(p, opts.profile, s.kind)), s, opts),
  );
  fillLedTypes(p, opts, all);
  const bad = separationEdges(p, all);
  if (bad.size)
    for (const c of all)
      if (isLowVoltageCable(c.kind) && c.edgeIds.some((e) => bad.has(e)))
        c.findings.push('separationMissing');
  return all;
}

/** Kabel jednoho prvku (silový nebo sběrnicový); null = prvek takový kabel nemá. */
export function routeCable(
  p: Project,
  opts: RoutingOptions,
  deviceId: Id,
  kind: CableKind,
  port = 0,
): RoutedCable | null {
  const spec = cableSpecs(p, opts.itemOf).find(
    (s) => s.deviceId === deviceId && s.kind === kind && s.port === port,
  );
  return spec ? routeSpec(p, graphOf(p, opts.profile, kind), spec, opts) : null;
}
