import { type DinProduct, dinProduct } from '@ed/catalog';
import {
  dropDrawnCables,
  NO_OUTPUT_KINDS,
  type ActuatorChannelType,
  type CommandContext,
  type Connection,
  type ConnectionTarget,
  type ControlFunction,
  type KeyBinding,
  type KeyAction,
  type ControlTarget,
  knxFunctionActions,
  type Id,
  type Origin,
  type LinePhase,
  type PanelDevice,
  type PanelDeviceKind,
  type PanelEnclosure,
  type Project,
  CommandError,
  LINE_PHASES,
  bridgeLead,
  connectionOfDevice,
  dropCableShape,
  defineCommand,
  isId,
  sameAssembly,
  removePanelCascade,
  removePanelDeviceCascade,
} from '@ed/core';
import type { Draft } from 'immer';
import { z } from 'zod';
import { railDevices } from './dc-fuse';
import { placeAtSlot, previewPanelLayout } from './panel/commands';
import { firstFreeSlot, railWidth } from './panel/layout';
import { copyPanelDeviceLabel } from './labels';
import { isLedActuator, supplyKinds } from './panel/supply';

/**
 * Příkazy rozvaděčů a propojení (M3a). Kontrolují strukturu (existence, cykly, rozsah kanálů);
 * vhodnost cíle podle druhu prvku je pravidlo `connectRule`, které volá UI i automatika.
 */

type D = Draft<Project>;

const originFor = (ctx: CommandContext, origin?: Origin): Origin =>
  origin ?? (ctx.actor === 'automation' ? 'auto' : 'manual');

function panelOf(d: D, id: Id) {
  const p = d.panels[id];
  if (!p) throw new CommandError(`Rozvaděč ${id} neexistuje.`);
  return p;
}

function panelDeviceOf(d: D, id: Id) {
  const pd = d.panelDevices[id];
  if (!pd) throw new CommandError(`Přístroj ${id} neexistuje.`);
  return pd;
}

/** Počet vývodů / kanálů přístroje: přístroj bez vývodu 0 (`NO_OUTPUT_KINDS`), jistič a RCBO 1, aktor podle kanálů. */
export function outputCount(pd: Pick<PanelDevice, 'kind' | 'channels'>): number {
  if (NO_OUTPUT_KINDS.includes(pd.kind)) return 0;
  if (pd.kind === 'knxActuator') return pd.channels ?? 0;
  return 1;
}

/** Počet vstupů přístroje pro bezpotenciálové kontakty (binární vstup), jinak 0. */
export function inputCount(pd: Pick<PanelDevice, 'kind' | 'channels'>): number {
  return pd.kind === 'knxBinaryInput' ? (pd.channels ?? 0) : 0;
}

/** Počet svorek, na které jde připojit prvek z půdorysu: vývody, kanály, nebo vstupy. */
export const terminalCount = (pd: Pick<PanelDevice, 'kind' | 'channels'>): number =>
  outputCount(pd) + inputCount(pd);

/** Nadřazený bod připojení prvku (nebo null). */
function upstreamDevice(p: Project | D, deviceId: Id): Id | null {
  const c = connectionOfDevice(p, deviceId);
  return c?.to.kind === 'device' ? c.to.deviceId : null;
}

/** Vznikl by připojením prvku na cíl cyklus (cíl leží za prvkem v řetězu)? */
export function wouldCreateCycle(p: Project, deviceId: Id, to: ConnectionTarget): boolean {
  if (to.kind !== 'device') return false;
  const seen = new Set<Id>();
  let cur: Id | null = to.deviceId;
  while (cur && !seen.has(cur)) {
    if (cur === deviceId) return true;
    seen.add(cur);
    cur = upstreamDevice(p, cur);
  }
  return false;
}

function checkTarget(d: D, deviceId: Id, to: ConnectionTarget | ControlTarget): void {
  if (to.kind === 'device') {
    if (!d.devices[to.deviceId]) throw new CommandError(`Prvek ${to.deviceId} neexistuje.`);
    if (to.deviceId === deviceId) throw new CommandError('Prvek nelze připojit sám na sebe.');
    return;
  }
  if (to.kind === 'function') {
    if (!d.knxFunctions[to.functionId]) throw new CommandError('Funkce KNX neexistuje.');
    return;
  }
  const pd = panelDeviceOf(d, to.panelDeviceId);
  // na vstup vede kontakt; ovládat vstup nejde
  const n = to.kind === 'channel' ? outputCount(pd) : terminalCount(pd);
  if (to.kind === 'panelDevice' && pd.kind === 'knxBinaryInput' && pd.channels === null)
    throw new CommandError(`Binární vstup ${pd.label} nemá zadaný počet vstupů.`);
  if (n === 0 && pd.kind === 'rcd')
    throw new CommandError('Chránič nemá vývod – připojte prvek k jističi pod ním.');
  if (
    !Number.isInteger(to.channel) ||
    to.channel < 1 ||
    (pd.kind !== 'knxActuator' && to.channel > n)
  )
    throw new CommandError(`Přístroj ${pd.label} nemá vývod ${to.channel}.`);
  if (pd.kind === 'knxActuator' && pd.channels !== null && to.channel > pd.channels)
    throw new CommandError(`Aktor ${pd.label} nemá kanál ${to.channel}.`);
  if (to.kind === 'panelDevice' && to.more?.length) {
    if (pd.kind !== 'knxActuator') throw new CommandError('Kanály dalších barev má jen KNX aktor.');
    const all = [to.channel, ...to.more];
    const bad = all.find(
      (c) => !Number.isInteger(c) || c < 1 || (pd.channels !== null && c > pd.channels),
    );
    if (bad !== undefined) throw new CommandError(`Aktor ${pd.label} nemá kanál ${bad}.`);
    if (new Set(all).size !== all.length)
      throw new CommandError('Každá barva pásku musí mít vlastní kanál.');
  }
}

