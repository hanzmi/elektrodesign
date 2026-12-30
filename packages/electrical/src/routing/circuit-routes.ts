import { type Id, type PathPoint, type Project, effectiveRouteNodes } from '@ed/core';
import { type Vec2, distance, floorWallCrossings, segmentIntersection } from '@ed/geometry';
import { terminalLabel, cableTerminal } from '../connections';
import { type RoutedCircuit, isAutoRouted, rackCircuit, routedCircuits } from './auto-route';
import { type RoutedCable, type RoutingOptions, routeAll } from './route';

/** Přehled tras a materiálu navržených obvodů (čistá funkce modelu, platí i po ručních úpravách). */
export interface CircuitRoute {
  label: string;
  circuit:
    | RoutedCircuit
    | { key: string; label: string; lineId: Id; outlets: Id[] }
    | { key: string; label: string; rackId: Id; outlets: Id[] };
  cables: RoutedCable[];
  /** Geometrická délka tras obvodu v půdorysu (společný úsek jednou), mm. */
  routeMm: number;
  /** Potřebný kabel včetně svislic a rezerv, mm. */
  cableMm: number;
  /** Z toho svislé úseky. */
  verticalMm: number;
  /** Z toho přívody k prvkům: svislice a kolmá odbočka od koridoru. */
  dropMm: number;
  reserveMm: number;
  penetrations: number;
  /** Kabely bez trasy (délka v součtu chybí). */
  missing: number;
}

/** Rovný kus vedení (i odbočka k prvku), kudy vede stejná skupina obvodů. */
export interface RouteSegment {
  floorId: Id;
  a: Vec2;
  b: Vec2;
  lenMm: number;
  circuits: string[];
}

/** Koridor = úsek trasy, kterým vedou kabely navržených obvodů. */
export interface RouteCorridor extends RouteSegment {
  edgeId: Id;
}

export interface RouteCrossing extends Vec2 {
  floorId: Id;
  circuits: [string, string];
}

export interface CircuitRoutes {
  circuits: CircuitRoute[];
  segments: RouteSegment[];
  corridors: RouteCorridor[];
  crossings: RouteCrossing[];
  totals: {
    /** Počet koridorů: lomená čára mezi konci a rozvětvením je jeden. */
    corridors: number;
    /** Délka koridorů bez odboček k prvkům. */
    corridorMm: number;
    routeMm: number;
    cableMm: number;
    penetrations: number;
    byType: { cableType: string | null; lengthMm: number }[];
  };
}

/** Vodiče ve výškách lišících se víc se nekříží v jedné rovině, mm. */
const PLANE_MM = 50;

interface Run {
  key: string;
  floorId: Id;
  a: Vec2;
  b: Vec2;
  z: number;
}

/** Vodorovné úseky kabelu; body na přímce se sloučí, aby průjezd uzlem byl jeden úsek. */
function runsOf(points: readonly PathPoint[], key: string): Run[] {
  const out: Run[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (a.floorId !== b.floorId || Math.abs(a.zMm - b.zMm) > 1 || distance(a, b) < 1) continue;
    const last = out.at(-1);
    if (last && last.floorId === a.floorId && distance(last.b, a) < 1) {
      const u = { x: last.b.x - last.a.x, y: last.b.y - last.a.y };
      const v = { x: b.x - a.x, y: b.y - a.y };
      const size = Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y);
      if (Math.abs(u.x * v.y - u.y * v.x) / size < 0.02 && u.x * v.x + u.y * v.y > 0) {
        last.b = { x: b.x, y: b.y };
        continue;
      }
    }
    out.push({ key, floorId: a.floorId, a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y }, z: a.zMm });
  }
  return out;
}

function verticalMm(p: Project, points: readonly PathPoint[]): number {
  const abs = (v: PathPoint) => (p.floors[v.floorId]?.elevationMm ?? 0) + v.zMm;
  let n = 0;
  for (let i = 0; i + 1 < points.length; i++) n += Math.abs(abs(points[i]!) - abs(points[i + 1]!));
  return n;
}

