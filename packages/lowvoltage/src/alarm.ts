import type { CatalogItem } from '@ed/catalog';
import {
  ALARM_CONNECTIONS,
  ALARM_TAMPERS,
  ALARM_ZONE_TYPES,
  type AlarmConnection,
  type AlarmLink,
  type AlarmTamper,
  type AlarmUnit,
  type AlarmZone,
  type AlarmZoneType,
  type Command,
  type CommandContext,
  CommandError,
  type Id,
  type IdGenerator,
  type Origin,
  type Project,
  defineCommand,
  bridgeAlarmBus,
  execute,
  isId,
} from '@ed/core';
import { distance, resolveDevice } from '@ed/geometry';
import type { Draft } from 'immer';
import { z } from 'zod';
import { deviceRooms } from './cabling';
import { guard, originFor } from './rack-commands';

/**
 * Zabezpečení (EZS, v2 S3): ústředna a expandéry, podsystémy, zóny a zapojení čidel do hvězdy
 * na vstupy, na sběrnici, na výstup nebo bezdrátově.
 */

type P = Project | Draft<Project>;
const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const text = z.string().trim().min(1);
const amount = z.number().nonnegative().nullable();

function own(
  ctx: CommandContext,
  e: { origin: Origin; locked: boolean },
  what: string,
  unlock = false,
) {
  guard(ctx, e, what);
  if (e.locked && !unlock) throw new CommandError(`${what}: položka je zamčená.`);
}
/** Hodnota z příkazu, jinak dosavadní, jinak výchozí. */
const keep = <T>(next: T | undefined, old: T | undefined, fallback: T): T =>
  next !== undefined ? next : old !== undefined ? old : fallback;
function positive(value: number | null | undefined, what: string) {
  if (value != null && !(Number.isFinite(value) && value >= 0))
    throw new CommandError(`${what} nesmí být záporné.`);
}
const mainUnit = (p: P, unitId: Id): AlarmUnit => {
  const unit = p.alarmUnits[unitId];
  if (!unit) throw new CommandError(`Jednotka EZS ${unitId} neexistuje.`);
  if (unit.panelId !== null) throw new CommandError(`${unit.label} je expandér, ne ústředna.`);
  return unit;
};
/** Ústředna, ke které jednotka patří. */
export const panelOf = (unit: Pick<AlarmUnit, 'id' | 'panelId'>): Id => unit.panelId ?? unit.id;

/** Volné vstupy jednotky; vstup zabírá čidlo i jeho samostatný tamper. */
export function freeInputs(p: P, unitId: Id, except?: Id): number[] {
  const unit = p.alarmUnits[unitId];
  if (!unit) return [];
  const used = new Set<number | null>();
  for (const l of Object.values(p.alarmLinks))
    if (l.unitId === unitId && l.id !== except) used.add(l.input).add(l.tamperInput);
  return Array.from({ length: unit.inputs }, (_, i) => i).filter((i) => !used.has(i));
}

export type AlarmUnitInput = {
  id?: Id | undefined;
  /** Prvek ústředny nebo expandéru ve výkresu; po založení se nemění. */
  deviceId?: Id | undefined;
  /** null = ústředna, jinak ústředna, ke které expandér patří. */
  panelId?: Id | null | undefined;
  label?: string | undefined;
  inputs?: number | undefined;
  /** Předchozí prvek na sběrnici; null = přímo z ústředny. Jen u expandéru. */
  afterDeviceId?: Id | null | undefined;
  standbyMa?: number | null | undefined;
  supplyMa?: number | null | undefined;
  batteryAh?: number | null | undefined;
  backupHours?: number | null | undefined;
  locked?: boolean | undefined;
};

