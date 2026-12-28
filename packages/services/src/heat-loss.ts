import type { HeatSettings, Id, Opening, Project, RoomHeat } from '@ed/core';
import { CommandError, defineCommand, isId } from '@ed/core';
import {
  type Vec2,
  areaM2,
  floorWalls,
  pointInPolygon,
  resolveFloorRooms,
  signedArea,
} from '@ed/geometry';
import { z } from 'zod';

/** Tepelná kapacita vzduchu při 20 °C: 1,2 kg/m³ × 1005 J/kgK, přepočteno na Wh/m³K. */
export const AIR_WH_M3K = (1.2 * 1005) / 3600;

export type HeatIssueCode =
  /** Místnost nemá návrhovou teplotu. */
  | 'noTemp'
  /** Konstrukce nemá součinitel prostupu tepla. */
  | 'noU'
  | 'noOutdoor'
  /** Část obrysu místnosti nemá v modelu stěnu. */
  | 'noWall'
  /** Není zadaný ani průtok venkovního vzduchu, ani přívodní vyústka. */
  | 'noAir'
  /** Místnost nemá uzavřený obrys. */
  | 'noOutline';
export interface HeatIssue {
  code: HeatIssueCode;
  roomId: Id | null;
  /** Klíč konstrukce v `HeatSettings.surfaces`. */
  key?: string;
  lengthMm?: number;
}
/** Plocha, kterou z místnosti prostupuje teplo. */
export interface HeatSurface {
  key: string;
  areaM2: number;
  /** Místnost za konstrukcí; null = venku, zemina nebo zadaná teplota. */
  toRoomId: Id | null;
  /** Teplota za konstrukcí; null = neznámá. */
  otherC: number | null;
  u: number | null;
  /** Tepelný tok z místnosti; záporný = zisk od teplejší místnosti. */
  watts: number | null;
}
export interface RoomLoss {
  roomId: Id;
  floorId: Id;
  areaM2: number;
  volumeM3: number;
  tempC: number | null;
  surfaces: HeatSurface[];
  /** null = chybí některý vstup. */
  transmissionW: number | null;
  ventilationW: number | null;
  totalW: number | null;
}

export const wallKey = (w: { type: string; thicknessMm: number }) =>
  `wall:${w.type}:${w.thicknessMm}`;
export const openingKey = (o: Pick<Opening, 'kind'>) => `opening:${o.kind}`;

type Resolved = { id: Id; polygon: Vec2[] };
interface Piece {
  wallId: Id;
  /** Úsek podél osy stěny od počátečního uzlu, mm. */
  from: number;
  to: number;
  toRoomId: Id | null;
}

/** Stěny kolem místnosti po úsecích se stejným prostorem za stěnou. */
export function roomWallPieces(
  walls: ReturnType<typeof floorWalls>,
  room: Resolved,
  rooms: readonly Resolved[],
): { pieces: Piece[]; bareMm: number } {
  const pieces: Piece[] = [];
  let bareMm = 0;
  const turn = signedArea(room.polygon) > 0 ? 1 : -1;
  room.polygon.forEach((a, i) => {
    const b = room.polygon[(i + 1) % room.polygon.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1) return;
    const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    // normála ven z místnosti
    const n = { x: u.y * turn, y: -u.x * turn };
    const covered: [number, number][] = [];
    for (const w of walls) {
      const wl = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
      if (wl < 1) continue;
      const d = { x: (w.b.x - w.a.x) / wl, y: (w.b.y - w.a.y) / wl };
      if (Math.abs(d.x * u.y - d.y * u.x) > 0.01) continue;
      const gap = (w.a.x - a.x) * n.x + (w.a.y - a.y) * n.y;
      // obrys leží na líci stěny, u ručně kreslené místnosti nejvýš na její ose
      if (gap < -5 || gap > w.thicknessMm / 2 + 20) continue;
      const along = (q: Vec2) => (q.x - a.x) * u.x + (q.y - a.y) * u.y;
      const [s0, s1] = [along(w.a), along(w.b)].sort((x, y) => x - y) as [number, number];
      const [from, to] = [Math.max(0, s0), Math.min(len, s1)];
      if (to - from < 1) continue;
      covered.push([from, to]);
      const beyond = gap + w.thicknessMm / 2 + 30;
      const at = (s: number) => ({
        x: a.x + u.x * s + n.x * beyond,
        y: a.y + u.y * s + n.y * beyond,
      });
      const marks = rooms
        .filter((r) => r.id !== room.id)
        .flatMap((r) => r.polygon.map(along))
        .filter((s) => s > from + 1 && s < to - 1);
      const cuts = [from, ...marks.sort((x, y) => x - y), to];
      cuts.slice(1).forEach((end, k) => {
        const start = cuts[k]!;
        if (end - start < 1) return;
        const probe = at((start + end) / 2);
        const other = rooms.find((r) => r.id !== room.id && pointInPolygon(probe, r.polygon));
        const onWall = [start, end]
          .map((s) => (a.x + u.x * s - w.a.x) * d.x + (a.y + u.y * s - w.a.y) * d.y)
          .sort((x, y) => x - y) as [number, number];
        const last = pieces.at(-1);
        const toRoomId = other?.id ?? null;
        if (
          last?.wallId === w.id &&
          last.toRoomId === toRoomId &&
          (Math.abs(last.to - onWall[0]) < 1 || Math.abs(last.from - onWall[1]) < 1)
        ) {
          last.from = Math.min(last.from, onWall[0]);
          last.to = Math.max(last.to, onWall[1]);
        } else pieces.push({ wallId: w.id, from: onWall[0], to: onWall[1], toRoomId });
      });
    }
    let end = 0;
    for (const [from, to] of covered.sort((x, y) => x[0] - y[0])) {
      bareMm += Math.max(0, from - end);
      end = Math.max(end, to);
    }
    bareMm += Math.max(0, len - end);
  });
  return { pieces, bareMm };
}

