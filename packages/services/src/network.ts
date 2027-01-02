import {
  type Id,
  type PipeMedium,
  type Project,
  type RouteEdge,
  type ServiceUnit,
  PIPE_MEDIA,
  effectiveRouteNodes,
  isPipe,
} from '@ed/core';
import { pointInPolygon, resolveFloorRooms } from '@ed/geometry';
import { isEarthingUnit } from './earthing';
import { flowM3s, isAir, portSpec, sizingGroup, unitsOf } from './units';

/** Přípojka se napojí na nejbližší uzel stejného média do této půdorysné vzdálenosti, mm. */
export const CONNECT_MM = 300;

type V3 = [number, number, number];
export type ServiceIssueCode =
  /** Trasa potrubí nemá zvolené médium. */
  | 'noMedium'
  /** Přípojka nemá v dosahu potrubí. */
  | 'portOpen'
  /** Koncový prvek nemá zadaný průtok. */
  | 'noFlow'
  /** Větev nevede od žádného zdroje. */
  | 'noSource'
  | 'moreSources'
  /** Smyčka: rozdělení průtoku z geometrie určit nejde. */
  | 'loop'
  /** Konec potrubí bez zařízení. */
  | 'deadEnd'
  /** Cirkulace nekončí na teplé vodě. */
  | 'circulationOpen'
  /** Kanalizace neklesá směrem k napojení. */
  | 'backfall'
  | 'lowSlope'
  /** Odpad zařízení je níž než potrubí. */
  | 'portBelow'
  /** Potřeba závlahové zóny je vyšší než dostupný průtok. */
  | 'zoneFlow'
  /** Jednotka má menší návrhový průtok než součet vyústek. */
  | 'unitFlow'
  /** Rychlost v potrubí je nad hodnotou projektanta. */
  | 'highVelocity';