// ---------------------------------------------------------------- rozvaděč

/** Skříň bez zadaných hodnot (M5 Q30). */
export const EMPTY_ENCLOSURE: PanelEnclosure = {
  rows: null,
  modulesPerRow: null,
  mounting: null,
  reservePct: null,
  manufacturer: null,
  type: null,
  dimensionsMm: null,
  ip: null,
  maxCurrentA: null,
  modulesExtra: null,
  reserveNotes: [],
};

export const createPanel = defineCommand<{
  deviceId: Id;
  label: string;
  fedFrom?: Id | null;
  id?: Id;
  origin?: Origin;
}>('panel.create', (d, p, ctx) => {
  if (!d.devices[p.deviceId]) throw new CommandError(`Prvek ${p.deviceId} neexistuje.`);
  if (Object.values(d.panels).some((x) => x.deviceId === p.deviceId))
    throw new CommandError('Prvek už je rozvaděčem.');
  if (connectionOfDevice(d, p.deviceId))
    throw new CommandError('Připojený prvek nemůže být rozvaděčem.');
  const id = p.id ?? ctx.ids.next();
  if (d.panels[id]) throw new CommandError(`Rozvaděč ${id} už existuje.`);
  if (p.fedFrom) panelOf(d, p.fedFrom);
  d.panels[id] = {
    id,
    origin: originFor(ctx, p.origin),
    locked: false,
    deviceId: p.deviceId,
    label: p.label.trim(),
    fedFrom: p.fedFrom ?? null,
    feedDeviceId: null,
    floorIds: null,
    enclosure: { ...EMPTY_ENCLOSURE },
  };
});

/** Je `ancestor` nad `panelId` v řetězu napájení rozvaděčů? */
function feedsInto(d: D, ancestor: Id, panelId: Id): boolean {
  const seen = new Set<Id>();
  let cur: Id | null = ancestor;
  while (cur && !seen.has(cur)) {
    if (cur === panelId) return true;
    seen.add(cur);
    cur = d.panels[cur]?.fedFrom ?? null;
  }
  return false;
}

export const updatePanel = defineCommand<{
  id: Id;
  label?: string;
  fedFrom?: Id | null;
  floorIds?: Id[] | null;
}>('panel.update', (d, { id, label, fedFrom, floorIds }) => {
  const p = panelOf(d, id);
  if (floorIds !== undefined) {
    if (floorIds !== null && floorIds.some((f) => !d.floors[f]))
      throw new CommandError('Podlaží neexistuje.');
    p.floorIds = floorIds === null ? null : [...new Set(floorIds)];
  }
  if (label !== undefined) p.label = label.trim();
  if (fedFrom !== undefined) {
    if (fedFrom !== null) {
      panelOf(d, fedFrom);
      if (feedsInto(d, fedFrom, id))
        throw new CommandError('Rozvaděč nemůže být napájen sám ze sebe.');
    }
    if (p.fedFrom !== fedFrom) dropDrawnCables(d, p.deviceId);
    p.fedFrom = fedFrom;
    // zvolený vývod musí patřit novému nadřazenému rozvaděči
    if (p.feedDeviceId && d.panelDevices[p.feedDeviceId]?.panelId !== fedFrom)
      p.feedDeviceId = null;
  }
});

export const removePanel = defineCommand<{ id: Id }>('panel.remove', (d, { id }) => {
  panelOf(d, id);
  removePanelCascade(d, id);
});

// ---------------------------------------------------------------- přístroje

export interface PanelDeviceFields {
  label?: string;
  characteristic?: string | null;
  ratedCurrentA?: number | null;
  poles?: number | null;
  phases?: LinePhase[] | null;
  residualMa?: number | null;
  rcdType?: string | null;
  rcdId?: Id | null;
  channelType?: ActuatorChannelType | null;
  channels?: number | null;
  supplyId?: Id | null;
  /** Žaluziový aktor: jistič každého kanálu (index = kanál − 1); null = jistič aktoru. */
  channelSupplies?: (Id | null)[];
  busCurrentMa?: number | null;
  /** Zdroj 12/24 V DC: výstupní napětí, V, a výkon, W. */
  dcVoltageV?: number | null;
  dcPowerW?: number | null;
  /** Zdroj 12/24 V DC: paralelní provoz s ostatními takovými zdroji. */
  parallel?: boolean;
  /** LED aktor: nejvyšší proud kanálu, A. */
  channelMaxA?: number | null;
  /** LED aktor: nejvyšší celkový proud a pojistka v přívodu V+, A. */
  inputMaxA?: number | null;
  fuseA?: number | null;
  /** Šířka v modulech (TE); null = výchozí podle druhu a pólů. */
  modules?: number | null;
  description?: string | null;
  breakingKa?: number | null;
  feederCable?: string | null;
  note?: string | null;
}

