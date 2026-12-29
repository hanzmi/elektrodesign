import type { Id, Project, Wall } from '@ed/core';
import { pointInPolygon } from './polygon';
import { resolveDevice } from './devices';
import { resolveFloorRooms, roomFloors } from './resolve';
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

/** Místnost prvku podle polohy na podlaží (nejmenší polygon, který bod obsahuje). */
export function roomFinder(p: Project): (deviceId: Id) => Id | null {
  const byFloor = new Map<Id, { id: Id; polygon: { x: number; y: number }[]; area: number }[]>();
  const roomsOf = (floorId: Id) => {
    let list = byFloor.get(floorId);
    if (!list) {
      list = resolveFloorRooms(p, floorId)
        .rooms.filter((r) => r.polygon)
        .map((r) => {
          const room = p.rooms[r.id]!;
          return {
            id: room.id,
            polygon: r.polygon!,
            area: r.areaM2 ?? Infinity,
          };
        })
        .sort((a, b) => a.area - b.area);
      byFloor.set(floorId, list);
    }
    return list;
  };
  return (deviceId) => {
    const d = p.devices[deviceId];
    if (!d) return null;
    const pose = resolveDevice(p, d)?.pose;
    if (!pose) return null;
    const angle = (pose.rotationDeg * Math.PI) / 180;
    const point = pose.wallId ? { x: pose.x + Math.cos(angle), y: pose.y + Math.sin(angle) } : pose;
    return roomsOf(d.floorId).find((r) => pointInPolygon(point, r.polygon))?.id ?? null;
  };
}

/** Místnosti po obou stranách stěny (u průběžné stěny jich může být víc) nebo v místě otvoru. */
export function wallRoomIds(p: Project, wallId: Id, offsetMm?: number): Id[] {
  const w = p.walls[wallId];
  if (!w) return [];
  const { adjacent } = roomFloors(p, w.floorId);
  const a = p.wallNodes[w.startNode]!;
  const b = p.wallNodes[w.endNode]!;
  const length = distance(a, b);
  const at =
    offsetMm === undefined ? [0.05, 0.25, 0.5, 0.75, 0.95].map((k) => k * length) : [offsetMm];
  return [...new Set(at.flatMap((o) => adjacent(w, o).map((r) => r.id)))];
}

export interface LayerLevels {
  floorMm: number;
  ceilingMm: number;
}
/** Výšky a skladby, které platí u objektu: podlaží a odchylky přilehlých místností. */
export function levelsAt(p: Project, floorId: Id, roomIds: readonly Id[]) {
  const layers = p.floors[floorId]?.conduitLayers;
  const floor: LayerLevels = {
    floorMm: layers?.floor.thicknessMm ?? 0,
    ceilingMm: layers?.ceiling.thicknessMm ?? 0,
  };
  return {
    floor: { ...floor, clearHeightMm: p.floors[floorId]?.clearHeightMm ?? null },
    rooms: roomIds.flatMap((id) => {
      const r = p.rooms[id];
      if (!r) return [];
      return [
        {
          id,
          floorMm: r.floorBuildUpMm ?? floor.floorMm,
          ceilingMm: r.ceilingBuildUpMm ?? floor.ceilingMm,
          ownFloor: r.floorBuildUpMm != null,
          ownCeiling: r.ceilingBuildUpMm != null,
        },
      ];
    }),
  };
}

export interface RoomChoice {
  id: Id;
  floorId: Id;
  /** Číslo a název. Stejnojmenné místnosti mají navíc podlaží nebo pořadí. */
  label: string;
}
/**
 * Místnosti pro výběr: podle českého názvu s přirozeným řazením čísel. Nepojmenované dostanou
 * `unnamed` s pořadím na podlaží.
 */
export function roomChoices(p: Project, unnamed: string, floorId?: Id | null): RoomChoice[] {
  const { compare } = new Intl.Collator('cs', { numeric: true, sensitivity: 'accent' });
  const nth = new Map<Id, number>();
  const all = Object.values(p.rooms).map((r) => {
    const n = (nth.get(r.floorId) ?? 0) + 1;
    nth.set(r.floorId, n);
    const name = r.name.trim() || `${unnamed} ${n}`;
    return { r, name, label: [r.number.trim(), name].filter(Boolean).join(' ') };
  });
  const same = (label: string, floor?: Id) =>
    all.filter((x) => x.label === label && (!floor || x.r.floorId === floor));
  return all
    .sort(
      (a, b) =>
        compare(a.name, b.name) ||
        compare(a.r.number, b.r.number) ||
        p.floorOrder.indexOf(a.r.floorId) - p.floorOrder.indexOf(b.r.floorId),
    )
    .filter((x) => !floorId || x.r.floorId === floorId)
    .map(({ r, label }) => {
      const here = same(label, r.floorId);
      return {
        id: r.id,
        floorId: r.floorId,
        label: [
          label,
          !floorId && same(label).length > here.length && p.floors[r.floorId]?.name,
          here.length > 1 && String(here.findIndex((x) => x.r.id === r.id) + 1),
        ]
          .filter(Boolean)
          .join(' · '),
      };
    });
}

/** Místnosti podlaží pro seznam s plochou a obrysem, ve stejném pořadí jako výběr. */
export function floorRooms(p: Project, floorId: Id, unnamed: string) {
  const shape = new Map(resolveFloorRooms(p, floorId).rooms.map((r) => [r.id, r]));
  return roomChoices(p, unnamed, floorId).map((c) => ({
    ...c,
    areaM2: shape.get(c.id)?.areaM2 ?? null,
    polygon: shape.get(c.id)?.polygon ?? null,
  }));
}