/** Svislice a první rovný úsek od konce kabelu (kolmá odbočka ke koridoru). */
function dropMm(points: readonly PathPoint[]): number {
  let n = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (a.floorId !== b.floorId || distance(a, b) >= 1) break;
    n += Math.abs(a.zMm - b.zMm);
  }
  const run = runsOf(points, '')[0];
  return n + (run && distance(run.a, points[0]!) < 1 ? distance(run.a, run.b) : 0);
}

export function circuitRoutes(
  p: Project,
  opts: RoutingOptions,
  cables: readonly RoutedCable[] = routeAll(p, opts),
): CircuitRoutes {
  const nodes = effectiveRouteNodes(p);
  const counters = new Map<Id, ReturnType<typeof floorWallCrossings>>();
  const info = new Map<Id, { a: Vec2; b: Vec2; floorId: Id; lenMm: number; walls: number }>();
  const onEdge = new Map<Id, Set<string>>();
  const edge = (id: Id) => {
    const hit = info.get(id);
    if (hit) return hit;
    const e = p.routeEdges[id];
    const a = e ? nodes[e.a] : undefined;
    const b = e ? nodes[e.b] : undefined;
    // svislé napojení a stoupačky v půdorysu délku nemají
    if (!e || !a || !b || a.floorId !== b.floorId || distance(a, b) < 1) return null;
    let walls = 0;
    if (e.laying === 'floorConduit' || e.laying === 'ceilingConduit') {
      if (!counters.has(a.floorId)) counters.set(a.floorId, floorWallCrossings(p, a.floorId));
      walls = counters.get(a.floorId)!(a, b);
    }
    const made = {
      a: { x: a.x, y: a.y },
      b: { x: b.x, y: b.y },
      floorId: a.floorId,
      lenMm: distance(a, b),
      walls,
    };
    info.set(id, made);
    return made;
  };

  const types = new Map<string, { cableType: string | null; lengthMm: number }>();
  const groups: CircuitRoute['circuit'][] = routedCircuits(p, opts).circuits;
  for (const line of Object.values(p.busLines)) {
    const outlets = cables
      .filter((c) => c.kind === 'bus' && c.lineId === line.id)
      .map((c) => c.deviceId);
    if (outlets.length)
      groups.push({
        key: 'bus:' + line.id,
        lineId: line.id,
        label: 'KNX ' + line.area + '.' + line.line,
        outlets,
      });
  }
  const toRack = (x: RoutedCable, deviceId: Id | undefined) =>
    (x.kind === 'data' || x.kind === 'coax') && x.toDeviceId === deviceId;
  for (const rack of Object.values(p.racks)) {
    const outlets = cables.filter((c) => toRack(c, rack.deviceId)).map((c) => c.deviceId);
    if (outlets.length)
      groups.push({ ...rackCircuit(rack), rackId: rack.id, outlets: [...new Set(outlets)] });
  }
  const circuits = groups.map((circuit): CircuitRoute => {
    const own =
      'lineId' in circuit
        ? cables.filter((x) => x.kind === 'bus' && x.lineId === circuit.lineId)
        : 'rackId' in circuit
          ? cables.filter((x) => toRack(x, p.racks[circuit.rackId]?.deviceId))
          : cables.filter(
              (x) => (x.kind === 'power' || x.kind === 'signal') && circuit.devices.has(x.deviceId),
            );
    const row: CircuitRoute = {
      label: circuit.label,
      circuit,
      cables: own,
      routeMm: 0,
      cableMm: 0,
      verticalMm: 0,
      dropMm: 0,
      reserveMm: 0,
      penetrations: 0,
      missing: 0,
    };
    for (const id of new Set(own.flatMap((x) => x.edgeIds))) {
      const i = edge(id);
      if (!i) continue;
      onEdge.set(id, (onEdge.get(id) ?? new Set<string>()).add(circuit.label));
      row.penetrations += i.walls;
    }
    for (const x of own) {
      if (x.lengthMm === null) {
        row.missing += 1;
        continue;
      }
      row.cableMm += x.lengthMm;
      row.reserveMm += x.reserveMm;
      row.verticalMm += verticalMm(p, x.points);
      if (x.kind !== 'power' || isAutoRouted(p, opts, x.deviceId)) row.dropMm += dropMm(x.points);
      // u průběžného obvodu je prvek i na druhém konci
      if (!x.toPanel && (x.kind === 'bus' || isAutoRouted(p, opts, x.toDeviceId)))
        row.dropMm += dropMm([...x.points].reverse());
      const t = types.get(x.cableType ?? '') ?? { cableType: x.cableType, lengthMm: 0 };
      t.lengthMm += x.lengthMm;
      types.set(x.cableType ?? '', t);
    }
    return row;
  });
  const segments = segmentsOf(circuits);
  for (const c of circuits)
    c.routeMm = segments.reduce((n, s) => n + (s.circuits.includes(c.label) ? s.lenMm : 0), 0);
  const corridors = [...onEdge.entries()]
    .map(([edgeId, set]): RouteCorridor => {
      const { a, b, floorId, lenMm } = info.get(edgeId)!;
      return { edgeId, floorId, a, b, lenMm, circuits: [...set] };
    })
    .sort((x, y) => x.edgeId.localeCompare(y.edgeId));

  return {
    circuits,
    segments,
    corridors,
    crossings: crossingsOf(p, circuits, cables),
    totals: {
      corridors: chains(
        p,
        corridors.map((c) => c.edgeId),
      ),
      corridorMm: corridors.reduce((n, s) => n + s.lenMm, 0),
      routeMm: segments.reduce((n, s) => n + s.lenMm, 0),
      cableMm: circuits.reduce((n, r) => n + r.cableMm, 0),
      penetrations: corridors.reduce((n, s) => n + info.get(s.edgeId)!.walls, 0),
      byType: [...types.values()].sort((a, b) =>
        (a.cableType ?? '~').localeCompare(b.cableType ?? '~', 'cs', { numeric: true }),
      ),
    },
  };
}