/** Napájení, které po změně druhu přístroje nebo kanálů nedává smysl, se zruší. */
function dropStaleSupply(d: D, pd: Draft<PanelDevice>): void {
  const s = pd.supplyId ? d.panelDevices[pd.supplyId] : undefined;
  if (s && !supplyKinds(pd).includes(s.kind)) pd.supplyId = null;
}

function checkRef(d: D, pd: Draft<PanelDevice>, key: 'rcdId' | 'supplyId'): void {
  const ref = pd[key];
  if (ref === null) return;
  const t = panelDeviceOf(d, ref);
  if (ref === pd.id) throw new CommandError('Přístroj nemůže odkazovat sám na sebe.');
  if (key === 'rcdId' && t.kind !== 'rcd')
    throw new CommandError(`${t.label} není proudový chránič.`);
  if (key === 'supplyId' && !supplyKinds(pd).includes(t.kind))
    throw new CommandError(`${t.label} není ${isLedActuator(pd) ? 'zdroj 12/24 V DC' : 'jistič'}.`);
}

export function applyFields(d: D, pd: Draft<PanelDevice>, f0: PanelDeviceFields): void {
  let f = f0;
  const nn = (v: number | null | undefined, name: string) => {
    if (v !== undefined && v !== null && !(v > 0))
      throw new CommandError(`${name} musí být kladné číslo.`);
  };
  nn(f.ratedCurrentA, 'Jmenovitý proud');
  nn(f.residualMa, 'Reziduální proud');
  nn(f.busCurrentMa, 'Odběr ze sběrnice');
  nn(f.dcVoltageV, 'Výstupní napětí');
  nn(f.dcPowerW, 'Výkon zdroje');
  nn(f.channelMaxA, 'Nejvyšší proud kanálu');
  nn(f.inputMaxA, 'Nejvyšší proud aktoru');
  nn(f.fuseA, 'Pojistka');
  nn(f.modules, 'Šířka v modulech');
  nn(f.breakingKa, 'Vypínací schopnost');
  if (f.poles !== undefined && f.poles !== null && !(Number.isInteger(f.poles) && f.poles > 0))
    throw new CommandError('Počet pólů musí být kladné celé číslo.');
  if (f.phases !== undefined && f.phases !== null) {
    const ok =
      f.phases.length >= 1 &&
      f.phases.every((x) => (LINE_PHASES as readonly string[]).includes(x)) &&
      new Set(f.phases).size === f.phases.length;
    if (!ok) throw new CommandError('Fáze přístroje musí být 1 až 3 různé z L1, L2, L3.');
    f = { ...f, phases: [...f.phases].sort() };
  }
  if (f.channels !== undefined && f.channels !== null) {
    if (!(Number.isInteger(f.channels) && f.channels > 0))
      throw new CommandError('Počet kanálů musí být kladné celé číslo.');
    const used = usedChannels(d, pd.id);
    if (used.some((c) => c > f.channels!))
      throw new CommandError(`Kanál ${Math.max(...used)} je obsazený – nelze snížit počet kanálů.`);
  }
  if (f.channels === null && pd.kind === 'knxBinaryInput' && usedChannels(d, pd.id).length > 0)
    throw new CommandError('Na vstupech jsou připojené kontakty – počet vstupů nelze smazat.');
  for (const [k, v] of Object.entries(f))
    if (v !== undefined) (pd as Record<string, unknown>)[k] = v;
  if (f.label !== undefined) pd.label = f.label.trim();
  checkRef(d, pd, 'rcdId');
  if (f.supplyId === undefined) dropStaleSupply(d, pd);
  checkRef(d, pd, 'supplyId');
  checkChannelSupplies(d, pd);
}

/**
 * Jistič u jednotlivých kanálů má jen žaluziový aktor a musí to být jistič. Kanály nad počet
 * kanálů a koncové prázdné položky se zahodí; jiný aktor je ztratí celé.
 */
function checkChannelSupplies(d: D, pd: Draft<PanelDevice>): void {
  if (pd.kind !== 'knxActuator' || pd.channelType !== 'blind') {
    delete pd.channelSupplies;
    return;
  }
  const list = pd.channelSupplies;
  if (!list) return;
  list.splice(pd.channels ?? list.length);
  for (const [i, s] of list.entries()) {
    if (s === undefined) list[i] = null;
    if (!s) continue;
    const t = panelDeviceOf(d, s);
    if (t.kind !== 'breaker' && t.kind !== 'rcbo')
      throw new CommandError(`${t.label} není jistič.`);
  }
  while (list.length && list[list.length - 1] === null) list.pop();
  if (!list.length) delete pd.channelSupplies;
}

