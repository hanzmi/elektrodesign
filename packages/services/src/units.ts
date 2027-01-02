import type {
  Id,
  PipeMedium,
  PipeSizing,
  Project,
  ServicePort,
  ServiceSettings,
  ServiceUnit,
  SizingGroup,
  UnitKind,
} from '@ed/core';
import {
  CommandError,
  PIPE_MEDIA,
  SIZING_GROUPS,
  UNIT_KINDS,
  removeUnitCascade,
  defineCommand,
  isId,
} from '@ed/core';
import { z } from 'zod';

/**
 * Druhy zařízení a jejich přípojky. `root` je začátek sítě (jednotka, přípojka, ohřívač, ventil,
 * napojení na kanalizaci), `leaf` její konec. `auto` = průtok se odvodí z navazující sítě.
 */
export interface PortSpec {
  medium: PipeMedium;
  role: 'root' | 'leaf';
  auto?: true;
}
const leaf = (medium: PipeMedium): PortSpec => ({ medium, role: 'leaf' });
const root = (medium: PipeMedium): PortSpec => ({ medium, role: 'root' });
const auto = (medium: PipeMedium): PortSpec => ({ medium, role: 'leaf', auto: true });

export const UNIT_PORTS: Record<UnitKind, readonly PortSpec[]> = {
  ahu: [root('supplyAir'), root('extractAir'), root('outdoorAir'), root('exhaustAir')],
  supplyVent: [leaf('supplyAir')],
  extractVent: [leaf('extractAir')],
  outdoorGrille: [auto('outdoorAir')],
  exhaustGrille: [auto('exhaustAir')],
  waterInlet: [root('cold')],
  waterHeater: [auto('cold'), root('hot'), root('circulation')],
  washbasin: [leaf('cold'), leaf('hot'), leaf('sewage')],
  kitchenSink: [leaf('cold'), leaf('hot'), leaf('sewage')],
  shower: [leaf('cold'), leaf('hot'), leaf('sewage')],
  bath: [leaf('cold'), leaf('hot'), leaf('sewage')],
  wc: [leaf('cold'), leaf('sewage')],
  dishwasher: [leaf('cold'), leaf('sewage')],
  washer: [leaf('cold'), leaf('sewage')],
  tap: [leaf('cold')],
  floorDrain: [leaf('sewage')],
  sewerOutlet: [root('sewage')],
  irrigationValve: [auto('cold'), root('irrigation')],
  sprinkler: [leaf('irrigation')],
  dripLine: [leaf('irrigation')],
  // okruhy podlahového vytápění počítá floorHeating
  manifold: [],
  // radiátory a zdroj počítají radiatorReport a heatSource, topné potrubí médium nemá
  radiator: [],
  heatSource: [],
  // jímač, zemnicí tyč a zkušební svorka se napojí na nejbližší vodič, viz earthingReport
  airRod: [],
  earthRod: [],
  testJoint: [],
};

export type UnitTrade = 'water' | 'waste' | 'heating' | 'ventilation' | 'earthing';
/** Profese zařízení podle jeho hlavní přípojky. */
export function unitTrade(kind: UnitKind): UnitTrade {
  switch (kind) {
    case 'manifold':
    case 'radiator':
    case 'heatSource':
      return 'heating';
    case 'ahu':
    case 'supplyVent':
    case 'extractVent':
    case 'outdoorGrille':
    case 'exhaustGrille':
      return 'ventilation';
    case 'airRod':
    case 'earthRod':
    case 'testJoint':
      return 'earthing';
    case 'floorDrain':
    case 'sewerOutlet':
      return 'waste';
    default:
      return 'water';
  }
}
/** Začátky sítí; ve výkresu čtvercem, ostatní zařízení kruhem. */
export const isSourceUnit = (kind: UnitKind) =>
  kind === 'manifold' || kind === 'heatSource' || UNIT_PORTS[kind].some((x) => x.role === 'root');

