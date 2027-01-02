import type { HeatAssembly, HeatSettings, Id, Opening, Project, RoomHeat } from '@ed/core';
import { CommandError, defineCommand, isId } from '@ed/core';
import {
  type RoomOutline,
  areaM2,
  floorWalls,
  pointInPolygon,
  resolveFloorRooms,
  roomWallPieces,
} from '@ed/geometry';
import { z } from 'zod';
import {
  type HeatSide,
  MAX_BOUND_RATIO,
  assemblyU,
  defaultOuter,
  modelLayers,
  surfaceLayers,
} from './u-value';

/** Tepelná kapacita vzduchu při 20 °C: 1,2 kg/m³ × 1005 J/kgK, přepočteno na Wh/m³K. */
export const AIR_WH_M3K = (1.2 * 1005) / 3600;

export type HeatIssueCode =
  /** Místnost nemá návrhovou teplotu. */
  | 'noTemp'
  /** Konstrukce nemá součinitel prostupu tepla. */
  | 'noU'
  /** Vrstvě skladby chybí vodivost materiálu. */
  | 'noLambda'
  /** Výztuha ve vrstvě nemá podíl na ploše. */
  | 'noShare'
  /** Poměr mezí odporu je mimo platnost metody pro nestejnorodé vrstvy. */
  | 'boundRatio'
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
  /** Materiály bez vodivosti. */
  materials?: string[];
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
  /** U spočítané ze skladby, ne zadané. */
  fromLayers?: true;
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