export function heatLoss(p: Project): { rooms: RoomLoss[]; issues: HeatIssue[] } {
  const set = p.heat ?? {};
  const outdoorC = set.outdoorC ?? null;
  const issues: HeatIssue[] = [];
  if (outdoorC === null) issues.push({ code: 'noOutdoor', roomId: null });
  const missing = new Set<string>();
  const order = [...p.floorOrder].sort(
    (a, b) => p.floors[a]!.elevationMm - p.floors[b]!.elevationMm,
  );
  const out: RoomLoss[] = [];
  for (const floorId of order) {
    const walls = floorWalls(p, floorId);
    const found = resolveFloorRooms(p, floorId).rooms;
    const rooms = found.flatMap((r): Resolved[] =>
      r.polygon ? [{ id: r.id, polygon: r.polygon }] : [],
    );
    for (const r of found) if (!r.polygon) issues.push({ code: 'noOutline', roomId: r.id });
    for (const room of rooms) {
      const { heat, clearHeightMm } = p.rooms[room.id]!;
      const tempC = heat?.tempC ?? null;
      const area = areaM2(room.polygon);
      const volumeM3 = (area * clearHeightMm) / 1000;
      if (tempC === null) issues.push({ code: 'noTemp', roomId: room.id });
      const surfaces: HeatSurface[] = [];
      const add = (key: string, m2: number, toRoomId: Id | null, otherC: number | null) => {
        if (m2 < 1e-6) return;
        const base = set.surfaces?.[key]?.u ?? null;
        // přirážka na tepelné mosty patří jen k obálce
        const u = base === null ? null : base + (toRoomId ? 0 : (set.bridgeU ?? 0));
        const same = tempC !== null && otherC !== null && Math.abs(tempC - otherC) < 1e-9;
        if (u === null && !same) missing.add(key);
        const watts = same
          ? 0
          : u === null || tempC === null || otherC === null
            ? null
            : u * m2 * (tempC - otherC);
        const old = surfaces.find((s) => s.key === key && s.toRoomId === toRoomId);
        if (old) {
          old.areaM2 += m2;
          old.watts = old.watts === null || watts === null ? null : old.watts + watts;
        } else surfaces.push({ key, areaM2: m2, toRoomId, otherC, u, watts });
      };
      const { pieces, bareMm } = roomWallPieces(walls, room, rooms);
      if (bareMm > 50) issues.push({ code: 'noWall', roomId: room.id, lengthMm: bareMm });
      for (const s of pieces) {
        const w = p.walls[s.wallId]!;
        const otherC = s.toRoomId ? (p.rooms[s.toRoomId]!.heat?.tempC ?? null) : outdoorC;
        let gross = ((s.to - s.from) * clearHeightMm) / 1e6;
        for (const o of Object.values(p.openings)) {
          if (o.wallId !== s.wallId) continue;
          const width =
            Math.min(s.to, o.offsetMm + o.widthMm / 2) -
            Math.max(s.from, o.offsetMm - o.widthMm / 2);
          const height = Math.min(clearHeightMm, o.sillMm + o.heightMm) - Math.max(0, o.sillMm);
          if (width <= 0 || height <= 0) continue;
          const m2 = (width * height) / 1e6;
          gross -= m2;
          add(openingKey(o), m2, s.toRoomId, otherC);
        }
        add(wallKey(w), gross, s.toRoomId, otherC);
      }
      for (const [side, edge] of [
        ['floor', order[0]],
        ['ceiling', order.at(-1)],
      ] as const) {
        const key = `${side}:${floorId}`;
        const own = set.surfaces?.[key];
        // strop mezi vytápěnými podlažími se počítá, jen když ho uživatel zadá
        if (own || floorId === edge) add(key, area, null, own?.otherC ?? outdoorC);
      }
      const sum = (list: (number | null)[]) =>
        list.reduce<number | null>((s, v) => (s === null || v === null ? null : s + v), 0);
      const transmissionW = tempC === null ? null : sum(surfaces.map((s) => s.watts));
      const supply = Object.values(p.units).reduce(
        (s, u) =>
          u.kind === 'supplyVent' && u.floorId === floorId && pointInPolygon(u, room.polygon)
            ? s + (u.ports[0]?.flow ?? 0)
            : s,
        0,
      );
      const air = heat?.airM3h ?? null;
      if (air === null && !supply) issues.push({ code: 'noAir', roomId: room.id });
      const ventilationW =
        tempC === null || outdoorC === null || (air === null && !supply)
          ? null
          : AIR_WH_M3K *
            ((air ?? 0) + supply * (1 - (set.recoveryPct ?? 0) / 100)) *
            (tempC - outdoorC);
      out.push({
        roomId: room.id,
        floorId,
        areaM2: area,
        volumeM3,
        tempC,
        surfaces,
        transmissionW,
        ventilationW,
        totalW: sum([transmissionW, ventilationW]),
      });
    }
  }
  for (const key of missing) issues.push({ code: 'noU', roomId: null, key });
  return { rooms: out, issues };
}

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
export const heatSettingsSchema = z.strictObject({
  outdoorC: z.number().min(-60).max(40).optional(),
  bridgeU: z.number().min(0).max(2).optional(),
  recoveryPct: z.number().min(0).max(100).optional(),
  surfaces: z
    .record(
      z.string().regex(/^(wall|opening|floor|ceiling):/),
      z.strictObject({
        u: z.number().positive().max(20),
        otherC: z.number().min(-60).max(60).optional(),
        source: z.string(),
      }),
    )
    .optional(),
  floor: z
    .strictObject({
      supplyC: z.number().positive().max(90).optional(),
      returnC: z.number().positive().max(90).optional(),
      outerMm: z.number().positive().optional(),
      boreMm: z.number().positive().optional(),
      maxLoopM: z.number().positive().optional(),
      output: z
        .array(z.strictObject({ spacingMm: z.number().positive(), wPerM2: z.number().positive() }))
        .optional(),
      source: z.string().optional(),
    })
    .optional(),
});
export const roomHeatSchema = z.strictObject({
  tempC: z.number().min(-30).max(60).optional(),
  airM3h: z.number().nonnegative().optional(),
  floor: z
    .strictObject({
      manifoldId: id,
      spacingMm: z.number().positive(),
      areaM2: z.number().positive().optional(),
      leadM: z.number().nonnegative().optional(),
    })
    .optional(),
});