/** Počet lomených čar, na které se úseky rozpadnou v rozvětveních. */
function chains(p: Project, edges: readonly Id[]): number {
  const degree = new Map<Id, number>();
  for (const id of edges)
    for (const n of [p.routeEdges[id]!.a, p.routeEdges[id]!.b])
      degree.set(n, (degree.get(n) ?? 0) + 1);
  // každý ohyb spojí dva úseky do jednoho koridoru (uzavřený okruh je jeden)
  return Math.max(
    edges.length - [...degree.values()].filter((d) => d === 2).length,
    edges.length ? 1 : 0,
  );
}

/**
 * Vodorovné vedení obvodů bez dvojího počítání: souběžné kabely na jedné přímce se sloučí a rozdělí
 * jen tam, kde se mění skupina obvodů. Kabely vedené uživatelem volně mimo trasy sem nepatří.
 */
function segmentsOf(circuits: readonly CircuitRoute[]): RouteSegment[] {
  interface Line {
    floorId: Id;
    o: Vec2;
    u: Vec2;
    z: number;
    parts: { from: number; to: number; label: string }[];
  }
  const lines: Line[] = [];
  for (const c of circuits)
    for (const x of c.cables) {
      const routed = x.status === 'route' || x.status === 'frozen';
      // dva body = propojka uvnitř rámečku
      if (!routed || (!x.edgeIds.length && x.points.length < 3)) continue;
      for (const r of runsOf(x.points, c.label)) {
        const len = distance(r.a, r.b);
        const u = { x: (r.b.x - r.a.x) / len, y: (r.b.y - r.a.y) / len };
        const off = (l: Line, v: Vec2) => Math.abs((v.x - l.o.x) * l.u.y - (v.y - l.o.y) * l.u.x);
        let l = lines.find(
          (k) =>
            k.floorId === r.floorId &&
            Math.abs(k.z - r.z) < 1 &&
            off(k, r.a) < 1 &&
            off(k, r.b) < 1,
        );
        if (!l) lines.push((l = { floorId: r.floorId, o: r.a, u, z: r.z, parts: [] }));
        const { o, u: w } = l;
        const at = (v: Vec2) => (v.x - o.x) * w.x + (v.y - o.y) * w.y;
        const [s, t] = [at(r.a), at(r.b)];
        l.parts.push({ from: Math.min(s, t), to: Math.max(s, t), label: c.label });
      }
    }
  const order = circuits.map((c) => c.label);
  const out: RouteSegment[] = [];
  for (const l of lines) {
    const stops = [...new Set(l.parts.flatMap((x) => [x.from, x.to]))].sort((a, b) => a - b);
    const point = (t: number) => ({ x: l.o.x + l.u.x * t, y: l.o.y + l.u.y * t });
    let last: (RouteSegment & { to: number }) | null = null;
    for (let i = 0; i + 1 < stops.length; i++) {
      const from = stops[i]!;
      const to = stops[i + 1]!;
      if (to - from < 0.5) continue;
      const mid = (from + to) / 2;
      const on = new Set(l.parts.filter((x) => x.from < mid && x.to > mid).map((x) => x.label));
      if (!on.size) continue;
      const labels = order.filter((x) => on.has(x));
      if (last && from - last.to < 1 && last.circuits.join() === labels.join()) {
        last.b = point(to);
        last.lenMm += to - last.to;
        last.to = to;
        continue;
      }
      last = {
        floorId: l.floorId,
        a: point(from),
        b: point(to),
        lenMm: to - from,
        circuits: labels,
        to,
      };
      out.push(last);
    }
  }
  return out.map(({ floorId, a, b, lenMm, circuits: list }) => ({
    floorId,
    a,
    b,
    lenMm,
    circuits: list,
  }));
}

