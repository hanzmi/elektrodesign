import {
  conduitZ,
  effectiveRouteNodes,
  type PathPoint,
  type Project,
  type RouteLaying,
} from '@ed/core';
import { floorWalls, frameFeed, projectOnSegment } from '@ed/geometry';
import type { RoutedCable } from './route';

function contains(a: PathPoint, b: PathPoint, q: PathPoint) {
  if (a.floorId !== b.floorId)
    return [a, b].some(
      (v) => v.floorId === q.floorId && Math.hypot(q.x - v.x, q.y - v.y, q.zMm - v.zMm) < 0.01,
    );
  if (a.floorId !== q.floorId) return false;
  const x = b.x - a.x,
    y = b.y - a.y,
    z = b.zMm - a.zMm;
  const t = Math.max(
    0,
    Math.min(
      1,
      ((q.x - a.x) * x + (q.y - a.y) * y + (q.zMm - a.zMm) * z) / (x * x + y * y + z * z || 1),
    ),
  );
  return Math.hypot(q.x - a.x - t * x, q.y - a.y - t * y, q.zMm - a.zMm - t * z) < 0.01;
}

/** K hraně se hlásí jen úsek ležící na použité hraně včetně výšky.
 * U přípojek mimo síť rozlišujeme odhad z geometrie a nezadaný způsob uložení. */
export function segmentResolver(p: Project) {
  const nodes = effectiveRouteNodes(p);
  const walls = new Map(p.floorOrder.map((f) => [f, floorWalls(p, f)]));
  function infer(a: PathPoint, b: PathPoint): RouteLaying | 'unknown' {
    const floor = p.floors[a.floorId];
    if (!floor || a.floorId !== b.floorId) return 'unknown';
    for (const mode of ['floorConduit', 'ceilingConduit'] as const) {
      const z = conduitZ(floor, mode);
      if (Math.abs(a.zMm - z) < 0.01 && Math.abs(b.zMm - z) < 0.01) return mode;
    }
    const wall = walls.get(a.floorId)?.find((w) =>
      [a, b].every((q) => {
        const { point } = projectOnSegment(q, w.a, w.b);
        return Math.hypot(q.x - point.x, q.y - point.y) <= p.walls[w.id]!.thicknessMm / 2 + 1;
      }),
    );
    return wall ? (p.walls[wall.id]?.type === 'drywall' ? 'drywall' : 'wallChase') : 'unknown';
  }
  return (c: RoutedCable) => {
    const segments = [];
    if (c.status === 'noRoute') return [];
    const internal =
      c.points.length === 2 && frameFeed(p, c.deviceId).id === frameFeed(p, c.toDeviceId).id;
    for (let i = 1; i < c.points.length; i++) {
      const from = c.points[i - 1]!,
        to = c.points[i]!;
      if (
        from.floorId === to.floorId &&
        Math.hypot(from.x - to.x, from.y - to.y, from.zMm - to.zMm) < 1e-6
      )
        continue;
      const id = c.edgeIds.find((id) => {
        const e = p.routeEdges[id];
        if (!e) return false;
        const a = nodes[e.a],
          b = nodes[e.b];
        return a && b && contains(a, b, from) && contains(a, b, to);
      });
      const edge = id ? p.routeEdges[id] : undefined;
      const laying = edge?.laying ?? (internal ? 'frame' : infer(from, to));
      segments.push({
        from,
        to,
        laying,
        source: edge ? 'route' : internal ? 'frame' : laying === 'unknown' ? 'unknown' : 'geometry',
        edgeId: id ?? null,
        routeId: edge?.routeId ?? null,
        route: edge ? (p.routes[edge.routeId]?.label ?? null) : null,
      });
    }
    return segments;
  };
}
