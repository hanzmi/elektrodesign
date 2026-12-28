import type { Id, Project, Wall } from '@ed/core';
import { pointInPolygon } from './polygon';
import { resolveDevice } from './devices';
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

/** Kolik mm od líce stěny směrem do místnosti se zjišťuje, kam prvek patří. */
const PROBE_MM = 50;
/** Místnost prvků podle polohy a strany stěny; mimo místnost null. */
export function deviceRoomIds(p: Project, ids: Iterable<Id>): Map<Id, Id | null> {
  const floors = new Map<Id, ReturnType<typeof resolveFloorRooms>['rooms']>();
  const out = new Map<Id, Id | null>();
  for (const id of ids) {
    const d = p.devices[id];
    if (!d) continue;
    let rooms = floors.get(d.floorId);
    if (!rooms) floors.set(d.floorId, (rooms = resolveFloorRooms(p, d.floorId).rooms));
    const pose = resolveDevice(p, d)?.pose ?? { x: 0, y: 0, rotationDeg: 0 };
    const rad = (pose.rotationDeg * Math.PI) / 180;
    const probe = {
      x: pose.x + PROBE_MM * Math.cos(rad),
      y: pose.y + PROBE_MM * Math.sin(rad),
    };
    out.set(id, rooms.find((r) => r.polygon && pointInPolygon(probe, r.polygon))?.id ?? null);
  }
  return out;
}
