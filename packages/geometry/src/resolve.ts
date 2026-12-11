import { interiorPoint } from './interior';
import type { Id, Project } from '@ed/core';
import { floorWalls } from './plan';
import { areaM2, pointInPolygon } from './polygon';
import { type DetectedRoom, detectRooms, roomAt } from './rooms';
import type { Vec2 } from './vec2';

export interface ResolvedRoom {
  id: Id;
  polygon: Vec2[] | null;
  areaM2: number | null;
}

/** Polygony a plochy místností podlaží (automatické ze stěn, ruční z uloženého polygonu). */
export function resolveFloorRooms(
  project: Project,
  floorId: Id,
): { rooms: ResolvedRoom[]; detected: DetectedRoom[]; outlines: Vec2[][] } {
  const { rooms: detected, outlines } = detectRooms(floorWalls(project, floorId));
  const rooms = Object.values(project.rooms)
    .filter((r) => r.floorId === floorId)
    .map((r): ResolvedRoom => {
      if (r.boundary.kind === 'manual') {
        return { id: r.id, polygon: r.boundary.polygon, areaM2: areaM2(r.boundary.polygon) };
      }
      const hit = roomAt(detected, r.boundary.seed);
      return { id: r.id, polygon: hit?.clearPolygon ?? null, areaM2: hit?.areaM2 ?? null };
    });
  return { rooms, detected, outlines };
}

/** Uzavřené plochy bez místnosti. Stejné pravidlo jako při vložení kliknutím. */
export function roomCandidates(p: Project, floorId: Id) {
  const { rooms, detected } = resolveFloorRooms(p, floorId);
  const taken = rooms.flatMap((r) => (r.polygon ? (interiorPoint(r.polygon) ?? []) : []));
  return detected.flatMap((area) => {
    const seed = interiorPoint(area.clearPolygon);
    if (!seed || taken.some((pt) => pointInPolygon(pt, area.axisPolygon))) return [];
    return [{ seed, area: area.areaM2 }];
  });
}
