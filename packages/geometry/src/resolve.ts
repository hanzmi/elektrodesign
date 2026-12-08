import type { Id, Project } from '@ed/core';
import { floorWalls } from './plan';
import { areaM2 } from './polygon';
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
