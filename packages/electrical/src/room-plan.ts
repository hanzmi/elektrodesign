import { isPipe } from '@ed/core';
import type { Id, Project, Point, RoomType, ProtectionZone } from '@ed/core';
import {
  applies,
  groupFor,
  hitsZone,
  distance,
  interiorPoint,
  lerp,
  pointInPolygon,
  projectOnSegment,
  resolveDevice,
  resolveFloorRooms,
  resolvePlacement,
  segmentIntersection,
  type PlaceDevicePayload,
} from '@ed/geometry';
import { proposeDevicePlacement } from './placement';
import type { RoutingOptions } from './routing/route';

// Orientační šablony pro náhled. Nejde o normové počty ani odstupy.
const sockets: Partial<Record<RoomType, number>> = {
  room: 2,
  bedroom: 3,
  'living-kitchen': 4,
  kitchen: 3,
  hall: 1,
  storage: 1,
  technical: 2,
  garage: 2,
  other: 2,
};
function sides(poly: Point[]) {
  let start = 0;
  return poly.map((a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    const len = distance(a, b);
    const edge = { a, b, start, len };
    start += len;
    return edge;
  });
}

/** Nejkratší souvislá část obvodu obsahující průměty přípojných bodů. */
export function perimeterPath(poly: Point[], anchors: Point[], zones: ProtectionZone[] = []) {
  const edges = sides(poly);
  const empty = { points: [] as Point[], lengthMm: 0, blocked: false };
  if (edges.length < 3 || anchors.length < 2) return empty;
  const total = edges.reduce((n, e) => n + e.len, 0);
  const stops = anchors
    .map((pt) => {
      let best = Infinity,
        s = 0;
      for (const e of edges) {
        const pr = projectOnSegment(pt, e.a, e.b);
        if (pr.distance < best) {
          best = pr.distance;
          s = e.start + pr.t * e.len;
        }
      }
      return s;
    })
    .sort((a, b) => a - b);
  // Zkusíme postupně vynechat jednotlivé mezery mezi průměty. Nejdelší mezera
  // dává nejkratší trasu, ochranná zóna ale může vynutit druhou stranu místnosti.
  const paths = stops
    .map((start, i) => ({ start, end: i === 0 ? stops.at(-1)! : total + stops[i - 1]! }))
    .sort((a, b) => a.end - a.start - (b.end - b.start));
  for (const { start, end } of paths) {
    if (end - start < 1) return empty;
    const points: Point[] = [];
    for (const shift of [0, total]) {
      for (const e of edges) {
        const from = e.start + shift;
        if (e.len < 1 || from > end || from + e.len < start) continue;
        for (const s of [Math.max(from, start), Math.min(from + e.len, end)]) {
          const pt = lerp(e.a, e.b, (s - from) / e.len);
          if (!points.length || distance(points.at(-1)!, pt) >= 1) points.push(pt);
        }
      }
    }
    const lengthMm = points.slice(1).reduce((sum, pt, i) => sum + distance(points[i]!, pt), 0);
    if (!points.some((pt, i) => zones.some((z) => hitsZone(z, pt, points[i + 1] ?? pt))))
      return { points, lengthMm, blocked: false };
  }
  return { ...empty, blocked: true };
}

