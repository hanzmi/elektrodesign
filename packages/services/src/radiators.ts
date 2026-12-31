import type { Id, Project, RadiatorSettings, RadiatorType } from '@ed/core';
import { pointInPolygon, resolveFloorRooms } from '@ed/geometry';
import { type RoomLoss, heatLoss } from './heat-loss';
import { unitsOf } from './units';
import { WATER_J_KGK, waterDensity } from './water';

/** Rozdíl teplot tělesa a místnosti: aritmetický, pod podílem 0,7 logaritmický (DIN 4703-3). */
export function radiatorDeltaT(
  supplyC: number,
  returnC: number,
  roomC: number,
  logarithmic = (returnC - roomC) / (supplyC - roomC) < 0.7,
): number {
  if (!logarithmic) return (supplyC + returnC) / 2 - roomC;
  return (supplyC - returnC) / Math.log((supplyC - roomC) / (returnC - roomC));
}

/** Výkon typu při teplotách soustavy a místnosti, W; null = chybí podklad. */
export function radiatorOutput(
  type: Pick<RadiatorType, 'watts' | 'exponent'>,
  set: RadiatorSettings,
  roomC: number | null,
): number | null {
  const { supplyC, returnC, ratedSupplyC, ratedReturnC, ratedRoomC } = set;
  if (
    supplyC === undefined ||
    returnC === undefined ||
    ratedSupplyC === undefined ||
    ratedReturnC === undefined ||
    ratedRoomC === undefined ||
    roomC === null ||
    supplyC <= returnC ||
    ratedReturnC <= ratedRoomC
  )
    return null;
  // zpátečka pod teplotou místnosti by znamenala, že těleso nic nepředá
  if (returnC <= roomC) return 0;
  const log = (returnC - roomC) / (supplyC - roomC) < 0.7;
  const ratio =
    radiatorDeltaT(supplyC, returnC, roomC, log) /
    radiatorDeltaT(ratedSupplyC, ratedReturnC, ratedRoomC, log);
  return type.watts * ratio ** type.exponent;
}

export type RadiatorIssue =
  /** Radiátor neleží v uzavřené místnosti. */
  | 'noRoom'
  /** Nemá typ, nebo typ v tabulce chybí. */
  | 'noType'
  /** Chybí teploty soustavy, jmenovité teploty nebo teplota místnosti. */
  | 'noInput';
export interface RadiatorRow {
  unitId: Id;
  roomId: Id | null;
  type: string | null;
  outputW: number | null;
  /** Podíl na ztrátě místnosti, který radiátor nese, W. */
  loadW: number | null;
  flowLMin: number | null;
  issue: RadiatorIssue | null;
}
export interface RoomRadiators {
  roomId: Id;
  needW: number | null;
  /** Výkon podlahového vytápění podle tabulky výrobce; 0 bez podlahy. */
  floorW: number | null;
  radiatorW: number | null;
  /** Rezerva proti ztrátě; záporná = nestačí. */
  spareW: number | null;
}

/** Největší výkon podlahy místnosti, W; null = chybí v tabulce. */
export function floorCapacity(p: Project, loss: RoomLoss): number | null {
  const f = p.rooms[loss.roomId]?.heat?.floor;
  if (!f || !p.units[f.manifoldId]) return 0;
  const out = p.heat?.floor?.output?.find((x) => x.spacingMm === f.spacingMm)?.wPerM2;
  return out === undefined ? null : out * (f.areaM2 ?? loss.areaM2);
}

export function radiatorReport(
  p: Project,
  losses = heatLoss(p).rooms,
): { rows: RadiatorRow[]; rooms: RoomRadiators[] } {
  const set = p.heat?.radiators ?? {};
  const units = unitsOf(p).filter((u) => u.kind === 'radiator');
  const outlines = new Map(
    [...new Set(units.map((u) => u.floorId))].map((f) => [f, resolveFloorRooms(p, f).rooms]),
  );
  const rows = units.map((u): RadiatorRow => {
    const roomId =
      outlines.get(u.floorId)!.find((r) => r.polygon && pointInPolygon(u, r.polygon))?.id ?? null;
    const type = set.types?.find((x) => x.name === u.radiator);
    const tempC = (roomId && p.rooms[roomId]!.heat?.tempC) ?? null;
    const outputW = type ? radiatorOutput(type, set, tempC) : null;
    const issue = !roomId ? 'noRoom' : !type ? 'noType' : outputW === null ? 'noInput' : null;
    return {
      unitId: u.id,
      roomId,
      type: u.radiator ?? null,
      outputW: issue ? null : outputW,
      loadW: null,
      flowLMin: null,
      issue,
    };
  });
  const rooms = losses.map((loss): RoomRadiators => {
    const own = rows.filter((r) => r.roomId === loss.roomId);
    const needW = loss.totalW === null ? null : Math.max(0, loss.totalW);
    const floorW = floorCapacity(p, loss);
    const radiatorW = own.reduce<number | null>(
      (s, r) => (s === null || r.outputW === null ? null : s + r.outputW),
      0,
    );
    if (needW !== null && floorW !== null && radiatorW) {
      const { supplyC, returnC } = set;
      const load = Math.min(radiatorW, Math.max(0, needW - floorW));
      for (const r of own) {
        r.loadW = (load * r.outputW!) / radiatorW;
        r.flowLMin =
          ((r.loadW / (WATER_J_KGK * (supplyC! - returnC!))) * 60000) /
          waterDensity((supplyC! + returnC!) / 2);
      }
    }
    return {
      roomId: loss.roomId,
      needW,
      floorW,
      radiatorW,
      spareW:
        needW === null || floorW === null || radiatorW === null ? null : floorW + radiatorW - needW,
    };
  });
  return { rows, rooms };
}

/**
 * Návrh typů: radiátoru bez typu nejmenší typ, který se svým podílem pokryje zbývající ztrátu
 * místnosti; když nestačí žádný, největší. Zadané a zamčené radiátory nemění.
 */
export function proposeRadiators(
  p: Project,
  losses = heatLoss(p).rooms,
): { id: Id; radiator: string }[] {
  const set = p.heat?.radiators ?? {};
  const { rows, rooms } = radiatorReport(p, losses);
  return rooms.flatMap(({ roomId, needW, floorW }) => {
    const own = rows.filter((r) => r.roomId === roomId);
    // typ mimo tabulku uživatel zadal, návrh ho nepřepíše ani neodhadne jeho výkon
    const free = own.filter((r) => r.type === null && !p.units[r.unitId]!.locked);
    const rest = own.filter((r) => !free.includes(r));
    if (!free.length || needW === null || floorW === null) return [];
    if (rest.some((r) => r.outputW === null)) return [];
    const each = (needW - floorW - rest.reduce((s, r) => s + r.outputW!, 0)) / free.length;
    if (each <= 0) return [];
    const tempC = p.rooms[roomId]!.heat?.tempC ?? null;
    const sizes = (set.types ?? [])
      .flatMap((t) => {
        const w = radiatorOutput(t, set, tempC);
        return w ? [{ name: t.name, w }] : [];
      })
      .sort((a, b) => a.w - b.w);
    const best = sizes.find((x) => x.w >= each - 1e-9) ?? sizes.at(-1);
    return best ? free.map((r) => ({ id: r.unitId, radiator: best.name })) : [];
  });
}
