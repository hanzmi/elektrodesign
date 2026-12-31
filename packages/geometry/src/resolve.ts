import { interiorPoint } from './interior';
import type { Id, Project, Wall } from '@ed/core';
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

/** Obrys jedné místnosti; null = místnost nemá uzavřený obrys. */
export const roomPolygon = (p: Project, floorId: Id, roomId: Id): Vec2[] | null =>
  resolveFloorRooms(p, floorId).rooms.find((r) => r.id === roomId)?.polygon ?? null;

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

// Společná deska, výška čisté podlahy se může lišit po místnostech.
export function roomFloors(p: Project, floorId: Id) {
  const base = p.floors[floorId]?.conduitLayers?.floor.thicknessMm ?? 0;
  const { rooms, outlines } = resolveFloorRooms(p, floorId);
  const zones = rooms.flatMap(({ id, polygon }) => {
    const r = p.rooms[id]!;
    return polygon ? [{ id, polygon, name: r.name || r.number, mm: r.floorBuildUpMm ?? base }] : [];
  });
  function adjacent(w: Wall, offset?: number, side?: 'left' | 'right') {
    const a = p.wallNodes[w.startNode]!,
      b = p.wallNodes[w.endNode]!;
    const dx = b.x - a.x,
      dy = b.y - a.y,
      len = Math.hypot(dx, dy);
    if (!len) return [];
    const t = offset === undefined ? 0.5 : offset / len;
    return zones.filter((zone) =>
      (side ? [side === 'right' ? 1 : -1] : [-1, 1]).some((sign) => {
        const s = (sign * (w.thicknessMm / 2 + 1)) / len;
        return pointInPolygon({ x: a.x + dx * t - dy * s, y: a.y + dy * t + dx * s }, zone.polygon);
      }),
    );
  }
  function at(w: Wall, offset?: number, roomId?: Id | null) {
    const matches = adjacent(w, offset);
    return (
      matches.find((z) => z.id === roomId)?.mm ??
      matches.find((z) => z.mm === base)?.mm ??
      matches.sort((a, b) => b.mm - a.mm)[0]?.mm ??
      base
    );
  }
  return { zones, outlines, base, adjacent, at };
}