/** Prvky, které na sběrnici této ústředny leží: čidla na sběrnici a expandéry. */
function busDevices(p: P, panelId: Id): Map<Id, Id | null> {
  const out = new Map<Id, Id | null>();
  for (const u of Object.values(p.alarmUnits))
    if (u.panelId === panelId) out.set(u.deviceId, u.afterDeviceId);
  for (const l of Object.values(p.alarmLinks)) {
    const unit = p.alarmUnits[l.unitId];
    if (l.connection === 'bus' && unit && panelOf(unit) === panelId)
      out.set(l.deviceId, l.afterDeviceId);
  }
  return out;
}
function checkBus(p: P, panelId: Id, deviceId: Id, after: Id | null) {
  const bus = busDevices(p, panelId);
  bus.set(deviceId, after);
  const seen = new Set<Id>([deviceId]);
  for (let cur = after; cur; cur = bus.get(cur) ?? null) {
    if (!bus.has(cur)) throw new CommandError('Předchozí prvek na této sběrnici není.');
    if (seen.has(cur)) throw new CommandError('Sběrnice by tvořila smyčku.');
    seen.add(cur);
  }
}

export const setAlarmUnit = defineCommand<AlarmUnitInput>(
  'alarmUnit.set',
  (d, p, ctx) => {
    const old = p.id ? d.alarmUnits[p.id] : undefined;
    if (old) own(ctx, old, 'Jednotka EZS', p.locked === false);
    const deviceId = old?.deviceId ?? p.deviceId;
    if (!deviceId || !d.devices[deviceId])
      throw new CommandError('Jednotka EZS potřebuje prvek ve výkresu.');
    if (old && p.deviceId && p.deviceId !== old.deviceId)
      throw new CommandError('Prvek jednotky nejde vyměnit, založte novou.');
    if (Object.values(d.alarmUnits).some((u) => u.deviceId === deviceId && u !== old))
      throw new CommandError('Prvek už jednotkou EZS je.');
    const unitId = p.id ?? ctx.ids.next();
    const panelId = keep(p.panelId, old?.panelId, null);
    if (old && panelId !== old.panelId)
      throw new CommandError('Ústřednu a expandér nejde zaměnit, založte novou jednotku.');
    if (panelId) mainUnit(d, panelId);
    const label = (p.label ?? old?.label ?? '').trim();
    if (!label) throw new CommandError('Jednotka EZS potřebuje označení.');
    if (Object.values(d.alarmUnits).some((u) => u.label === label && u !== old))
      throw new CommandError(`Označení ${label} už má jiná jednotka EZS.`);
    const inputs = p.inputs ?? old?.inputs ?? 0;
    if (!Number.isInteger(inputs) || inputs < 0 || inputs > 1000)
      throw new CommandError('Počet vstupů musí být celé číslo 0 až 1000.');
    for (const l of Object.values(d.alarmLinks))
      if (l.unitId === unitId && Math.max(l.input ?? -1, l.tamperInput ?? -1) >= inputs)
        throw new CommandError(`Na ${label} je obsazený vstup nad ${inputs}. Nejdřív ho uvolni.`);
    positive(p.standbyMa, 'Odběr');
    positive(p.supplyMa, 'Proud zdroje');
    positive(p.batteryAh, 'Kapacita baterie');
    positive(p.backupHours, 'Doba zálohy');
    const afterDeviceId = panelId ? keep(p.afterDeviceId, old?.afterDeviceId, null) : null;
    if (panelId) checkBus(d, panelId, deviceId, afterDeviceId);
    d.alarmUnits[unitId] = {
      id: unitId,
      origin: originFor(ctx),
      locked: p.locked ?? old?.locked ?? false,
      deviceId,
      panelId,
      label,
      inputs,
      afterDeviceId,
      standbyMa: keep(p.standbyMa, old?.standbyMa, null),
      supplyMa: keep(p.supplyMa, old?.supplyMa, null),
      batteryAh: keep(p.batteryAh, old?.batteryAh, null),
      backupHours: keep(p.backupHours, old?.backupHours, null),
    };
  },
  z.strictObject({
    id: id.optional(),
    deviceId: id.optional(),
    panelId: id.nullable().optional(),
    label: text.optional(),
    inputs: z.int().min(0).max(1000).optional(),
    afterDeviceId: id.nullable().optional(),
    standbyMa: amount.optional(),
    supplyMa: amount.optional(),
    batteryAh: amount.optional(),
    backupHours: amount.optional(),
    locked: z.boolean().optional(),
  }),
);

