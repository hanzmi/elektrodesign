import type { Id, Project, RoomHeat } from '@ed/core';
import { interiorPoint, resolveFloorRooms } from '@ed/geometry';
import { type RoomLoss, heatLoss } from './heat-loss';
import type { ServiceQuantity } from './network';
import { radiatorReport } from './radiators';
import { WATER_J_KGK, waterDensity, waterViscosity } from './water';

/** Ztráta třením v hladké trubce, kPa: laminárně 64/Re, turbulentně Blasius. */
export function pipeDropKpa(lengthM: number, boreMm: number, lMin: number, t: number): number {
  const d = boreMm / 1000;
  const rho = waterDensity(t);
  const v = lMin / 60000 / ((Math.PI / 4) * d * d);
  if (v <= 0) return 0;
  const re = (rho * v * d) / waterViscosity(t);
  const turbulent = 0.3164 / re ** 0.25;
  // v přechodové oblasti se bere vyšší z obou
  const friction = re < 2300 ? 64 / re : re < 4000 ? Math.max(64 / re, turbulent) : turbulent;
  return (((friction * lengthM) / d) * ((rho * v * v) / 2)) / 1000;
}

export type FloorHeatIssueCode =
  /** Chybí ztráta, teploty vody, průměr trubky nebo největší délka okruhu. */
  | 'noInput'
  /** Tabulka výrobce nemá výkon pro tuto rozteč. */
  | 'noOutput'
  /** Podlaha ztrátu nepokryje. */
  | 'lowOutput'
  /** Přívod k rozdělovači je delší než celý okruh. */
  | 'leadTooLong';
export interface FloorLoop {
  roomId: Id;
  manifoldId: Id;
  index: number;
  /** Délka trubky včetně přívodu, m. */
  lengthM: number;
  watts: number;
  flowLMin: number;
  dropKpa: number;
  /** Kolik má přidat ventil na rozdělovači, aby okruhy byly v rovnováze, kPa. */
  throttleKpa: number;
}
export interface RoomFloorHeat {
  roomId: Id;
  manifoldId: Id;
  spacingMm: number;
  areaM2: number;
  leadM: number;
  needWm2: number | null;
  outputWm2: number | null;
  issues: FloorHeatIssueCode[];
}
export interface FloorHeating {
  rooms: RoomFloorHeat[];
  loops: FloorLoop[];
  manifolds: {
    unitId: Id;
    loops: number;
    pipeM: number;
    flowLMin: number;
    /** Tlaková ztráta nejhoršího okruhu bez rozdělovače a ventilů, kPa. */
    dropKpa: number;
  }[];
}

/** Přívod tam i zpět pravoúhle od rozdělovače ke středu místnosti, m. */
function defaultLead(p: Project, roomId: Id, manifoldId: Id): number {
  const u = p.units[manifoldId]!;
  const { floorId } = p.rooms[roomId]!;
  const polygon = resolveFloorRooms(p, floorId).rooms.find((r) => r.id === roomId)?.polygon;
  const at = polygon && interiorPoint(polygon);
  if (!at) return 0;
  const rise = Math.abs(p.floors[floorId]!.elevationMm - p.floors[u.floorId]!.elevationMm);
  return (2 * (Math.abs(at.x - u.x) + Math.abs(at.y - u.y) + rise)) / 1000;
}