function usedChannels(d: D | Project, panelDeviceId: Id): number[] {
  const out: number[] = [];
  for (const c of Object.values(d.connections))
    if (c.to.kind === 'panelDevice' && c.to.panelDeviceId === panelDeviceId)
      out.push(c.to.channel, ...(c.to.more ?? []));
  for (const l of Object.values(d.controlLinks))
    if (l.target.kind === 'channel' && l.target.panelDeviceId === panelDeviceId)
      out.push(l.target.channel);
  return out;
}

export const addPanelDevice = defineCommand<
  PanelDeviceFields & {
    modelCode?: string;
    panelId: Id;
    kind: PanelDeviceKind;
    id?: Id;
    origin?: Origin;
    /** Umístit rovnou na první volné místo lišty (bez přesunu ostatních přístrojů). */
    place?: boolean;
    /** Umístit na dané místo lišty (přetažení); sousední přístroje se rozestoupí. */
    slot?: { row: number; index: number };
  }
>(
  'panelDevice.add',
  (d, { panelId, kind, id: given, origin, place, slot, modelCode, ...fields }, ctx) => {
    panelOf(d, panelId);
    const id = given ?? ctx.ids.next();
    if (d.panelDevices[id]) throw new CommandError(`Přístroj ${id} už existuje.`);
    d.panelDevices[id] = {
      id,
      origin: originFor(ctx, origin),
      locked: false,
      panelId,
      label: '',
      kind,
      characteristic: null,
      ratedCurrentA: null,
      poles: null,
      phases: null,
      residualMa: null,
      rcdType: null,
      rcdId: null,
      channelType: null,
      channels: null,
      supplyId: null,
      busCurrentMa: null,
      modules: null,
      slot: null,
      description: null,
      breakingKa: null,
      feederCable: null,
      note: null,
      confidence: null,
      reason: null,
      review: null,
    };
    if (modelCode !== undefined) {
      const model = dinProduct(d, modelCode);
      if (!model || model.kind !== kind)
        throw new CommandError('Neznámý nebo neodpovídající model DIN ' + modelCode);
      d.panelDevices[id]!.modelCode = modelCode;
      Object.assign(fields, model.parameters);
    }
    applyFields(d, d.panelDevices[id]!, fields);
    if (slot) placeAtSlot(d, id, slot.row, slot.index, ctx);
    else if (place) placeOnFreeSlot(d, id);
  },
);

/** Poloha nového přístroje: první volné místo ve skříni (nezadaná → náhledová velikost). */
export function placeOnFreeSlot(d: Draft<Project>, id: Id) {
  const pd = d.panelDevices[id]!;
  const e = d.panels[pd.panelId]!.enclosure;
  const preview =
    e.rows === null || e.modulesPerRow === null
      ? previewPanelLayout(d as Project, pd.panelId)
      : null;
  const rows = e.rows ?? preview?.rows ?? 1;
  const perRow = e.modulesPerRow ?? preview?.modulesPerRow ?? 12;
  const occupied = railDevices(d as Project, pd.panelId)
    .filter((o) => o.id !== id && o.slot)
    .map((o) => ({ row: o.slot!.row, index: o.slot!.index, w: railWidth(o) }));
  const at = firstFreeSlot(occupied, rows, perRow, railWidth(pd));
  pd.slot = at ? { ...at, manual: false } : null;
}

export const updatePanelDevice = defineCommand<PanelDeviceFields & { id: Id }>(
  'panelDevice.update',
  (d, { id, ...fields }, ctx) => {
    const pd = panelDeviceOf(d, id);
    applyFields(d, pd, fields);
    // jiné parametry než v technickém listu = už to není tento výrobek
    const model = dinProduct(d, pd.modelCode);
    if (model && !matchesDinProduct(pd, model)) delete pd.modelCode;
    // ruční úprava navrženého přístroje ho převezme (opakovaný návrh ho už nesmaže)
    if (ctx.actor === 'user') pd.origin = 'manual';
  },
);

/** Má přístroj všechny parametry, které výrobek udává? */
export const matchesDinProduct = (
  pd: Pick<PanelDevice, 'kind'> & Partial<PanelDevice>,
  model: DinProduct,
): boolean =>
  pd.kind === model.kind &&
  Object.entries(model.parameters).every(
    ([k, v]) => v == null || pd[k as keyof typeof model.parameters] === v,
  );