export const removeAlarmUnit = defineCommand<{ id: Id }>(
  'alarmUnit.remove',
  (d, p, ctx) => {
    const unit = d.alarmUnits[p.id];
    if (!unit) throw new CommandError(`Jednotka EZS ${p.id} neexistuje.`);
    own(ctx, unit, 'Jednotka EZS');
    const uses =
      Object.values(d.alarmLinks).some((l) => l.unitId === p.id) ||
      Object.values(d.alarmUnits).some((u) => u.panelId === p.id) ||
      Object.values(d.alarmZones).some((x) => x.panelId === p.id) ||
      Object.values(d.alarmPartitions).some((x) => x.panelId === p.id) ||
      Object.values(d.alarmLinks).some((l) => l.afterDeviceId === unit.deviceId) ||
      Object.values(d.alarmUnits).some((u) => u.afterDeviceId === unit.deviceId);
    if (uses)
      throw new CommandError(`${unit.label} se používá. Nejdřív odpoj čidla, zóny a expandéry.`);
    delete d.alarmUnits[p.id];
  },
  z.strictObject({ id }),
);

export type AlarmPartitionInput = {
  id?: Id | undefined;
  panelId?: Id | undefined;
  number?: number | undefined;
  name?: string | undefined;
  locked?: boolean | undefined;
};
const numberOf = (value: number | undefined, what: string) => {
  if (value === undefined || !Number.isInteger(value) || value < 1 || value > 9999)
    throw new CommandError(`Číslo ${what} musí být od 1.`);
  return value;
};

export const setAlarmPartition = defineCommand<AlarmPartitionInput>(
  'alarmPartition.set',
  (d, p, ctx) => {
    const old = p.id ? d.alarmPartitions[p.id] : undefined;
    if (old) own(ctx, old, 'Podsystém', p.locked === false);
    const panelId = old?.panelId ?? p.panelId;
    if (!panelId) throw new CommandError('Podsystém potřebuje ústřednu.');
    if (old && p.panelId && p.panelId !== panelId)
      throw new CommandError('Podsystém nejde přesunout k jiné ústředně.');
    mainUnit(d, panelId);
    const name = (p.name ?? old?.name ?? '').trim();
    if (!name) throw new CommandError('Podsystém potřebuje název.');
    const partitionId = p.id ?? ctx.ids.next();
    d.alarmPartitions[partitionId] = {
      id: partitionId,
      origin: originFor(ctx),
      locked: p.locked ?? old?.locked ?? false,
      panelId,
      number: numberOf(p.number ?? old?.number, 'podsystému'),
      name,
    };
  },
  z.strictObject({
    id: id.optional(),
    panelId: id.optional(),
    number: z.int().min(1).max(9999).optional(),
    name: text.optional(),
    locked: z.boolean().optional(),
  }),
);

export const removeAlarmPartition = defineCommand<{ id: Id }>(
  'alarmPartition.remove',
  (d, p, ctx) => {
    const x = d.alarmPartitions[p.id];
    if (!x) throw new CommandError(`Podsystém ${p.id} neexistuje.`);
    own(ctx, x, 'Podsystém');
    if (Object.values(d.alarmZones).some((v) => v.partitionIds.includes(p.id)))
      throw new CommandError(`Podsystém ${x.name} má zóny. Nejdřív je přeřaď.`);
    delete d.alarmPartitions[p.id];
  },
  z.strictObject({ id }),
);

export type AlarmZoneInput = {
  id?: Id | undefined;
  panelId?: Id | undefined;
  number?: number | undefined;
  name?: string | undefined;
  type?: AlarmZoneType | undefined;
  partitionIds?: Id[] | undefined;
  /** Skupinová adresa KNX, na kterou ústředna posílá stav zóny. */
  knxAddress?: string | null | undefined;
  locked?: boolean | undefined;
};