/** Vstupy výpočtu tepelných ztrát a podlahového vytápění; nahradí předchozí nastavení. */
export const setHeat = defineCommand<{ heat: HeatSettings | null }>(
  'project.setHeat',
  (d, { heat }) => {
    if (heat === null) {
      delete d.heat;
      return;
    }
    const value = heatSettingsSchema.safeParse(heat);
    if (!value.success) throw new CommandError('Zkontrolujte vstupy výpočtu tepla.');
    const f = heat.floor;
    if (f?.supplyC !== undefined && f.returnC !== undefined && f.supplyC <= f.returnC)
      throw new CommandError('Přívod musí být teplejší než zpátečka.');
    if (f?.outerMm !== undefined && f.boreMm !== undefined && f.boreMm > f.outerMm)
      throw new CommandError('Vnitřní průměr nemůže být větší než vnější.');
    d.heat = structuredClone(heat);
  },
  z.strictObject({ heat: heatSettingsSchema.nullable() }),
);

export const setRoomHeat = defineCommand<{ id: Id; heat: RoomHeat | null }>(
  'heat.setRoom',
  (d, p, ctx) => {
    const r = d.rooms[p.id];
    if (!r) throw new CommandError(`Místnost ${p.id} neexistuje.`);
    if (r.locked && ctx.actor !== 'user') throw new CommandError('Místnost je zamčená.');
    if (p.heat === null) {
      delete r.heat;
      return;
    }
    if (!roomHeatSchema.safeParse(p.heat).success)
      throw new CommandError('Zkontrolujte teplotu, větrání a vytápění místnosti.');
    if (p.heat.floor && d.units[p.heat.floor.manifoldId]?.kind !== 'manifold')
      throw new CommandError('Rozdělovač neexistuje.');
    r.heat = structuredClone(p.heat);
  },
  z.strictObject({ id, heat: roomHeatSchema.nullable() }),
);
