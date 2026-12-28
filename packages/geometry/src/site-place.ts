import type { Id, Project, Wall } from '@ed/core';
import { pointInPolygon } from './polygon';
import { resolveFloorRooms } from './resolve';
import { projectOnSegment } from './segment';
import { type Vec2, distance } from './vec2';

export interface PlanPlace {
  floorId: Id;
  roomId: Id | null;
  wallId: Id | null;
  point: Vec2;
}
/** Místo v půdorysu: místnost, ve které bod leží, a nejbližší stěna do `reachMm` od jejího líce. */
export function placeAt(p: Project, floorId: Id, point: Vec2, reachMm = 300): PlanPlace {
  const { rooms } = resolveFloorRooms(p, floorId);
  let wall: Wall | null = null;
  let best = Infinity;
  for (const w of Object.values(p.walls)) {
    if (w.floorId !== floorId) continue;
    const a = p.wallNodes[w.startNode]!;
    const b = p.wallNodes[w.endNode]!;
    const gap = distance(point, projectOnSegment(point, a, b).point) - w.thicknessMm / 2;
    if (gap <= reachMm && gap < best) [wall, best] = [w, gap];
  }
  return {
    floorId,
    roomId: rooms.find((r) => r.polygon && pointInPolygon(point, r.polygon))?.id ?? null,
    wallId: wall?.id ?? null,
    point: { x: Math.round(point.x), y: Math.round(point.y) },
  };
}