export const setAlarmZone = defineCommand<AlarmZoneInput>(
  'alarmZone.set',
  (d, p, ctx) => {
    const old = p.id ? d.alarmZones[p.id] : undefined;
    if (old) own(ctx, old, 'Zóna', p.locked === false);
    const panelId = old?.panelId ?? p.panelId;
    if (!panelId) throw new CommandError('Zóna potřebuje ústřednu.');
    if (old && p.panelId && p.panelId !== panelId)
      throw new CommandError('Zónu nejde přesunout k jiné ústředně.');
    mainUnit(d, panelId);
    const name = (p.name ?? old?.name ?? '').trim();
    if (!name) throw new CommandError('Zóna potřebuje název.');
    const type = p.type ?? old?.type ?? 'instant';
    if (!ALARM_ZONE_TYPES.includes(type)) throw new CommandError('Neznámý typ zóny.');
    const partitionIds = [...new Set(p.partitionIds ?? old?.partitionIds ?? [])];
    for (const x of partitionIds)
      if (d.alarmPartitions[x]?.panelId !== panelId)
        throw new CommandError('Podsystém nepatří k této ústředně.');
    const knxAddress = p.knxAddress === undefined ? (old?.knxAddress ?? null) : p.knxAddress;
    if (knxAddress !== null && !/^\d{1,2}\/\d\/\d{1,3}$/.test(knxAddress))
      throw new CommandError('Skupinovou adresu zapiš jako 1/2/3.');
    const zoneId = p.id ?? ctx.ids.next();
    d.alarmZones[zoneId] = {
      id: zoneId,
      origin: originFor(ctx),
      locked: p.locked ?? old?.locked ?? false,
      panelId,
      number: numberOf(p.number ?? old?.number, 'zóny'),
      name,
      type,
      partitionIds,
      knxAddress,
    };
  },
  z.strictObject({
    id: id.optional(),
    panelId: id.optional(),
    number: z.int().min(1).max(9999).optional(),
    name: text.optional(),
    type: z.enum(ALARM_ZONE_TYPES).optional(),
    partitionIds: z.array(id).optional(),
    knxAddress: z.string().nullable().optional(),
    locked: z.boolean().optional(),
  }),
);

export const removeAlarmZone = defineCommand<{ id: Id }>(
  'alarmZone.remove',
  (d, p, ctx) => {
    const x = d.alarmZones[p.id];
    if (!x) throw new CommandError(`Zóna ${p.id} neexistuje.`);
    own(ctx, x, 'Zóna');
    if (Object.values(d.alarmLinks).some((l) => l.zoneId === p.id))
      throw new CommandError(`Zóna ${x.number} má čidla. Nejdřív je přeřaď.`);
    delete d.alarmZones[p.id];
  },
  z.strictObject({ id }),
);

export type AlarmLinkInput = {
  id?: Id | undefined;
  deviceId?: Id | undefined;
  unitId?: Id | undefined;
  connection?: AlarmConnection | undefined;
  /** Vstup jednotky od 0; jen u zapojení na vstup. */
  input?: number | null | undefined;
  tamper?: AlarmTamper | undefined;
  tamperInput?: number | null | undefined;
  /** Předchozí prvek na sběrnici; null = přímo z jednotky. */
  afterDeviceId?: Id | null | undefined;
  zoneId?: Id | null | undefined;
  /** Odběr v klidu a při poplachu, mA; null = podle katalogu. */
  standbyMa?: number | null | undefined;
  alarmMa?: number | null | undefined;
  locked?: boolean | undefined;
};