export const portSpec = (kind: UnitKind, medium: PipeMedium) =>
  UNIT_PORTS[kind].find((x) => x.medium === medium);

export const emptyPorts = (kind: UnitKind): ServicePort[] =>
  UNIT_PORTS[kind].map(({ medium }) => ({ medium, flow: null, zMm: null }));

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
type UnitData = Pick<ServiceUnit, 'floorId' | 'x' | 'y' | 'kind' | 'name'> & {
  ports?: ServicePort[] | undefined;
  controlDeviceId?: Id | null | undefined;
  /** Typ radiátoru; null ho odebere. */
  radiator?: string | null | undefined;
  /** Zámek mění jen uživatel; zamčené zařízení jde jen odemknout. */
  locked?: boolean | undefined;
};

/** Vložení nebo úprava zařízení. Bez přípojek dostane všechny podle druhu, zatím bez hodnot. */
export const saveUnit = defineCommand<UnitData & { id?: Id | undefined }>(
  'unit.save',
  (d, p, ctx) => {
    const old = p.id ? d.units[p.id] : undefined;
    if (p.id && !old) throw new CommandError(`Zařízení ${p.id} neexistuje.`);
    if (old?.locked && p.locked !== false) throw new CommandError('Zařízení je zamčené.');
    if (p.locked !== undefined && ctx.actor !== 'user')
      throw new CommandError('Zámek mění jen uživatel.');
    if (!d.floors[p.floorId] || !Number.isFinite(p.x) || !Number.isFinite(p.y))
      throw new CommandError('Zkontrolujte podlaží a polohu zařízení.');
    const kept = old && old.kind === p.kind ? old.ports : emptyPorts(p.kind);
    const ports = p.ports ?? kept;
    const media = UNIT_PORTS[p.kind].map((x) => x.medium);
    if (
      ports.length !== media.length ||
      media.some((m) => ports.filter((x) => x.medium === m).length !== 1) ||
      ports.some(
        (x) =>
          (x.flow !== null && !(Number.isFinite(x.flow) && x.flow > 0)) ||
          (x.zMm !== null && !Number.isFinite(x.zMm)),
      )
    )
      throw new CommandError('Přípojky neodpovídají druhu zařízení nebo mají neplatný průtok.');
    const control = p.controlDeviceId === undefined ? old?.controlDeviceId : p.controlDeviceId;
    if (control && (!d.devices[control] || p.kind !== 'irrigationValve'))
      throw new CommandError('Řízení jde připojit jen k ventilu a existujícímu prvku.');
    const radiator =
      p.radiator === undefined && old?.kind === p.kind ? old.radiator : p.radiator?.trim();
    if (radiator && p.kind !== 'radiator')
      throw new CommandError('Typ radiátoru jde zadat jen u radiátoru.');
    const key = p.id ?? ctx.ids.next();
    d.units[key] = {
      id: key,
      floorId: p.floorId,
      x: p.x,
      y: p.y,
      kind: p.kind,
      name: p.name.trim(),
      ports: media.map((m) => ({ ...ports.find((x) => x.medium === m)! })),
      ...(control ? { controlDeviceId: control } : {}),
      ...(radiator ? { radiator } : {}),
      origin: ctx.actor === 'automation' ? 'auto' : 'manual',
      locked: p.locked ?? false,
    };
  },
  z.strictObject({
    id: id.optional(),
    floorId: id,
    x: z.number(),
    y: z.number(),
    kind: z.enum(UNIT_KINDS),
    name: z.string(),
    ports: z
      .array(
        z.strictObject({
          medium: z.enum(PIPE_MEDIA),
          flow: z.number().positive().nullable(),
          zMm: z.number().nullable(),
        }),
      )
      .optional(),
    controlDeviceId: id.nullable().optional(),
    radiator: z.string().min(1).max(100).nullable().optional(),
    locked: z.boolean().optional(),
  }),
);