export type ModelField = keyof DinProduct['parameters'];
/** Co přiřazení výrobku na přístroji změní a které zadané hodnoty zůstanou. */
export function modelEffect(pd: PanelDevice, model: DinProduct) {
  const changed: { key: ModelField; from: string | number | null; to: string | number }[] = [];
  const kept: { key: ModelField; value: string | number }[] = [];
  const keys = new Set([...MODEL_FIELDS, ...(Object.keys(model.parameters) as ModelField[])]);
  for (const key of keys) {
    const from = pd[key] ?? null;
    const to = model.parameters[key] ?? null;
    if (to !== null && to !== from) changed.push({ key, from, to });
    else if (to === null && from !== null) kept.push({ key, value: from });
  }
  return { changed, kept };
}
const MODEL_FIELDS: ModelField[] = [
  'modules',
  'poles',
  'ratedCurrentA',
  'breakingKa',
  'characteristic',
  'residualMa',
  'rcdType',
  'channels',
  'channelType',
  'busCurrentMa',
  'dcPowerW',
  'dcVoltageV',
  'channelMaxA',
  'inputMaxA',
];

/**
 * Přiřadí osazenému přístroji konkrétní výrobek a převezme jeho parametry; připojené prvky, poloha
 * a chránič zůstanou. null = zrušit výrobek, parametry zůstanou.
 */
export const setPanelDeviceModel = defineCommand<{ id: Id; modelCode: string | null }>(
  'panelDevice.setModel',
  (d, { id, modelCode }, ctx) => {
    const pd = panelDeviceOf(d, id);
    if (pd.locked) throw new CommandError(`${pd.label} je zamčený.`);
    if (modelCode === null) delete pd.modelCode;
    else {
      const model = dinProduct(d, modelCode);
      if (!model || model.kind !== pd.kind)
        throw new CommandError('Neznámý nebo neodpovídající model DIN ' + modelCode);
      const known = Object.entries(model.parameters).filter(([, v]) => v != null);
      applyFields(d, pd, Object.fromEntries(known) as PanelDeviceFields);
      pd.modelCode = modelCode;
    }
    if (ctx.actor === 'user') pd.origin = 'manual';
  },
  z.strictObject({
    id: z.string().refine((v): v is Id => isId(v), 'Neplatné ID'),
    modelCode: z.string().min(1).nullable(),
  }),
);

/**
 * Výměna druhu přístroje („Nahradit…“): připojené prvky zůstanou, pokud se na nový druh
 * vejdou; jinak příkaz odmítne.
 */
export const replacePanelDevice = defineCommand<
  PanelDeviceFields & { id: Id; kind: PanelDeviceKind }
>('panelDevice.replace', (d, { id, kind, ...fields }, ctx) => {
  const pd = panelDeviceOf(d, id);
  if (ctx.actor === 'user') pd.origin = 'manual';
  const next = { kind, channels: fields.channels !== undefined ? fields.channels : pd.channels };
  const used = usedChannels(d, id);
  // binární vstup nic nespíná – spotřebiče z aktoru na něm zůstat nesmí, ani kontakty na vývodu
  const swapsRole = (kind === 'knxBinaryInput') !== (pd.kind === 'knxBinaryInput');
  const n = kind === 'knxActuator' && next.channels === null ? Infinity : terminalCount(next);
  if (used.some((c) => swapsRole || c > n))
    throw new CommandError('Nový přístroj nemá dost vývodů pro připojené prvky.');
  if (pd.kind !== kind) {
    delete pd.modelCode;
    delete pd.protection;
  }
  pd.kind = kind;
  if (kind !== 'knxActuator') {
    pd.channelType = null;
    // binární vstup má také kanály (vstupy), jejich počet zůstane
    if (kind !== 'knxBinaryInput') pd.channels = null;
    pd.supplyId = null;
  }
  if (kind !== 'knxActuator') {
    delete pd.channelSupplies;
    delete pd.channelMaxA;
    delete pd.inputMaxA;
    delete pd.fuseA;
    delete pd.fuseSlot;
  }
  if (kind !== 'dcSupply') {
    delete pd.dcVoltageV;
    delete pd.dcPowerW;
    delete pd.parallel;
  }
  if (kind !== 'rcd' && kind !== 'rcbo') {
    pd.residualMa = null;
    pd.rcdType = null;
  }
  if (kind === 'rcd' || kind === 'knxActuator') pd.characteristic = null;
  applyFields(d, pd, fields);
  if (kind !== 'rcd')
    for (const o of Object.values(d.panelDevices)) if (o.rcdId === id) o.rcdId = null;
  for (const o of Object.values(d.panelDevices)) if (o.supplyId === id) dropStaleSupply(d, o);
});

/**
 * Kopie přístroje se stejným nastavením (i chránič, napájení a fáze obvodu) na první volné místo
 * lišty. Připojené prvky, popis, kabel vývodu a adresa na sběrnici patří původnímu přístroji.
 */