export const setAlarmLink = defineCommand<AlarmLinkInput>(
  'alarmLink.set',
  (d, p, ctx) => {
    const old = p.id ? d.alarmLinks[p.id] : undefined;
    if (old) own(ctx, old, 'Zapojení čidla', p.locked === false);
    const deviceId = old?.deviceId ?? p.deviceId;
    const device = deviceId ? d.devices[deviceId] : undefined;
    if (!deviceId || !device) throw new CommandError('Zapojení potřebuje prvek ve výkresu.');
    if (old && p.deviceId && p.deviceId !== deviceId)
      throw new CommandError('Prvek zapojení nejde vyměnit, založte nové.');
    if (device.locked) throw new CommandError('Prvek je zamčený.');
    if (Object.values(d.alarmLinks).some((l) => l.deviceId === deviceId && l !== old))
      throw new CommandError('Prvek už je v EZS zapojený.');
    if (Object.values(d.alarmUnits).some((u) => u.deviceId === deviceId))
      throw new CommandError('Ústředna a expandér se jako čidlo nezapojují.');
    const unitId = p.unitId ?? old?.unitId;
    const unit = unitId ? d.alarmUnits[unitId] : undefined;
    if (!unitId || !unit) throw new CommandError('Zapojení potřebuje ústřednu nebo expandér.');
    const connection = p.connection ?? old?.connection ?? 'input';
    if (!ALARM_CONNECTIONS.includes(connection)) throw new CommandError('Neznámé zapojení.');
    const wired = connection === 'input';
    const linkId = p.id ?? ctx.ids.next();
    const same = old?.unitId === unitId && old.connection === connection;
    const input = wired ? keep(p.input, same ? old.input : undefined, null) : null;
    const tamper = wired ? (p.tamper ?? old?.tamper ?? 'none') : 'none';
    if (!ALARM_TAMPERS.includes(tamper)) throw new CommandError('Neznámé zapojení tamperu.');
    const tamperInput =
      tamper === 'separate' ? keep(p.tamperInput, same ? old.tamperInput : undefined, null) : null;
    if (wired && input === null) throw new CommandError('Vyberte vstup.');
    if (tamper === 'separate' && tamperInput === null)
      throw new CommandError('Vyberte vstup pro tamper.');
    const free = freeInputs(d, unitId, linkId);
    for (const i of [input, tamperInput])
      if (i !== null && !free.includes(i))
        throw new CommandError(
          i >= 0 && i < unit.inputs
            ? `Vstup ${i + 1} na ${unit.label} je obsazený.`
            : `Vstup ${i + 1} ${unit.label} nemá.`,
        );
    if (input !== null && input === tamperInput)
      throw new CommandError('Tamper potřebuje jiný vstup než čidlo.');
    const zoneId = keep(p.zoneId, old?.zoneId, null);
    if (zoneId && d.alarmZones[zoneId]?.panelId !== panelOf(unit))
      throw new CommandError('Zóna nepatří k této ústředně.');
    const afterDeviceId =
      connection === 'bus'
        ? keep(p.afterDeviceId, same ? old.afterDeviceId : undefined, null)
        : null;
    if (connection === 'bus') checkBus(d, panelOf(unit), deviceId, afterDeviceId);
    // prvky za odpojeným zůstanou na sběrnici za jeho předchůdcem
    if (old?.connection === 'bus' && !same) detachFromBus(ctx, d, old);
    positive(p.standbyMa, 'Odběr');
    positive(p.alarmMa, 'Odběr');
    const standbyMa = keep(p.standbyMa, old?.standbyMa, null);
    const alarmMa = keep(p.alarmMa, old?.alarmMa, null);
    d.alarmLinks[linkId] = {
      id: linkId,
      origin: originFor(ctx),
      locked: p.locked ?? old?.locked ?? false,
      deviceId,
      unitId,
      connection,
      input,
      tamper,
      tamperInput,
      afterDeviceId,
      zoneId,
      ...(standbyMa !== null && { standbyMa }),
      ...(alarmMa !== null && { alarmMa }),
    };
  },
  z.strictObject({
    id: id.optional(),
    deviceId: id.optional(),
    unitId: id.optional(),
    connection: z.enum(ALARM_CONNECTIONS).optional(),
    input: z.int().nonnegative().nullable().optional(),
    tamper: z.enum(ALARM_TAMPERS).optional(),
    tamperInput: z.int().nonnegative().nullable().optional(),
    afterDeviceId: id.nullable().optional(),
    zoneId: id.nullable().optional(),
    standbyMa: amount.optional(),
    alarmMa: amount.optional(),
    locked: z.boolean().optional(),
  }),
);