interface Suggestion {
  code: string;
  point: Point;
  payload: PlaceDevicePayload;
}
export function roomPlan(p: Project, id: Id, opts: RoutingOptions) {
  const room = p.rooms[id];
  if (!room || room.locked || room.boundary.kind !== 'auto') return null;
  const count = sockets[room.type];
  if (count === undefined) return null;
  const { floorId } = room;
  const polygon = resolveFloorRooms(p, floorId).rooms.find((r) => r.id === id)?.polygon;
  if (!polygon || polygon.length < 3) return null;
  const center = interiorPoint(polygon);
  if (!center) return null;
  const edges = sides(polygon);
  const inside = (pt: Point) =>
    pointInPolygon(pt, polygon) || edges.some((e) => projectOnSegment(pt, e.a, e.b).distance < 1);
  const equipment = Object.values(p.equipment).filter((e) => e.floorId === floorId);
  const zones = Object.values(p.protectionZones).filter((z) => z.floorId === floorId);
  const existing: Point[] = [];
  const categories: string[] = [];
  for (const d of Object.values(p.devices)) {
    if (d.floorId !== floorId) continue;
    const pose = resolveDevice(p, d)?.pose;
    if (!pose || !inside(pose)) continue;
    existing.push(pose);
    categories.push(opts.itemOf(d.catalogCode)?.category ?? '');
  }
  const hasRoute = Object.values(p.routeEdges).some((e) => {
    if (isPipe(p.routes[e.routeId]!.discipline)) return false;
    const a = p.routeNodes[e.a],
      b = p.routeNodes[e.b];
    if (!a || !b || a.floorId !== floorId || b.floorId !== floorId) return false;
    return (
      inside(a) || inside(b) || edges.some((side) => segmentIntersection(a, b, side.a, side.b))
    );
  });
  const devices: Suggestion[] = [];
  const openings = Object.values(p.openings);
  const slots = edges
    .filter((e) => e.len >= 500)
    .sort((a, b) => b.len - a.len)
    .flatMap((e) =>
      [0.5, 0.25, 0.75, 0.1, 0.9]
        .filter((f) => Math.min(f, 1 - f) * e.len >= 150)
        .map((f) => lerp(e.a, e.b, f)),
    );
  let missing = 0;
  for (const [code, target] of [
    ['GEN-SV-STROP', 1],
    ['GEN-SP-1', 1],
    ['GEN-ZAS-1', count],
  ] as const) {
    const item = opts.itemOf(code);
    if (!item) {
      missing += target;
      continue;
    }
    const needed = target - categories.filter((c) => c === item.category).length;
    for (let i = 0; i < needed; i++) {
      let best: Suggestion | null = null,
        score = -Infinity;
      for (const pt of item.mounting === 'ceiling' ? [center] : slots) {
        const result = proposeDevicePlacement(p, floorId, item, pt, 2, {
          profile: opts.profile,
          snapMm: 150,
        });
        if (!result.ok) continue;
        const pl = result.placement;
        const point = resolvePlacement(p, pl);
        if (
          !point ||
          !inside(point) ||
          (item.mounting === 'wall' &&
            equipment.some(
              (e) =>
                point.x >= e.x &&
                point.x <= e.x + e.widthMm &&
                point.y >= e.y &&
                point.y <= e.y + e.heightMm,
            )) ||
          zones.some(
            (z) =>
              applies(z, groupFor(item.category)) &&
              hitsZone(
                z,
                point,
                point,
                item.mounting === 'ceiling' ? p.floors[floorId]?.clearHeightMm : result.heightMm,
              ),
          )
        )
          continue;
        let door = Infinity;
        if (pl.kind === 'wall') {
          const onWall = openings.filter((o) => o.wallId === pl.wallId);
          const gap = (o: (typeof openings)[number]) =>
            Math.abs(pl.offsetMm - o.offsetMm) - o.widthMm / 2;
          if (onWall.some((o) => gap(o) < 100)) continue;
          for (const o of onWall) if (o.kind === 'door') door = Math.min(door, gap(o));
        }
        const clearance = Math.min(
          ...existing.map((q) => distance(q, point)),
          ...devices.map((d) => distance(d.point, point)),
        );
        if (clearance < 200) continue;
        const rank =
          item.category === 'switch' && Number.isFinite(door)
            ? 1e7 - door
            : Math.min(clearance, 1e6);
        if (rank > score) {
          score = rank;
          best = {
            code,
            point,
            payload: {
              floorId,
              catalogCode: code,
              placement: pl,
              mounting: result.mounting,
              heightMm: result.heightMm,
              origin: 'auto',
            },
          };
        }
      }
      if (best) devices.push(best);
      else missing++;
    }
  }
  return { polygon, devices, existing, hasRoute, missing, zones };
}