/** Křížení navržených obvodů mezi sebou a s ostatními kabely v téže rovině. */
function crossingsOf(
  p: Project,
  circuits: readonly CircuitRoute[],
  cables: readonly RoutedCable[],
): RouteCrossing[] {
  const socket = new Map<RoutedCable, string>();
  for (const r of circuits) for (const c of r.cables) socket.set(c, r.label);
  const keyOf = (c: RoutedCable): string => {
    const own = socket.get(c);
    if (own !== undefined) return own;
    const line = c.lineId ? p.busLines[c.lineId] : undefined;
    if (line) return `KNX ${line.area}.${line.line}`;
    const t = c.kind === 'power' || c.kind === 'signal' ? cableTerminal(p, c.deviceId) : null;
    return t ? terminalLabel(p, t) : (c.cableType ?? c.kind);
  };
  const mine: Run[] = [];
  const all: Run[] = [];
  for (const c of cables) {
    if (c.status === 'noRoute') continue;
    const runs = runsOf(c.points, keyOf(c));
    all.push(...runs);
    if (socket.has(c)) mine.push(...runs);
  }
  const found = new Map<string, RouteCrossing>();
  for (const x of mine)
    for (const y of all) {
      if (x.key === y.key || x.floorId !== y.floorId || Math.abs(x.z - y.z) > PLANE_MM) continue;
      const h = segmentIntersection(x.a, x.b, y.a, y.b);
      // odbočení a ohyb na konci úseku není křížení
      if (!h || [x.a, x.b, y.a, y.b].some((v) => distance(v, h.point) < 5)) continue;
      const pair = [x.key, y.key].sort() as [string, string];
      const at = { x: Math.round(h.point.x), y: Math.round(h.point.y) };
      found.set(`${x.floorId}|${at.x}|${at.y}|${pair.join('|')}`, {
        ...at,
        floorId: x.floorId,
        circuits: pair,
      });
    }
  return [...found.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v);
}