export const duplicatePanelDevice = defineCommand<{ id: Id; newId?: Id }>(
  'panelDevice.duplicate',
  (d, { id, newId }, ctx) => {
    const source = panelDeviceOf(d, id);
    const copyId = newId ?? ctx.ids.next();
    if (d.panelDevices[copyId]) throw new CommandError(`Přístroj ${copyId} už existuje.`);
    d.panelDevices[copyId] = {
      ...source,
      id: copyId,
      origin: originFor(ctx),
      locked: false,
      label: copyPanelDeviceLabel(d as Project, source as PanelDevice),
      phases: source.phases ? [...source.phases] : null,
      slot: null,
      description: null,
      feederCable: null,
      note: null,
      confidence: null,
      reason: null,
      review: null,
    };
    delete d.panelDevices[copyId]!.fuseSlot;
    // měření a doklady k předřazeným přístrojům patří původnímu místu
    const copied = d.panelDevices[copyId]!;
    delete copied.protection;
    if (source.protection?.breaking || source.protection?.spd)
      copied.protection = {
        ...(source.protection.breaking && { breaking: { ...source.protection.breaking } }),
        ...(source.protection.spd && { spd: { ...source.protection.spd } }),
      };
    if (source.slot) placeOnFreeSlot(d, copyId);
    const circuit = Object.values(d.circuits).find((c) => c.panelDeviceId === id && c.phase);
    if (circuit) {
      const cid = ctx.ids.next();
      d.circuits[cid] = {
        ...circuit,
        id: cid,
        origin: originFor(ctx),
        locked: false,
        panelDeviceId: copyId,
      };
      // příkon a soudobost patří spotřebě původního vývodu
      delete d.circuits[cid]!.installedW;
      delete d.circuits[cid]!.demandFactor;
    }
  },
);

export const removePanelDevice = defineCommand<{ id: Id }>('panelDevice.remove', (d, { id }) => {
  panelDeviceOf(d, id);
  removePanelDeviceCascade(d, id);
});

// ---------------------------------------------------------------- připojení

/**
 * Připojí prvek k vývodu/kanálu přístroje nebo k předchozímu prvku obvodu. Existující připojení
 * nahradí (automatika ruční nebo zamčené nepřepíše – hlídá `execute`).
 */
export const connectDevice = defineCommand<{
  deviceId: Id;
  to: ConnectionTarget;
  /** Schodišťové zapojení spínačů řazení 6 a 7 (svorka na svorku). */
  traveller?: boolean;
  id?: Id;
  origin?: Origin;
}>('connection.set', (d, { deviceId: asked, to, traveller, id: given, origin }, ctx) => {
  if (!d.devices[asked]) throw new CommandError(`Prvek ${asked} neexistuje.`);
  // člen rámečku propojený uvnitř krabice se připojuje přes vedoucího člena (rámeček jednou)
  const deviceId =
    to.kind === 'device' && sameAssembly(d, asked, to.deviceId) ? asked : bridgeLead(d, asked);
  if (Object.values(d.panels).some((p) => p.deviceId === deviceId))
    throw new CommandError('Rozvaděč se nepřipojuje – nastavte, odkud je napájen.');
  checkTarget(d, deviceId, to);
  if (to.kind === 'device' && Object.values(d.panels).some((p) => p.deviceId === to.deviceId))
    throw new CommandError('K rozvaděči se připojuje přes jeho přístroj.');
  if (wouldCreateCycle(d as Project, deviceId, to))
    throw new CommandError('Připojení by vytvořilo smyčku v obvodu.');
  const existing = connectionOfDevice(d, deviceId);
  if (existing) {
    // tvar kabelu nakreslil uživatel, automatika ho nemaže
    if (ctx.actor === 'user') dropCableShape(d, existing, to);
    existing.to = { ...to };
    if (traveller && to.kind === 'device') existing.traveller = true;
    else delete existing.traveller;
    existing.origin = originFor(ctx, origin);
    return;
  }
  const id = given ?? ctx.ids.next();
  if (d.connections[id]) throw new CommandError(`Připojení ${id} už existuje.`);
  d.connections[id] = {
    id,
    origin: originFor(ctx, origin),
    locked: false,
    deviceId,
    to: { ...to },
    ...(traveller && to.kind === 'device' ? { traveller: true as const } : {}),
  };
});

export const disconnectDevice = defineCommand<{ deviceId: Id }>(
  'connection.remove',
  (d, { deviceId }, ctx) => {
    const c = connectionOfDevice(d, deviceId);
    if (!c) throw new CommandError('Prvek není připojený.');
    if (ctx.actor === 'user') dropCableShape(d, c, null);
    delete d.connections[c.id];
  },
);

/** Chráněným větvím ponecháme i přívod až do rozvaděče. */
export function removableConnections(p: Project) {
  const all = Object.values(p.connections);
  const feeds = new Map(all.map((c) => [c.deviceId, c]));
  const keep = new Set<Id>();
  const locked = (id: Id) => {
    const device = p.devices[id];
    const placement = device?.placement;
    return (
      device?.locked ||
      (placement?.kind === 'assembly' && p.assemblies[placement.assemblyId]?.locked)
    );
  };
  const fixed = new Set(
    Object.values(p.cables)
      .filter((k) => (k.kind === 'power' || k.kind === 'signal') && (k.locked || k.frozen))
      .map((k) => k.deviceId),
  );
  for (const c of all) {
    if (
      !c.locked &&
      !locked(c.deviceId) &&
      !fixed.has(c.deviceId) &&
      !(c.to.kind === 'device' ? locked(c.to.deviceId) : p.panelDevices[c.to.panelDeviceId]?.locked)
    )
      continue;
    let feed = feeds.get(c.deviceId);
    while (feed && !keep.has(feed.id)) {
      keep.add(feed.id);
      feed = feed.to.kind === 'device' ? feeds.get(feed.to.deviceId) : undefined;
    }
  }
  return all.filter((c) => !keep.has(c.id));
}