/** Vyřadí prvek ze sběrnice; zamčeného (automatika i ručního) souseda nepřepojí. */
function detachFromBus(ctx: CommandContext, d: Draft<Project>, l: Draft<AlarmLink>) {
  for (const x of [...Object.values(d.alarmLinks), ...Object.values(d.alarmUnits)])
    if (x.afterDeviceId === l.deviceId) own(ctx, x, 'Další prvek na sběrnici');
  bridgeAlarmBus(d, l.deviceId, l.afterDeviceId);
}

export const removeAlarmLink = defineCommand<{ id: Id }>(
  'alarmLink.remove',
  (d, p, ctx) => {
    const l = d.alarmLinks[p.id];
    if (!l) throw new CommandError(`Zapojení ${p.id} neexistuje.`);
    own(ctx, l, 'Zapojení čidla');
    if (d.devices[l.deviceId]?.locked) throw new CommandError('Prvek je zamčený.');
    detachFromBus(ctx, d, l);
    delete d.alarmLinks[p.id];
  },
  z.strictObject({ id }),
);

type ItemOf = (code: string) => CatalogItem | null;
const DETECTORS = ['ezsDetector', 'ezsContact'];
const FIELD = [...DETECTORS, 'ezsKeypad', 'ezsSiren'];

/** Prvky EZS, které se zapojují k ústředně. */
export const isAlarmDevice = (item: CatalogItem | null) => !!item && FIELD.includes(item.category);
export const isAlarmUnitDevice = (item: CatalogItem | null) => item?.category === 'alarmPanel';

/** Typ zóny, který čidlo kouře, plynu a vody potřebuje i v nestřeženém stavu. */
const ALWAYS: Partial<Record<string, AlarmZoneType>> = { smoke: 'fire', co: 'gas', flood: 'flood' };
const zoneTypeOf = (item: CatalogItem | null): AlarmZoneType =>
  ALWAYS[item?.lowVoltage?.alarm?.sensor ?? ''] ?? 'instant';

export type AlarmIssue =
  | 'noZone'
  | 'noTamper'
  | 'alsoKnx'
  | 'zoneType'
  | 'duplicateNumber'
  | 'emptyZone'
  | 'noPartition'
  | 'knxMissing';