export function heatLoss(p: Project): { rooms: RoomLoss[]; issues: HeatIssue[] } {
  const set = p.heat ?? {};
  const outdoorC = set.outdoorC ?? null;
  const issues: HeatIssue[] = [];
  if (outdoorC === null) issues.push({ code: 'noOutdoor', roomId: null });
  const missing = new Set<string>();
  const noLambda = new Map<string, Set<string>>();
  const ratio = new Set<string>();
  const noShare = new Set<string>();
  const order = [...p.floorOrder].sort(
    (a, b) => p.floors[a]!.elevationMm - p.floors[b]!.elevationMm,
  );
  const out: RoomLoss[] = [];
  for (const floorId of order) {
    const walls = floorWalls(p, floorId);
    const found = resolveFloorRooms(p, floorId).rooms;
    const rooms = found.flatMap((r): RoomOutline[] =>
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
      const add = (
        key: string,
        m2: number,
        toRoomId: Id | null,
        otherC: number | null,
        assembly?: HeatAssembly,
      ) => {
        if (m2 < 1e-6) return;
        const same = tempC !== null && otherC !== null && Math.abs(tempC - otherC) < 1e-9;
        // ručně zadané U má přednost před skladbou
        const own = set.surfaces?.[key]?.u ?? null;
        const calc =
          own === null && assembly?.layers.length
            ? assemblyU(
                assembly,
                set.materials,
                key.split(':')[0] as HeatSide,
                toRoomId ? 'room' : (assembly.outer ?? defaultOuter(p, key)),
              )
            : null;
        const base = own ?? calc?.u ?? null;
        // přirážka na tepelné mosty patří jen k obálce
        const u = base === null ? null : base + (toRoomId ? 0 : (set.bridgeU ?? 0));
        // mezi stejně teplými místnostmi U na výsledku nic nemění
        if (!same) {
          if (calc?.missing.length)
            noLambda.set(key, new Set([...(noLambda.get(key) ?? []), ...calc.missing]));
          else if (u === null && !calc?.missingShare) missing.add(key);
          if (calc?.missingShare) noShare.add(key);
          if (calc && calc.boundRatio > MAX_BOUND_RATIO) ratio.add(key);
        }
        const watts = same
          ? 0
          : u === null || tempC === null || otherC === null
            ? null
            : u * m2 * (tempC - otherC);
        const old = surfaces.find((s) => s.key === key && s.toRoomId === toRoomId && s.u === u);
        if (old) {
          old.areaM2 += m2;
          old.watts = old.watts === null || watts === null ? null : old.watts + watts;
        } else
          surfaces.push({
            key,
            areaM2: m2,
            toRoomId,
            otherC,
            u,
            ...(own === null && u !== null ? { fromLayers: true as const } : {}),
            watts,
          });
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
        const key = wallKey(w);
        add(key, gross, s.toRoomId, otherC, set.assemblies?.[key] ?? { layers: modelLayers(w) });
      }
      for (const [side, edge] of [
        ['floor', order[0]],
        ['ceiling', order.at(-1)],
      ] as const) {
        const key = `${side}:${floorId}`;
        const own = set.surfaces?.[key];
        const layers = surfaceLayers(p, key);
        const given = set.assemblies?.[key];
        const assembly = given ?? (layers.length ? { layers } : undefined);
        // strop mezi vytápěnými podlažími se počítá, jen když ho uživatel zadá
        if (own || given || floorId === edge)
          add(key, area, null, own?.otherC ?? assembly?.otherC ?? outdoorC, assembly);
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
  for (const [key, names] of noLambda)
    issues.push({ code: 'noLambda', roomId: null, key, materials: [...names] });
  for (const key of noShare) issues.push({ code: 'noShare', roomId: null, key });
  for (const key of ratio) issues.push({ code: 'boundRatio', roomId: null, key });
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
  materials: z
    .record(
      z.string().trim().min(1).max(200),
      z.strictObject({ lambda: z.number().positive().max(500), source: z.string() }),
    )
    .optional(),
  assemblies: z
    .record(
      z.string().regex(/^(wall|floor|ceiling):/),
      z.strictObject({
        layers: z
          .array(
            z.strictObject({
              material: z.string().max(200),
              thicknessMm: z.number().positive().max(5000),
              r: z.number().positive().max(20).optional(),
              bridge: z
                .strictObject({
                  material: z.string().max(200),
                  pct: z.number().positive().lt(100).nullable(),
                })
                .optional(),
            }),
          )
          .max(20),
        outer: z.enum(['air', 'ground', 'room']).optional(),
        otherC: z.number().min(-60).max(60).optional(),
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
  radiators: z
    .strictObject({
      supplyC: z.number().positive().max(110).optional(),
      returnC: z.number().positive().max(110).optional(),
      ratedSupplyC: z.number().positive().max(110).optional(),
      ratedReturnC: z.number().positive().max(110).optional(),
      ratedRoomC: z.number().min(0).max(40).optional(),
      types: z
        .array(
          z.strictObject({
            name: z.string().trim().min(1).max(100),
            watts: z.number().positive().max(100_000),
            exponent: z.number().min(1).max(2),
          }),
        )
        .max(200)
        .optional(),
      source: z.string().optional(),
    })
    .optional(),
  source: z
    .strictObject({
      points: z
        .array(z.strictObject({ outdoorC: z.number().min(-60).max(40), kw: z.number().positive() }))
        .max(50)
        .optional(),
      backupKw: z.number().nonnegative().optional(),
      seasonFactor: z.number().positive().max(20).optional(),
      seasonDays: z.number().positive().max(366).optional(),
      seasonMeanC: z.number().min(-60).max(40).optional(),
      correction: z.number().positive().max(2).optional(),
      waterLitres: z.number().nonnegative().optional(),
      hotC: z.number().positive().max(100).optional(),
      coldC: z.number().min(0).max(60).optional(),
      tankL: z.number().positive().optional(),
      bufferL: z.number().positive().optional(),
      bufferK: z.number().positive().max(80).optional(),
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
    const r = heat.radiators;
    for (const [supply, back] of [
      [r?.supplyC, r?.returnC],
      [r?.ratedSupplyC, r?.ratedReturnC],
      [heat.source?.hotC, heat.source?.coldC],
    ])
      if (supply !== undefined && back !== undefined && supply <= back)
        throw new CommandError('Přívod musí být teplejší než zpátečka a teplá voda než studená.');
    if (new Set(r?.types?.map((x) => x.name.trim())).size !== (r?.types?.length ?? 0))
      throw new CommandError('Typ radiátoru s tímto názvem už existuje.');
    const temps = heat.source?.points?.map((x) => x.outdoorC) ?? [];
    if (new Set(temps).size !== temps.length)
      throw new CommandError('Pro jednu venkovní teplotu zadejte jediný výkon zdroje.');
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