export const disconnectAll = defineCommand<Record<string, never>>(
  'connection.removeAll',
  (d, _payload, ctx) => {
    if (ctx.actor !== 'user')
      throw new CommandError('Hromadné odpojení vyžaduje potvrzení uživatele.');
    for (const c of removableConnections(d)) {
      dropCableShape(d, c, null);
      delete d.connections[c.id];
    }
  },
  z.strictObject({}),
);

/** Prvky připojené přímo na přístroj: všechna připojení a ta, která nechrání zámek. */
export function panelDeviceConnections(p: Project, panelDeviceId: Id) {
  const own = (c: Connection) =>
    c.to.kind === 'panelDevice' && c.to.panelDeviceId === panelDeviceId;
  return {
    all: Object.values(p.connections).filter(own),
    removable: removableConnections(p).filter(own),
  };
}

/**
 * Odpojí od přístroje všechny prvky kromě zamčených větví. Prvky zapojené za sebou zůstanou
 * propojené mezi sebou; tlačítka si nechají vazby na kanály stejně jako při odpojení jednoho prvku.
 */
export const disconnectPanelDevice = defineCommand<{ panelDeviceId: Id }>(
  'connection.removeFromPanelDevice',
  (d, { panelDeviceId }, ctx) => {
    if (ctx.actor !== 'user')
      throw new CommandError('Hromadné odpojení vyžaduje potvrzení uživatele.');
    const pd = panelDeviceOf(d, panelDeviceId);
    const { all, removable } = panelDeviceConnections(d as Project, panelDeviceId);
    if (!all.length) throw new CommandError(`Na přístroj ${pd.label} není nic připojené.`);
    if (!removable.length)
      throw new CommandError(`Všechna připojení přístroje ${pd.label} chrání zámek.`);
    for (const c of removable) {
      dropCableShape(d, c, null);
      delete d.connections[c.id];
    }
  },
  z.strictObject({ panelDeviceId: z.string().refine((v): v is Id => isId(v), 'Neplatné ID') }),
);

/** Zámek připojení mění jen uživatel. */
export const setConnectionLocked = defineCommand<{ deviceId: Id; locked: boolean }>(
  'connection.setLocked',
  (d, { deviceId, locked }, ctx) => {
    if (ctx.actor !== 'user') throw new CommandError('Zámek mění jen uživatel.');
    const c = connectionOfDevice(d, deviceId);
    if (!c) throw new CommandError('Prvek není připojený.');
    c.locked = locked;
  },
);

/**
 * Propojení zásuvek v rámečku: členové se připojí na vedoucího člena (propojka v krabici, bez
 * kabelu), rámeček se k obvodu připojuje jednou. Má-li člen vlastní připojení a vedoucí ne,
 * vedoucí ho převezme. Člen, jehož propojení by vytvořilo smyčku, zůstane beze změny.
 */
export const bridgeAssembly = defineCommand<{ leadId: Id; memberIds: Id[] }>(
  'connection.bridgeAssembly',
  (d, { leadId, memberIds }, ctx) => applyBridge(d, ctx, leadId, memberIds),
);

/** Provede propojení členů rámečku na vedoucího (pro příkazy propojení rámečku). */
export function applyBridge(d: D, ctx: CommandContext, leadId: Id, memberIds: readonly Id[]): void {
  if (!d.devices[leadId]) throw new CommandError(`Prvek ${leadId} neexistuje.`);
  for (const m of memberIds) {
    if (m === leadId || !sameAssembly(d, m, leadId))
      throw new CommandError('Propojit lze jen různé členy stejného rámečku.');
  }
  for (const m of memberIds) {
    const own = connectionOfDevice(d, m);
    if (own?.to.kind === 'device' && sameAssembly(d, m, own.to.deviceId)) continue;
    if (own && !connectionOfDevice(d, leadId) && !wouldCreateCycle(d as Project, leadId, own.to)) {
      const id = ctx.ids.next();
      d.connections[id] = {
        id,
        origin: originFor(ctx),
        locked: false,
        deviceId: leadId,
        to: { ...own.to },
      };
    }
    const bridge: ConnectionTarget = { kind: 'device', deviceId: leadId };
    if (wouldCreateCycle(d as Project, m, bridge)) continue;
    if (own) {
      own.to = bridge;
      own.origin = originFor(ctx);
    } else {
      const id = ctx.ids.next();
      d.connections[id] = { id, origin: originFor(ctx), locked: false, deviceId: m, to: bridge };
    }
  }
}

// ---------------------------------------------------------------- ovládání

