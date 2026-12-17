import { type Id, type PathPoint, type Project, effectiveRouteNodes } from '@ed/core';
import { type Vec2, distance, floorWallCrossings, segmentIntersection } from '@ed/geometry';
import { terminalLabel, traceToPanel } from '../connections';
import { type SocketCircuit, isSocket230, socketCircuits } from './auto-route';
import { type RoutedCable, type RoutingOptions, routeAll } from './route';

/** Přehled tras a materiálu zásuvkových obvodů (čistá funkce modelu, platí i po ručních úpravách). */
export interface CircuitRoute {
  label: string;
  circuit: SocketCircuit;
  cables: RoutedCable[];
  /** Geometrická délka tras obvodu v půdorysu (společný úsek jednou), mm. */
  routeMm: number;
  /** Potřebný kabel včetně svislic a rezerv, mm. */
  cableMm: number;
  /** Z toho svislé úseky. */
  verticalMm: number;
  /** Z toho přívody k zásuvkám: svislice a kolmá odbočka od koridoru. */
  dropMm: number;
  reserveMm: number;
  penetrations: number;
  /** Kabely bez trasy (délka v součtu chybí). */
  missing: number;
}

export interface RouteSegment {
  edgeId: Id;
  floorId: Id;
  a: Vec2;
  b: Vec2;
  lenMm: number;
  circuits: string[];
}

export interface RouteCrossing extends Vec2 {
  floorId: Id;
  circuits: [string, string];
}

export interface CircuitRoutes {
  circuits: CircuitRoute[];
  segments: RouteSegment[];
  crossings: RouteCrossing[];
  totals: {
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
    if (e.laying === 'floorConduit') {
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
  const circuits = socketCircuits(p, opts).circuits.map((circuit): CircuitRoute => {
    const own = cables.filter((x) => x.kind === 'power' && circuit.devices.has(x.deviceId));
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
      row.routeMm += i.lenMm;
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
      if (isSocket230(p, opts, x.deviceId)) row.dropMm += dropMm(x.points);
      // u průběžného obvodu je zásuvka i na druhém konci
      if (!x.toPanel && isSocket230(p, opts, x.toDeviceId))
        row.dropMm += dropMm([...x.points].reverse());
      const t = types.get(x.cableType ?? '') ?? { cableType: x.cableType, lengthMm: 0 };
      t.lengthMm += x.lengthMm;
      types.set(x.cableType ?? '', t);
    }
    return row;
  });
  const segments = [...onEdge.entries()]
    .map(([edgeId, set]): RouteSegment => {
      const { a, b, floorId, lenMm } = info.get(edgeId)!;
      return { edgeId, floorId, a, b, lenMm, circuits: [...set] };
    })
    .sort((x, y) => x.edgeId.localeCompare(y.edgeId));

  return {
    circuits,
    segments,
    crossings: crossingsOf(p, circuits, cables),
    totals: {
      routeMm: segments.reduce((n, s) => n + s.lenMm, 0),
      cableMm: circuits.reduce((n, r) => n + r.cableMm, 0),
      penetrations: segments.reduce((n, s) => n + info.get(s.edgeId)!.walls, 0),
      byType: [...types.values()].sort((a, b) =>
        (a.cableType ?? '~').localeCompare(b.cableType ?? '~', 'cs', { numeric: true }),
      ),
    },
  };
}

/** Křížení zásuvkových obvodů mezi sebou a s ostatními kabely v téže rovině. */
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
    const t =
      c.kind === 'power' || c.kind === 'signal' ? traceToPanel(p, c.deviceId).terminal : null;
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