export const removeUnit = defineCommand<{ id: Id }>(
  'unit.remove',
  (d, p) => {
    const u = d.units[p.id];
    if (!u) throw new CommandError(`Zařízení ${p.id} neexistuje.`);
    if (u.locked) throw new CommandError('Zařízení je zamčené.');
    removeUnitCascade(d, p.id);
  },
  z.strictObject({ id }),
);

export const pipeSizingSchema = z.strictObject({
  maxMs: z.number().positive().max(100).optional(),
  roughnessMm: z.number().nonnegative().max(10).optional(),
  localFactor: z.number().min(1).max(20).optional(),
  local: z.literal('fittings').optional(),
  bendRatio: z.number().min(0.5).max(20).optional(),
  supply: z.number().nonnegative().optional(),
  outlet: z.number().nonnegative().optional(),
  device: z.number().nonnegative().optional(),
  sizes: z
    .array(z.strictObject({ outerMm: z.number().positive(), boreMm: z.number().positive() }))
    .max(50)
    .optional(),
  source: z.string().optional(),
});
type ServicesPatch = {
  minSlopePct?: number | null | undefined;
  waterDemand?: ServiceSettings['waterDemand'] | null;
  /** Podklady skupiny se nahradí celé; null je smaže. */
  sizing?: Partial<Record<SizingGroup, PipeSizing | null>> | undefined;
};
/** Nastavení rozvodů TZB. Mění jen poslané položky, null hodnotu smaže. */
export const setServiceSettings = defineCommand<ServicesPatch>(
  'project.setServices',
  (d, p) => {
    if (p.minSlopePct != null && !(p.minSlopePct > 0 && p.minSlopePct <= 100))
      throw new CommandError('Nejmenší spád je kladné číslo v procentech.');
    const next: ServiceSettings = { ...d.serviceSettings };
    if (p.minSlopePct !== undefined) next.minSlopePct = p.minSlopePct ?? undefined;
    if (p.waterDemand !== undefined) next.waterDemand = p.waterDemand ?? undefined;
    if (p.sizing) {
      const sizing = { ...next.sizing };
      for (const group of SIZING_GROUPS) {
        const v = p.sizing[group];
        if (v === undefined) continue;
        if (v === null || !Object.values(v).some((x) => x !== undefined)) {
          delete sizing[group];
          continue;
        }
        if (!pipeSizingSchema.safeParse(v).success)
          throw new CommandError('Zkontrolujte podklady dimenzování.');
        if (v.sizes?.some((x) => x.boreMm > x.outerMm))
          throw new CommandError('Vnitřní průměr nemůže být větší než vnější.');
        sizing[group] = structuredClone(v);
      }
      next.sizing = Object.keys(sizing).length ? sizing : undefined;
    }
    for (const key of ['minSlopePct', 'waterDemand', 'sizing'] as const)
      if (next[key] === undefined) delete next[key];
    d.serviceSettings = next;
  },
  z.strictObject({
    minSlopePct: z.number().positive().max(100).nullable().optional(),
    waterDemand: z.enum(['sum', 'root']).nullable().optional(),
    sizing: z.partialRecord(z.enum(SIZING_GROUPS), pipeSizingSchema.nullable()).optional(),
  }),
);

export const isAir = (m: PipeMedium) => m.endsWith('Air');
/** Skupina podkladů dimenzování; kanalizace a cirkulace žádnou nemají. */
export const sizingGroup = (m: PipeMedium): SizingGroup | null =>
  isAir(m)
    ? 'air'
    : m === 'irrigation'
      ? 'irrigation'
      : m === 'cold' || m === 'hot'
        ? 'water'
        : null;
/** Průtok vzduchu je v m³/h, kapalin v l/min. */
export const flowM3s = (medium: PipeMedium, flow: number) =>
  isAir(medium) ? flow / 3600 : flow / 60000;

export const unitsOf = (p: Project) => Object.values(p.units);