export const keyFunctions: Record<KeyAction, ControlFunction> = {
  toggle: 'switch',
  on: 'switch',
  off: 'switch',
  brighter: 'dim',
  darker: 'dim',
  up: 'blind',
  down: 'blind',
  stepUp: 'blind',
  stepDown: 'blind',
  scene: 'scene',
};
export const keyNames: Record<KeyAction, string> = {
  toggle: 'Přepnout',
  on: 'Zapnout',
  off: 'Vypnout',
  brighter: 'Zesvětlit',
  darker: 'Ztlumit',
  up: 'Nahoru',
  down: 'Dolů',
  stepUp: 'Krok nahoru / stop',
  stepDown: 'Krok dolů / stop',
  scene: 'Vyvolat scénu',
};
export function keyBinding(key: number, long: boolean, fn: ControlFunction): KeyBinding {
  const action = ({ switch: 'toggle', dim: 'brighter', blind: 'up', scene: 'scene' } as const)[fn];
  return { key, long, action, ...(fn === 'scene' ? { scene: 1 } : {}) };
}
function checkKey(p: Project, controller: Id, b: KeyBinding, id?: Id) {
  if (!Number.isInteger(b.key) || b.key < 1 || b.key > 8)
    throw new CommandError('Neplatné číslo klávesy.');
  if (
    b.action === 'scene' &&
    (!Number.isInteger(b.scene) || !b.scene || b.scene > 64 || b.scene < 1)
  )
    throw new CommandError('Číslo scény musí být 1 až 64.');
  if (
    Object.values(p.controlLinks).some(
      (l) =>
        l.id !== id &&
        l.controllerId === controller &&
        l.binding?.key === b.key &&
        l.binding.long === b.long,
    )
  )
    throw new CommandError('Tento stisk už má přiřazený povel.');
}
/** Klávesa musí umět povel centrální funkce nebo číslo scény ze sady. */
function checkFunctionKey(p: Project, target: ControlTarget, b: KeyBinding | undefined) {
  if (target.kind !== 'function') return;
  const f = p.knxFunctions[target.functionId];
  if (!f || !b || !knxFunctionActions(f).includes(b.action))
    throw new CommandError('Centrální funkci nebo scénu volá klávesa s odpovídajícím povelem.');
  if (f.kind === 'scenes' && !f.scenes.some((s) => s.number === b.scene))
    throw new CommandError(`Sada ${f.name} nemá scénu ${b.scene}.`);
}
export const setKeyBinding = defineCommand<{ id: Id; binding: KeyBinding }>(
  'controlLink.key',
  (d, { id, binding }, ctx) => {
    const l = d.controlLinks[id];
    if (!l) throw new CommandError('Vazba neexistuje.');
    checkKey(d as Project, l.controllerId, binding, id);
    checkFunctionKey(d as Project, l.target, binding);
    l.binding = { ...binding };
    l.function = keyFunctions[binding.action];
    l.origin = originFor(ctx);
  },
);
export const addControlLink = defineCommand<{
  binding?: KeyBinding;
  controllerId: Id;
  target: ControlTarget;
  function: ControlFunction;
  /** Výstup spínače řazení 5. */
  output?: 1 | 2 | null;
  id?: Id;
  origin?: Origin;
}>('controlLink.add', (d, p, ctx) => {
  if (!d.devices[p.controllerId]) throw new CommandError(`Prvek ${p.controllerId} neexistuje.`);
  if (p.target.kind === 'device' && p.target.deviceId === p.controllerId)
    throw new CommandError('Ovladač nemůže ovládat sám sebe.');
  checkTarget(d, p.controllerId, p.target);
  if (p.binding) checkKey(d as Project, p.controllerId, p.binding);
  checkFunctionKey(d as Project, p.target, p.binding);
  const same =
    !p.binding &&
    Object.values(d.controlLinks).some(
      (l) =>
        l.controllerId === p.controllerId &&
        JSON.stringify(l.target) === JSON.stringify(p.target) &&
        (l.output ?? null) === (p.output ?? null),
    );
  if (same) throw new CommandError('Tato ovládací vazba už existuje.');
  const id = p.id ?? ctx.ids.next();
  d.controlLinks[id] = {
    id,
    origin: originFor(ctx, p.origin),
    locked: false,
    controllerId: p.controllerId,
    ...(p.binding ? { binding: { ...p.binding } } : {}),
    target: { ...p.target },
    function: p.binding ? keyFunctions[p.binding.action] : p.function,
    ...(p.output ? { output: p.output } : {}),
  };
});

/** Přeřadí ovládaný prvek na jiný výstup spínače řazení 5. */
export const setControlLinkOutput = defineCommand<{ id: Id; output: 1 | 2 | null }>(
  'controlLink.setOutput',
  (d, { id, output }, ctx) => {
    const l = d.controlLinks[id];
    if (!l) throw new CommandError(`Vazba ${id} neexistuje.`);
    if (output) l.output = output;
    else delete l.output;
    l.origin = originFor(ctx);
  },
);

export const removeControlLink = defineCommand<{ id: Id }>('controlLink.remove', (d, { id }) => {
  if (!d.controlLinks[id]) throw new CommandError(`Vazba ${id} neexistuje.`);
  delete d.controlLinks[id];
});