export interface ServiceIssue {
  code: ServiceIssueCode;
  medium: PipeMedium | null;
  unitId?: Id;
  edgeId?: Id;
  routeId?: Id;
  floorId: Id;
  x: number;
  y: number;
  /** Naměřená hodnota a mez, podle druhu nálezu (%, mm, m/s, l/min nebo m³/h). */
  value?: number;
  limit?: number;
}
export interface EdgeResult {
  edgeId: Id;
  routeId: Id;
  medium: PipeMedium;
  lengthMm: number;
  /** Součtový průtok (m³/h vzduch, l/min kapaliny); null = nejde určit. */
  flow: number | null;
  /** Výpočtový průtok po zohlednění souběhu odběru; bez něj stejný jako součtový. */
  design: number | null;
  /** Uzel blíž kořeni sítě; null, když se tok z geometrie určit nedá. */
  upNode: Id | null;
  /** Rychlost výpočtového průtoku v m/s; null bez průtoku nebo vnitřního průměru. */
  velocity: number | null;
  /** Spád kanalizace ve směru toku, %; null u svislého úseku a jiných médií. */
  slopePct: number | null;
}
export interface PortResult {
  unitId: Id;
  medium: PipeMedium;
  nodeId: Id | null;
  /** Délka přípojky od uzlu k zařízení včetně svislé části, mm. */
  stubMm: number;
  /** Průtok sítě za kořenem nebo průtok koncového prvku. */
  flow: number | null;
  /** Tentýž průtok po zohlednění souběhu odběru. */
  design: number | null;
}
export type FittingKind = 'elbow' | 'tee' | 'cross' | 'reducer' | 'cap';
export interface Fitting {
  kind: FittingKind;
  medium: PipeMedium;
  /** Vnější průměry napojených trubek sestupně, mm; null = nezadaný. */
  sizes: (number | null)[];
  /** Úhel kolena, °. */
  angle: number | null;
  nodeId: Id;
  edgeId: Id;
}
/** Uzel potrubí se směry ramen; zařízení má rameno, jen když k němu vede přípojka. */
export interface Joint {
  nodeId: Id;
  medium: PipeMedium;
  arms: { edgeId: Id | null; unitId: Id | null; dir: V3 }[];
}
export interface ServiceReport {
  edges: EdgeResult[];
  ports: PortResult[];
  fittings: Fitting[];
  joints: Joint[];
  issues: ServiceIssue[];
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const size = (a: V3) => Math.hypot(a[0], a[1], a[2]);
/** O kolik stupňů se potrubí mezi dvěma rameny uzlu stočí; 0 = rovně. */
export function turnBetween(a: V3, b: V3): number {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cos = Math.max(-1, Math.min(1, dot / (size(a) * size(b) || 1)));
  return 180 - (Math.acos(cos) * 180) / Math.PI;
}
/** Odběr sítě: součet, součet čtverců odběrů se souběhem a trvalé odběry bez něj. */
interface Draw {
  q: number;
  squares: number;
  steady: number;
}
const sum = (list: (Draw | null)[]) =>
  list.reduce<Draw | null>(
    (s, v) =>
      s === null || v === null
        ? null
        : { q: s.q + v.q, squares: s.squares + v.squares, steady: s.steady + v.steady },
    { q: 0, squares: 0, steady: 0 },
  );

export function serviceReport(p: Project): ServiceReport {
  const nodes = effectiveRouteNodes(p);
  const out: ServiceReport = { edges: [], ports: [], fittings: [], joints: [], issues: [] };
  const units = unitsOf(p);
  const pos = (id: Id): V3 => {
    const n = nodes[id]!;
    return [n.x, n.y, (p.floors[n.floorId]?.elevationMm ?? 0) + n.zMm];
  };
  const place = (id: Id) => {
    const n = nodes[id]!;
    return { floorId: n.floorId, x: n.x, y: n.y };
  };
  const byMedium = new Map<PipeMedium, RouteEdge[]>();
  for (const e of Object.values(p.routeEdges)) {
    const route = p.routes[e.routeId];
    if (!route || !isPipe(route.discipline) || route.discipline === 'earthing') continue;
    if (!nodes[e.a] || !nodes[e.b]) continue;
    const medium = route.discipline === 'waste' ? 'sewage' : route.medium;
    if (medium) byMedium.set(medium, [...(byMedium.get(medium) ?? []), e]);
    else if (
      (route.discipline === 'water' || route.discipline === 'ventilation') &&
      !out.issues.some((x) => x.routeId === route.id)
    )
      out.issues.push({
        code: 'noMedium',
        medium: null,
        routeId: route.id,
        edgeId: e.id,
        ...place(e.a),
      });
  }

  // přípojky zařízení na nejbližší uzel stejného média
  const ports = units.flatMap((unit) =>
    unit.ports.map((port) => {
      const spec = portSpec(unit.kind, port.medium)!;
      const ids = new Set((byMedium.get(port.medium) ?? []).flatMap((e) => [e.a, e.b]));
      let nodeId: Id | null = null;
      let best = CONNECT_MM + 0.01;
      for (const id of [...ids].sort()) {
        const n = nodes[id]!;
        const gap = Math.hypot(n.x - unit.x, n.y - unit.y);
        if (n.floorId === unit.floorId && gap < best) [best, nodeId] = [gap, id];
      }
      const dz = nodeId && port.zMm !== null ? port.zMm - nodes[nodeId]!.zMm : 0;
      return { unit, port, spec, nodeId, stubMm: nodeId ? best + Math.abs(dz) : 0, dz };
    }),
  );
  type Port = (typeof ports)[number];
  /** Zařízení napojená přímo na sestavu z dílů. */
  const assembled = new Set(
    p.pipework?.runs.flatMap((r) =>
      r.use !== 'sewage'
        ? []
        : [r.startTarget, ...r.parts.flatMap((x) => x.marks.map((m) => m.target))].flatMap((t) =>
            t?.kind === 'unit' ? [t.id] : [],
          ),
    ),
  );
  const flows = new Map<Port, Draw | null>();
  const designOf = (d: Draw) =>
    p.serviceSettings?.waterDemand === 'root'
      ? Math.min(d.q, Math.sqrt(d.squares) + d.steady)
      : d.q;
  const at = (u: ServiceUnit) => ({ unitId: u.id, floorId: u.floorId, x: u.x, y: u.y });

  // závislé sítě napřed: závlaha určuje potřebu ventilu, teplá voda potřebu ohřívače
  const order: PipeMedium[] = ['irrigation', 'hot'];
  for (const m of PIPE_MEDIA) if (!order.includes(m)) order.push(m);
  for (const medium of order) solve(medium);

  function solve(medium: PipeMedium) {
    const edges = byMedium.get(medium) ?? [];
    const own = ports.filter((x) => x.port.medium === medium);
    const adj = new Map<Id, RouteEdge[]>();
    for (const e of edges) for (const n of [e.a, e.b]) adj.set(n, [...(adj.get(n) ?? []), e]);
    const portsAt = (n: Id) => own.filter((x) => x.nodeId === n);
    /** Potřeba koncového prvku; odvozená z navazující sítě téhož zařízení. */
    const demand = (x: Port): Draw | null => {
      if (!x.spec.auto) {
        const q = x.port.flow;
        // souběh se týká jen výtoků studené a teplé vody
        const steady = sizingGroup(medium) !== 'water';
        return q === null ? null : { q, squares: steady ? 0 : q * q, steady: steady ? q : 0 };
      }
      const next = ports.find(
        (y) =>
          y.unit === x.unit &&
          y.spec.role === 'root' &&
          y.port.medium === (x.unit.kind === 'waterHeater' ? 'hot' : 'irrigation'),
      );
      return next ? (flows.get(next) ?? null) : null;
    };
    for (const x of own) {
      // cirkulace je u ohřívače volitelná
      const joined = medium === 'sewage' && assembled.has(x.unit.id);
      if (!x.nodeId && medium !== 'circulation' && !joined)
        out.issues.push({ code: 'portOpen', medium, ...at(x.unit) });
      if (x.spec.role === 'leaf') {
        flows.set(x, demand(x));
        if (!x.spec.auto && x.port.flow === null)
          out.issues.push({ code: 'noFlow', medium, ...at(x.unit) });
      }
    }
    const seen = new Set<Id>();
    for (const start of [...adj.keys()].sort()) {
      if (seen.has(start)) continue;
      // souvislá část sítě
      const part = [start];
      seen.add(start);
      for (const n of part)
        for (const e of adj.get(n)!) {
          const m = e.a === n ? e.b : e.a;
          if (!seen.has(m)) {
            seen.add(m);
            part.push(m);
          }
        }
      const partEdges = [...new Set(part.flatMap((n) => adj.get(n)!))];
      const roots = part.flatMap(portsAt).filter((x) => x.spec.role === 'root');
      const loop = partEdges.length >= part.length;
      const [root] = roots;
      // jediná mřížka jednotky vede všechen vzduch přívodu nebo odvodu
      const grilles = part.flatMap(portsAt).filter((x) => x.spec.auto && isAir(medium));
      if (root && grilles.length === 1) {
        const inner = medium === 'outdoorAir' ? 'supplyAir' : 'extractAir';
        const main = ports.find((x) => x.unit === root.unit && x.port.medium === inner);
        flows.set(grilles[0]!, (main && flows.get(main)) ?? null);
      }
      const issue = (code: ServiceIssueCode, node = start, rest: Partial<ServiceIssue> = {}) =>
        out.issues.push({ code, medium, ...place(node), ...rest });
      if (!roots.length) issue('noSource');
      if (roots.length > 1) issue('moreSources', roots[1]!.nodeId!);
      if (loop) issue('loop');
      if (medium === 'circulation') {
        const hot = new Set((byMedium.get('hot') ?? []).flatMap((e) => [e.a, e.b]));
        const touches = part.some((n) =>
          [...hot].some((h) => h === n || size(sub(pos(h), pos(n))) < 1),
        );
        if (!touches) issue('circulationOpen');
      }
      const solved = root && roots.length === 1 && !loop;
      const flow = new Map<Id, Draw | null>();
      const upstream = new Map<Id, Id>();
      if (solved) {
        // průchod od listů ke kořeni
        const queue = [root.nodeId!];
        const parent = new Map<Id, RouteEdge>();
        const visited = new Set(queue);
        for (const n of queue)
          for (const e of adj.get(n)!) {
            const m = e.a === n ? e.b : e.a;
            if (visited.has(m)) continue;
            visited.add(m);
            parent.set(m, e);
            upstream.set(e.id, n);
            queue.push(m);
          }
        const total = new Map<Id, Draw | null>();
        for (const n of [...queue].reverse()) {
          const below = adj
            .get(n)!
            .filter((e) => parent.get(n) !== e)
            .map((e) => total.get(e.a === n ? e.b : e.a) ?? null);
          const leaves = portsAt(n)
            .filter((x) => x.spec.role === 'leaf')
            .map((x) => flows.get(x) ?? null);
          const q = medium === 'circulation' ? null : sum([...below, ...leaves]);
          total.set(n, q);
          const e = parent.get(n);
          if (e) flow.set(e.id, q);
        }
        flows.set(root, total.get(root.nodeId!) ?? null);
      }
      for (const e of partEdges.sort((a, b) => (a.id < b.id ? -1 : 1))) {
        const route = p.routes[e.routeId]!;
        const [a, b] = [pos(e.a), pos(e.b)];
        const draw = flow.get(e.id) ?? null;
        const design = draw && designOf(draw);
        const flat = Math.hypot(a[0] - b[0], a[1] - b[1]);
        let slopePct: number | null = null;
        const up = upstream.get(e.id);
        if (medium === 'sewage' && up && flat > 1) {
          // kořen je napojení na kanalizaci, voda teče k němu
          const [low, high] = up === e.a ? [a, b] : [b, a];
          slopePct = ((high[2] - low[2]) / flat) * 100;
          const limit = p.serviceSettings?.minSlopePct;
          const rest = { edgeId: e.id, value: slopePct };
          if (slopePct <= 1e-6) issue('backfall', e.a, rest);
          else if (limit && slopePct < limit - 1e-9) issue('lowSlope', e.a, { ...rest, limit });
        }
        const bore = route.boreMm;
        const velocity =
          design !== null && bore
            ? flowM3s(medium, design) / ((Math.PI / 4) * (bore / 1000) ** 2)
            : null;
        const group = sizingGroup(medium);
        const limit = group ? p.serviceSettings?.sizing?.[group]?.maxMs : undefined;
        if (velocity !== null && limit !== undefined && velocity > limit + 1e-9)
          issue('highVelocity', e.a, { edgeId: e.id, value: velocity, limit });
        out.edges.push({
          edgeId: e.id,
          routeId: route.id,
          medium,
          lengthMm: size(sub(a, b)),
          flow: draw && draw.q,
          design,
          upNode: up ?? null,
          velocity,
          slopePct,
        });
      }
      for (const n of part) fittingAt(n, medium, adj.get(n)!, portsAt(n));
    }
    if (medium === 'sewage')
      for (const x of own)
        if (x.nodeId && x.spec.role === 'leaf' && x.port.zMm !== null && x.dz < 0)
          out.issues.push({ code: 'portBelow', medium, ...at(x.unit), value: -x.dz });
    for (const x of own) {
      const draw = flows.get(x) ?? null;
      const q = draw && draw.q;
      out.ports.push({
        unitId: x.unit.id,
        medium,
        nodeId: x.nodeId,
        stubMm: x.stubMm,
        flow: q,
        design: draw && designOf(draw),
      });
      if (x.spec.role === 'root' && isAir(medium) && q && x.port.flow && q > x.port.flow + 1e-9)
        out.issues.push({
          code: 'unitFlow',
          medium,
          ...at(x.unit),
          value: q,
          limit: x.port.flow,
        });
    }
  }

  function fittingAt(n: Id, medium: PipeMedium, edges: RouteEdge[], joined: Port[]) {
    const here = pos(n);
    const arms: (Joint['arms'][number] & { size: number | null })[] = edges.map((e) => ({
      edgeId: e.id,
      unitId: null,
      dir: sub(pos(e.a === n ? e.b : e.a), here),
      size: p.routes[e.routeId]!.diameterMm ?? null,
    }));
    for (const x of joined)
      if (x.stubMm > 1) {
        const el = p.floors[x.unit.floorId]?.elevationMm ?? 0;
        const z = x.port.zMm === null ? here[2] : el + x.port.zMm;
        // přípojka jde nejdřív svisle, potom k zařízení
        const dir: V3 =
          Math.abs(z - here[2]) > 1
            ? [0, 0, z - here[2]]
            : [x.unit.x - here[0], x.unit.y - here[1], 0];
        arms.push({ edgeId: null, unitId: x.unit.id, dir, size: arms[0]!.size });
      }
    out.joints.push({
      nodeId: n,
      medium,
      arms: arms.map(({ edgeId, unitId, dir }) => ({ edgeId, unitId, dir })),
    });
    const sizes = arms.map((x) => x.size).sort((a, b) => (b ?? 0) - (a ?? 0));
    const add = (kind: FittingKind, angle: number | null = null, s = sizes) =>
      out.fittings.push({ kind, medium, sizes: s, angle, nodeId: n, edgeId: edges[0]!.id });
    if (arms.length === 1) {
      // potrubí končí přímo v zařízení, nebo je slepé
      if (joined.length) return;
      if (medium === 'circulation') return;
      add('cap');
      out.issues.push({ code: 'deadEnd', medium, ...place(n), edgeId: edges[0]!.id });
    } else if (arms.length === 2) {
      const [a, b] = [arms[0]!, arms[1]!];
      const turn = turnBetween(a.dir, b.dir);
      if (turn > 1) add('elbow', Math.round(turn), [sizes[0]!]);
      if (a.size !== b.size) add('reducer');
    } else if (arms.length === 3) add('tee');
    else add('cross');
  }

  // závlahová zóna proti dostupnému průtoku přípojky
  const inlet = ports.filter((x) => x.unit.kind === 'waterInlet' && x.port.flow !== null);
  if (inlet.length === 1)
    for (const x of ports) {
      const q =
        x.unit.kind === 'irrigationValve' && x.port.medium === 'irrigation' && flows.get(x)?.q;
      const limit = inlet[0]!.port.flow!;
      if (q && q > limit + 1e-9)
        out.issues.push({ code: 'zoneFlow', medium: 'irrigation', ...at(x.unit), value: q, limit });
    }
  return out;
}

export interface AirBalance {
  /** Součet přívodních a odvodních vyústek, m³/h; bez průtoku se nepočítají. */
  supply: number;
  extract: number;
  /** Přívod minus odvod: kladný = přetlak. */
  difference: number;
  /** Vyústky bez zadaného průtoku. */
  missing: number;
  rooms: { roomId: Id | null; supply: number; extract: number }[];
}
/** Bilance vzduchu po místnostech. Rozdíl místnosti pokrývá přetok dveřmi. */
export function airBalance(p: Project): AirBalance {
  const rooms = new Map<Id | null, { roomId: Id | null; supply: number; extract: number }>();
  const outlines = new Map(p.floorOrder.map((f) => [f, resolveFloorRooms(p, f).rooms]));
  let missing = 0;
  for (const unit of unitsOf(p)) {
    if (unit.kind !== 'supplyVent' && unit.kind !== 'extractVent') continue;
    const flow = unit.ports[0]?.flow;
    if (!flow) {
      missing += 1;
      continue;
    }
    const roomId =
      outlines.get(unit.floorId)?.find((r) => r.polygon && pointInPolygon(unit, r.polygon))?.id ??
      null;
    const row = rooms.get(roomId) ?? { roomId, supply: 0, extract: 0 };
    row[unit.kind === 'supplyVent' ? 'supply' : 'extract'] += flow;
    rooms.set(roomId, row);
  }
  const list = [...rooms.values()];
  const supply = list.reduce((s, r) => s + r.supply, 0);
  const extract = list.reduce((s, r) => s + r.extract, 0);
  return { supply, extract, difference: supply - extract, missing, rooms: list };
}

export interface ServiceQuantity {
  key: string;
  item: 'pipe' | 'fitting' | 'unit';
  medium: PipeMedium | null;
  kind: string;
  sizes: (number | null)[];
  angle: number | null;
  /** Vodič uzemnění; null = nezadaný. */
  material?: string | null;
  /** Metry potrubí, jinak kusy. */
  qty: number;
  sources: { id: Id; at: { kind: 'routeEdge' | 'unit'; id: Id }; qty: number }[];
}
/** Soupis potrubí s přípojkami, tvarovek a zařízení. */
export function serviceQuantities(p: Project, report = serviceReport(p)): ServiceQuantity[] {
  const rows = new Map<string, ServiceQuantity>();
  const add = (
    row: Omit<ServiceQuantity, 'key' | 'qty' | 'sources'>,
    source: ServiceQuantity['sources'][number],
  ) => {
    const parts = [row.medium, row.kind, row.sizes, row.angle];
    const key = JSON.stringify(row.material ? [...parts, row.material] : parts);
    const id = `${row.item}:${key}`;
    const old = rows.get(id) ?? { ...row, key, qty: 0, sources: [] };
    old.qty += source.qty;
    old.sources.push(source);
    rows.set(id, old);
  };
  const pipe = (
    medium: PipeMedium,
    size: number | undefined,
    mm: number,
    kind: 'routeEdge' | 'unit',
    id: Id,
  ) =>
    add(
      { item: 'pipe', medium, kind: 'pipe', sizes: [size ?? null], angle: null },
      { id, at: { kind, id }, qty: mm / 1000 },
    );
  // co nahradila sestava z dílů, je ve výkazu po kusech; na hranici zůstává odhad
  const detailed = new Set(p.pipework?.runs.flatMap((r) => r.replaces));
  const atNode = (n: Id) => Object.values(p.routeEdges).filter((e) => e.a === n || e.b === n);
  const covered = (n: Id) => detailed.size > 0 && atNode(n).every((e) => detailed.has(e.id));
  for (const e of report.edges.filter((x) => !detailed.has(x.edgeId)))
    pipe(e.medium, p.routes[e.routeId]!.diameterMm, e.lengthMm, 'routeEdge', e.edgeId);
  for (const x of report.ports) {
    if (!x.nodeId || x.stubMm < 1 || (x.medium === 'sewage' && covered(x.nodeId))) continue;
    const edge = report.edges.find((e) => {
      const { a, b } = p.routeEdges[e.edgeId]!;
      return e.medium === x.medium && (a === x.nodeId || b === x.nodeId);
    });
    if (edge) pipe(x.medium, p.routes[edge.routeId]!.diameterMm, x.stubMm, 'unit', x.unitId);
  }
  for (const f of report.fittings.filter((x) => !covered(x.nodeId)))
    add(
      { item: 'fitting', medium: f.medium, kind: f.kind, sizes: f.sizes, angle: f.angle },
      { id: f.nodeId, at: { kind: 'routeEdge', id: f.edgeId }, qty: 1 },
    );
  for (const u of unitsOf(p).filter((x) => !isEarthingUnit(x.kind)))
    add(
      {
        item: 'unit',
        medium: null,
        kind: u.kind,
        sizes: [],
        angle: null,
        ...(u.radiator ? { material: u.radiator } : {}),
      },
      { id: u.id, at: { kind: 'unit', id: u.id }, qty: 1 },
    );
  return [...rows.values()];
}

export interface IrrigationZone {
  unitId: Id;
  name: string;
  /** Prvky, které zónu ovládají; null = ventil nemá řízení. */
  controlDeviceId: Id | null;
  emitters: number;
  flow: number | null;
  /** Dostupný průtok přípojky; null = nezadaný nebo víc přípojek. */
  available: number | null;
}
export function irrigationZones(p: Project, report = serviceReport(p)): IrrigationZone[] {
  const inlets = unitsOf(p).filter((u) => u.kind === 'waterInlet');
  const available = inlets.length === 1 ? (inlets[0]!.ports[0]?.flow ?? null) : null;
  const edges = Object.values(p.routeEdges).filter(
    (e) => p.routes[e.routeId]?.medium === 'irrigation',
  );
  return unitsOf(p)
    .filter((u) => u.kind === 'irrigationValve')
    .map((u) => {
      const port = report.ports.find((x) => x.unitId === u.id && x.medium === 'irrigation');
      const part = new Set<Id>(port?.nodeId ? [port.nodeId] : []);
      for (const n of part)
        for (const e of edges) if (e.a === n || e.b === n) part.add(e.a === n ? e.b : e.a);
      return {
        unitId: u.id,
        name: u.name,
        controlDeviceId: u.controlDeviceId ?? null,
        emitters: report.ports.filter(
          (x) => x.unitId !== u.id && x.medium === 'irrigation' && x.nodeId && part.has(x.nodeId),
        ).length,
        flow: port?.flow ?? null,
        available,
      };
    });
}