export function floorHeating(p: Project, losses = heatLoss(p).rooms): FloorHeating {
  const set = p.heat?.floor ?? {};
  const out: FloorHeating = { rooms: [], loops: [], manifolds: [] };
  const radiators = new Map(radiatorReport(p, losses).rooms.map((r) => [r.roomId, r.radiatorW]));
  for (const loss of losses) {
    const f = p.rooms[loss.roomId]?.heat?.floor;
    if (!f || !p.units[f.manifoldId]) continue;
    const areaM2 = f.areaM2 ?? loss.areaM2;
    const leadM = f.leadM ?? defaultLead(p, loss.roomId, f.manifoldId);
    const total = loss.totalW === null ? null : Math.max(0, loss.totalW);
    const outputWm2 = set.output?.find((x) => x.spacingMm === f.spacingMm)?.wPerM2 ?? null;
    // co podlaha nedá, převezmou radiátory v místnosti, nejvýš do svého výkonu
    const radiatorW = radiators.get(loss.roomId) ?? 0;
    const watts =
      total === null || outputWm2 === null
        ? total
        : Math.max(total - radiatorW, Math.min(total, outputWm2 * areaM2));
    const needWm2 = watts === null ? null : watts / areaM2;
    const row: RoomFloorHeat = {
      roomId: loss.roomId,
      manifoldId: f.manifoldId,
      spacingMm: f.spacingMm,
      areaM2,
      leadM,
      needWm2,
      outputWm2,
      issues: [],
    };
    out.rooms.push(row);
    if (outputWm2 === null) row.issues.push('noOutput');
    else if (needWm2 !== null && needWm2 > outputWm2 + 1e-9) row.issues.push('lowOutput');
    const { supplyC, returnC, boreMm, maxLoopM } = set;
    if (watts === null || !supplyC || !returnC || !boreMm || !maxLoopM) {
      row.issues.push('noInput');
      continue;
    }
    if (leadM >= maxLoopM) {
      row.issues.push('leadTooLong');
      continue;
    }
    const pipeM = (areaM2 * 1000) / f.spacingMm;
    const count = Math.max(1, Math.ceil(pipeM / (maxLoopM - leadM) - 1e-9));
    const mean = (supplyC + returnC) / 2;
    const flowLMin =
      ((watts / count / (WATER_J_KGK * (supplyC - returnC))) * 60000) / waterDensity(mean);
    const lengthM = pipeM / count + leadM;
    const dropKpa = pipeDropKpa(lengthM, boreMm, flowLMin, mean);
    for (let index = 1; index <= count; index++)
      out.loops.push({
        roomId: loss.roomId,
        manifoldId: f.manifoldId,
        index,
        lengthM,
        watts: watts / count,
        flowLMin,
        dropKpa,
        throttleKpa: 0,
      });
  }
  for (const unitId of new Set(out.loops.map((l) => l.manifoldId))) {
    const loops = out.loops.filter((l) => l.manifoldId === unitId);
    const dropKpa = Math.max(...loops.map((l) => l.dropKpa));
    for (const l of loops) l.throttleKpa = dropKpa - l.dropKpa;
    out.manifolds.push({
      unitId,
      loops: loops.length,
      pipeM: loops.reduce((s, l) => s + l.lengthM, 0),
      flowLMin: loops.reduce((s, l) => s + l.flowLMin, 0),
      dropKpa,
    });
  }
  return out;
}

/** Trubka podlahového vytápění do soupisu, u rozdělovačů. */
export function floorPipe(p: Project): ServiceQuantity[] {
  const { manifolds } = floorHeating(p);
  if (!manifolds.length) return [];
  const sizes = [p.heat?.floor?.outerMm ?? null];
  return [
    {
      key: JSON.stringify(['floorHeating', sizes]),
      item: 'pipe',
      medium: null,
      kind: 'floorPipe',
      sizes,
      angle: null,
      qty: manifolds.reduce((s, m) => s + m.pipeM, 0),
      sources: manifolds.map((m) => ({
        id: m.unitId,
        at: { kind: 'unit', id: m.unitId },
        qty: m.pipeM,
      })),
    },
  ];
}

/**
 * Návrh roztečí a rozdělovačů: nejřidší rozteč z tabulky výrobce, která ztrátu pokryje, a nejbližší
 * rozdělovač, přednostně na stejném podlaží. Místnosti s vlastním zadáním, s radiátorem a zamčené nemění.
 */
export function proposeFloorHeating(
  p: Project,
  roomIds?: readonly Id[],
): { id: Id; heat: RoomHeat }[] {
  const manifolds = Object.values(p.units).filter((u) => u.kind === 'manifold');
  const table = [...(p.heat?.floor?.output ?? [])].sort((a, b) => b.spacingMm - a.spacingMm);
  if (!manifolds.length || !table.length) return [];
  const losses = heatLoss(p).rooms;
  // kde uživatel nakreslil radiátor, podlahu návrh nepřidává
  const radiators = new Set(radiatorReport(p, losses).rows.map((r) => r.roomId));
  return losses.flatMap((loss: RoomLoss) => {
    const room = p.rooms[loss.roomId]!;
    if (roomIds && !roomIds.includes(room.id)) return [];
    if (radiators.has(room.id)) return [];
    if (room.locked || room.heat?.floor || loss.totalW === null || loss.totalW <= 0) return [];
    const need = loss.totalW / loss.areaM2;
    // když nestačí žádná rozteč, navrhne se nejhustší a kontrola ohlásí nedostatek
    const spacing = table.find((x) => x.wPerM2 >= need) ?? table.at(-1)!;
    const near = manifolds
      .map((u) => ({
        id: u.id,
        far: u.floorId === room.floorId ? 0 : 1,
        lead: defaultLead(p, room.id, u.id),
      }))
      .sort((a, b) => a.far - b.far || a.lead - b.lead || (a.id < b.id ? -1 : 1))[0]!;
    return [
      {
        id: room.id,
        heat: { ...room.heat, floor: { manifoldId: near.id, spacingMm: spacing.spacingMm } },
      },
    ];
  });
}