/** Přehled EZS s nálezy. Nic nedoplňuje, chybějící zapojení vypíše. */
export function alarmReport(p: Project, itemOf: ItemOf) {
  const item = (deviceId: Id) => itemOf(p.devices[deviceId]?.catalogCode ?? '');
  const links = Object.values(p.alarmLinks);
  const linked = new Set(links.map((l) => l.deviceId));
  const units = Object.values(p.alarmUnits).sort((a, b) =>
    a.label.localeCompare(b.label, 'cs', { numeric: true }),
  );
  const knxDevices = new Set(Object.values(p.connections).map((c) => c.deviceId));
  const addresses = new Set(Object.values(p.groupAddresses).map((g) => g.address));
  const twice = (list: { panelId: Id; number: number }[]) => {
    const n = new Map<string, number>();
    for (const x of list)
      n.set(`${x.panelId}#${x.number}`, (n.get(`${x.panelId}#${x.number}`) ?? 0) + 1);
    return (x: { panelId: Id; number: number }) => n.get(`${x.panelId}#${x.number}`)! > 1;
  };
  const zones = Object.values(p.alarmZones);
  const partitions = Object.values(p.alarmPartitions);
  const [zoneTwice, partitionTwice] = [twice(zones), twice(partitions)];
  return {
    units: units.map((u) => ({
      ...u,
      usedInputs: u.inputs - freeInputs(p, u.id).length,
      devices: links.filter((l) => l.unitId === u.id).length,
    })),
    partitions: partitions
      .sort((a, b) => a.number - b.number)
      .map((x) => ({
        ...x,
        zones: zones.filter((v) => v.partitionIds.includes(x.id)).length,
        issues: (partitionTwice(x) ? ['duplicateNumber'] : []) as AlarmIssue[],
      })),
    zones: zones
      .sort((a, b) => a.number - b.number)
      .map((x) => {
        const issues: AlarmIssue[] = [];
        if (zoneTwice(x)) issues.push('duplicateNumber');
        if (!links.some((l) => l.zoneId === x.id)) issues.push('emptyZone');
        if (!x.partitionIds.length && partitions.some((v) => v.panelId === x.panelId))
          issues.push('noPartition');
        if (x.knxAddress && !addresses.has(x.knxAddress)) issues.push('knxMissing');
        return { ...x, detectors: links.filter((l) => l.zoneId === x.id).length, issues };
      }),
    links: links.map((l) => {
      const it = item(l.deviceId);
      const issues: AlarmIssue[] = [];
      const zone = l.zoneId ? p.alarmZones[l.zoneId] : undefined;
      if (it && DETECTORS.includes(it.category)) {
        if (!zone) issues.push('noZone');
        const need = ALWAYS[it.lowVoltage?.alarm?.sensor ?? ''];
        if (zone && need && zone.type !== need && zone.type !== '24h') issues.push('zoneType');
      }
      if (l.connection === 'input' && l.tamper === 'none') issues.push('noTamper');
      if (knxDevices.has(l.deviceId)) issues.push('alsoKnx');
      return { ...l, issues };
    }),
    /** Prvky EZS bez zapojení a prvky ústředny, ze kterých ještě není jednotka. */
    unlinked: Object.values(p.devices)
      .filter((d) => isAlarmDevice(itemOf(d.catalogCode)) && !linked.has(d.id))
      .map((d) => d.id),
    withoutUnit: Object.values(p.devices)
      .filter(
        (d) => isAlarmUnitDevice(itemOf(d.catalogCode)) && !units.some((u) => u.deviceId === d.id),
      )
      .map((d) => d.id),
  };
}
export type AlarmReport = ReturnType<typeof alarmReport>;

export interface AlarmProposal {
  commands: Command[];
  links: AlarmLink[];
  zones: AlarmZone[];
  /** noUnit = chybí ústředna, inputsFull = pro `count` prvků už není vstup. */
  warnings: { code: 'noUnit' | 'inputsFull'; count: number }[];
  preview: Project;
}

/**
 * Návrh zapojení nezapojených prvků: čidlo na nejbližší jednotku s volným vstupem a každé do
 * vlastní zóny, prvky sběrnice řetězem od ústředny, siréna na výstup. Existující zapojení nemění.
 * `only` omezí návrh na vybrané prvky.
 */
