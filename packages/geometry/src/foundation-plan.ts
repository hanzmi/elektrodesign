import { type Id, type Project, type Point, effectiveRouteNodes } from '@ed/core';
import { applyPlacement } from './calibration';
import { foundationTakeoff } from './foundation';
import { interiorPoint } from './interior';
import { wallOutlines } from './outline';
import { floorWalls } from './plan';
import { pointInPolygon } from './polygon';
import { resolveFloorRooms } from './resolve';
import { projectOnSegment } from './segment';

export interface FoundationLevel {
  id: string;
  kind: 'floor' | 'slab' | 'layers' | 'services' | 'strips';
  floorId: Id;
  name: string;
  elevationMm: number | null;
}

/** Pracovní pohledy sdílejí nejnižší podlaží. Nic do projektu nepřidávají. */
export function foundationLevels(p: Project): FoundationLevel[] {
  const t = foundationTakeoff(p);
  const floorId = t.floorId;
  if (!floorId) return [];
  const levels: FoundationLevel[] = p.floorOrder
    .flatMap((id) => p.floors[id] ?? [])
    .sort((a, b) => b.elevationMm - a.elevationMm)
    .map((f) => ({
      id: f.id,
      kind: 'floor',
      floorId: f.id,
      name: f.name,
      elevationMm: f.elevationMm,
    }));
  levels.push(
    { id: 'slab', kind: 'slab', floorId, name: 'Základová deska', elevationMm: t.slab?.z1 ?? null },
    {
      id: 'layers',
      kind: 'layers',
      floorId,
      name: 'Pod deskou',
      elevationMm: t.layers[0]?.z1 ?? null,
    },
    { id: 'services', kind: 'services', floorId, name: 'Instalace', elevationMm: null },
    {
      id: 'strips',
      kind: 'strips',
      floorId,
      name: 'Základové pasy',
      elevationMm: t.pieces.length ? Math.max(...t.pieces.map((x) => x.z1)) : null,
    },
  );
  return levels;
}

/** Všechny půdorysy používají stejné projektové souřadnice v mm. */
export function foundationPlan(p: Project) {
  const t = foundationTakeoff(p);
  const levels = foundationLevels(p);
  const floors = levels
    .filter((l) => l.kind === 'floor')
    .map(({ floorId }) => {
      const f = p.floors[floorId]!;
      const toWorld = (v: Point) => applyPlacement(v, f.placement);
      const walls = [...wallOutlines(floorWalls(p, floorId))].map(([id, outline]) => ({
        id,
        polygon: outline.map(toWorld),
      }));
      const { rooms, outlines } = resolveFloorRooms(p, floorId);
      return {
        floorId,
        walls,
        outlines: outlines.map((poly) => poly.map(toWorld)),
        rooms: rooms.flatMap((r) => {
          const room = p.rooms[r.id]!;
          if (!r.polygon) return [];
          const polygon = r.polygon.map(toWorld);
          return [
            {
              id: r.id,
              number: room.number,
              name: [room.number, room.name].filter(Boolean).join(' '),
              polygon,
              at: interiorPoint(polygon),
            },
          ];
        }),
      };
    });
  const base = t.floorId && p.floors[t.floorId];
  const polygons = base
    ? t.polygons.map((poly) => poly.map((v) => applyPlacement(v, base.placement)))
    : [];
  const pieces = t.pieces.map((x) => {
    const f = p.floors[p.walls[x.wallId]!.floorId]!;
    return { ...x, polygon: x.polygon.map((v) => applyPlacement(v, f.placement)) };
  });
  const nodes = effectiveRouteNodes(p);
  const anchor = (id: Id) => {
    const n = nodes[id],
      f = n && p.floors[n.floorId];
    return n && f
      ? { ...applyPlacement(n, f.placement), zMm: f.elevationMm + n.zMm, floorId: f.id }
      : null;
  };
  const lowerFaceMm = base
    ? base.elevationMm -
      (base.conduitLayers?.floor.thicknessMm ?? 0) -
      (p.foundation?.slab?.thicknessMm ?? 0)
    : null;
  const routes = Object.values(p.routeEdges).flatMap((edge) => {
    const r = p.routes[edge.routeId],
      a = anchor(edge.a),
      b = anchor(edge.b);
    if (lowerFaceMm === null || !r || !a || !b) return [];
    // Zobrazení přechodu není nový úsek trasy ani nové napojení.
    const below = Math.min(a.zMm, b.zMm) < lowerFaceMm;
    return [
      {
        id: edge.id,
        routeId: r.id,
        label: r.label,
        discipline: r.discipline,
        medium: r.medium ?? null,
        a,
        b,
        below,
      },
    ];
  });
  return { levels, floors, pieces, polygons, routes, lowerFaceMm };
}
export type FoundationPlan = ReturnType<typeof foundationPlan>;

/** Půdorysný zásah není důkazem kolize nebo vodivého propojení. */
export function foundationProbe(plan: FoundationPlan, at: Point, toleranceMm = 0) {
  const hit = (r: { polygon: Point[] }) => pointInPolygon(at, r.polygon);
  return {
    at,
    toleranceMm,
    floors: plan.floors.map((f) => ({
      floorId: f.floorId,
      wallIds: f.walls.filter(hit).map((x) => x.id),
      rooms: f.rooms.filter(hit).map(({ id, name }) => ({ id, name })),
    })),
    strips: plan.pieces
      .filter(hit)
      .map(({ stripId, wallId, z0, z1 }) => ({ stripId, wallId, z0, z1 })),
    insideOutline: plan.polygons.some((p) => pointInPolygon(at, p)),
    routes: plan.routes.flatMap((r) => {
      const near = projectOnSegment(at, r.a, r.b);
      if (near.distance > toleranceMm + 1e-6) return [];
      const vertical = r.a.x === r.b.x && r.a.y === r.b.y;
      return [
        {
          edgeId: r.id,
          routeId: r.routeId,
          distanceMm: near.distance,
          zMm: vertical ? null : r.a.zMm + near.t * (r.b.zMm - r.a.zMm),
          startMm: r.a.zMm,
          endMm: r.b.zMm,
        },
      ];
    }),
  };
}