export function proposeAlarm(
  project: Project,
  { itemOf, ids, only }: { itemOf: ItemOf; ids: IdGenerator; only?: readonly Id[] },
): AlarmProposal {
  const ctx: CommandContext = { ids, actor: 'automation' };
  const commands: Command[] = [];
  let p = project;
  const run = (c: Command) => {
    p = execute(p, c, ctx).state;
    commands.push(c);
  };
  const { unlinked } = alarmReport(project, itemOf);
  const open = unlinked.filter((x) => !project.devices[x]!.locked && (!only || only.includes(x)));
  const result = (warnings: AlarmProposal['warnings']): AlarmProposal => ({
    commands,
    links: Object.values(p.alarmLinks).filter((l) => !project.alarmLinks[l.id]),
    zones: Object.values(p.alarmZones).filter((x) => !project.alarmZones[x.id]),
    warnings,
    preview: p,
  });
  const panels = Object.values(project.alarmUnits).filter((u) => u.panelId === null);
  if (!open.length) return result([]);
  if (!panels.length) return result([{ code: 'noUnit', count: open.length }]);

  const at = (deviceId: Id) => {
    const d = project.devices[deviceId]!;
    const pose = resolveDevice(project, d)?.pose;
    return { x: pose?.x ?? 0, y: pose?.y ?? 0, z: project.floors[d.floorId]?.elevationMm ?? 0 };
  };
  const gap = (a: Id, b: Id) => {
    const [u, v] = [at(a), at(b)];
    return distance(u, v) + Math.abs(u.z - v.z);
  };
  const nearest = <T extends { deviceId: Id }>(list: T[], to: Id) =>
    [...list].sort(
      (a, b) => gap(a.deviceId, to) - gap(b.deviceId, to) || (a.deviceId < b.deviceId ? -1 : 1),
    )[0];
  const rooms = deviceRooms(project, open);
  const item = (deviceId: Id) => itemOf(project.devices[deviceId]!.catalogCode);
  open.sort(
    (a, b) =>
      at(a).z - at(b).z ||
      (rooms.get(a) ?? '').localeCompare(rooms.get(b) ?? '', 'cs', { numeric: true }) ||
      a.localeCompare(b),
  );
  const zoneFor = (deviceId: Id, panelId: Id): Id | null => {
    const it = item(deviceId);
    if (!it || !DETECTORS.includes(it.category)) return null;
    const used = new Set(
      Object.values(p.alarmZones).flatMap((x) => (x.panelId === panelId ? [x.number] : [])),
    );
    let number = 1;
    while (used.has(number)) number++;
    const zoneId = ids.next();
    run(
      setAlarmZone({
        id: zoneId,
        panelId,
        number,
        name: [rooms.get(deviceId), it.name].filter(Boolean).join(' · '),
        type: zoneTypeOf(it),
      }),
    );
    return zoneId;
  };
  const connect = (deviceId: Id, unit: AlarmUnit, rest: AlarmLinkInput) =>
    run(
      setAlarmLink({
        id: ids.next(),
        deviceId,
        unitId: unit.id,
        zoneId: zoneFor(deviceId, panelOf(unit)),
        ...rest,
      }),
    );

  let full = 0;
  const bus: Id[] = [];
  for (const deviceId of open) {
    const it = item(deviceId)!;
    const lv = it.lowVoltage;
    if (lv?.alarm?.wireless)
      connect(deviceId, nearest(panels, deviceId)!, { connection: 'wireless' });
    else if (it.category === 'ezsKeypad' || lv?.ezsBus) bus.push(deviceId);
    else if (it.category === 'ezsSiren')
      connect(deviceId, nearest(panels, deviceId)!, { connection: 'output' });
    else {
      const unit = nearest(
        Object.values(p.alarmUnits).filter((u) => freeInputs(p, u.id).length),
        deviceId,
      );
      if (unit) connect(deviceId, unit, { connection: 'input', input: freeInputs(p, unit.id)[0]! });
      else full++;
    }
  }
  // sběrnice: vždy nejbližší další prvek ke konci řetězu své ústředny
  const ends = new Map(panels.map((u) => [u.id, u.deviceId]));
  while (bus.length) {
    const [best] = panels
      .flatMap((u) => bus.map((deviceId) => ({ u, deviceId, gap: gap(ends.get(u.id)!, deviceId) })))
      .sort((a, b) => a.gap - b.gap || (a.deviceId < b.deviceId ? -1 : 1));
    const { u, deviceId } = best!;
    const end = ends.get(u.id)!;
    connect(deviceId, u, { connection: 'bus', afterDeviceId: end === u.deviceId ? null : end });
    ends.set(u.id, deviceId);
    bus.splice(bus.indexOf(deviceId), 1);
  }
  return result(full ? [{ code: 'inputsFull', count: full }] : []);
}
