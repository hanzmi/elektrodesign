import {
  KNX_BUS_KINDS,
  isId,
  type BusMemberRef,
  type CommandContext,
  type ControlFunction,
  type ControlTarget,
  type GaRole,
  type KnxScheme,
  type GroupAddressScheme,
  type Id,
  type InstallMode,
  type Origin,
  type Phase,
  type Project,
  type ProtectionDefaults,
  type RuleParamValue,
  CommandError,
  FUNCTION_ROLE,
  defineCommand,
  gaFunctionOf,
  gaRoleOf,
  type KnxFunction,
  knxFunctionRole,
  knxSchemeIssue,
  protectionDefaultsSchema,
  stripBusOrder,
} from '@ed/core';
import { z } from 'zod';
import type { Draft } from 'immer';

/**
 * Příkazy M3b: instalační režim, přepisy parametrů pravidel, fáze obvodů, KNX linie,
 * účastníci sběrnice a skupinové adresy. Uživatelská změna nastaví `origin: manual`, takže ji
 * opakovaný návrh nepřepíše.
 */

type D = Draft<Project>;

const originFor = (ctx: CommandContext, origin?: Origin): Origin =>
  origin ?? (ctx.actor === 'automation' ? 'auto' : 'manual');

const userOnly = (ctx: CommandContext, what: string) => {
  if (ctx.actor !== 'user') throw new CommandError(`${what} mění jen uživatel.`);
};

// ---------------------------------------------------------------- nastavení projektu

export const setInstallMode = defineCommand<{ mode: InstallMode }>(
  'project.setInstallMode',
  (d, { mode }, ctx) => {
    userOnly(ctx, 'Instalační režim');
    d.installMode = mode;
  },
);

export const setDeviceInstallMode = defineCommand<{ deviceId: Id; mode: InstallMode | null }>(
  'device.setInstallMode',
  (d, { deviceId, mode }, ctx) => {
    userOnly(ctx, 'Instalační režim');
    const dev = d.devices[deviceId];
    if (!dev) throw new CommandError(`Prvek ${deviceId} neexistuje.`);
    dev.installMode = mode;
  },
);

/** Hodnota parametru pravidla v projektu; null přepis zruší. */
export const setRuleOverride = defineCommand<{
  ruleId: string;
  key: string;
  value: RuleParamValue;
}>('project.setRuleOverride', (d, { ruleId, key, value }, ctx) => {
  userOnly(ctx, 'Parametry pravidel');
  if (typeof value === 'number' && !Number.isFinite(value))
    throw new CommandError('Hodnota musí být číslo.');
  if (value === null) {
    const own = d.rulesOverrides[ruleId];
    if (!own) return;
    delete own[key];
    if (Object.keys(own).length === 0) delete d.rulesOverrides[ruleId];
    return;
  }
  (d.rulesOverrides[ruleId] ??= {})[key] = value;
});

/** Výchozí jištění pro návrh zapojení, potvrzené uživatelem; null = návrh jištění nedoplňuje. */
export const setProtectionDefaults = defineCommand<{ defaults: ProtectionDefaults | null }>(
  'project.setProtectionDefaults',
  (d, { defaults }, ctx) => {
    userOnly(ctx, 'Výchozí jištění');
    if (defaults) d.protectionDefaults = protectionDefaultsSchema.parse(defaults);
    else delete d.protectionDefaults;
  },
  z.strictObject({ defaults: protectionDefaultsSchema.nullable() }),
);

export const setGroupAddressScheme = defineCommand<{ scheme: GroupAddressScheme }>(
  'project.setGroupAddressScheme',
  (d, { scheme }, ctx) => {
    userOnly(ctx, 'Schéma skupinových adres');
    d.groupAddressScheme = scheme;
  },
);

/**
 * Uloží schéma oblastí a rolí a přepne na něj strukturu adres. Návrh smí jen založit výchozí;
 * uložené mění uživatel. Už založené adresy zůstanou, jak jsou.
 */
export const setKnxScheme = defineCommand<{ scheme: KnxScheme }>(
  'project.setKnxScheme',
  (d, { scheme }, ctx) => {
    if (d.knxScheme) userOnly(ctx, 'Schéma skupinových adres');
    const issue = knxSchemeIssue(scheme);
    if (issue) throw new CommandError(issue);
    d.knxScheme = structuredClone(scheme);
    d.groupAddressScheme = 'roles';
  },
);

// ---------------------------------------------------------------- obvody a fáze

/** Obvod (uložené údaje) na vývodu přístroje, nebo undefined. */
/** Removes the explicit phase record, leaving the breaker and its connections intact. */
export const removeCircuit = defineCommand<{ id: Id }>('circuit.remove', (d, { id }) => {
  if (!d.circuits[id]) throw new CommandError('Obvod neexistuje.');
  delete d.circuits[id];
});

export function circuitAt(p: Project | D, panelDeviceId: Id, channel: number) {
  return Object.values(p.circuits).find(
    (c) => c.panelDeviceId === panelDeviceId && c.channel === channel,
  );
}

/** Nastaví fázi obvodu na vývodu jističe / RCBO (obvod založí, když ještě není). */
export const setCircuitPhase = defineCommand<{
  panelDeviceId: Id;
  channel?: number;
  phase: Phase | null;
  id?: Id;
  origin?: Origin;
}>('circuit.setPhase', (d, { panelDeviceId, channel = 1, phase, id, origin }, ctx) => {
  const pd = d.panelDevices[panelDeviceId];
  if (!pd) throw new CommandError(`Přístroj ${panelDeviceId} neexistuje.`);
  if (pd.kind !== 'breaker' && pd.kind !== 'rcbo')
    throw new CommandError(`${pd.label}: fáze se zadává u jističe.`);
  if (channel !== 1) throw new CommandError(`${pd.label} nemá vývod ${channel}.`);
  const existing = circuitAt(d, panelDeviceId, channel);
  if (existing) {
    existing.phase = phase;
    existing.origin = originFor(ctx, origin);
    return;
  }
  const cid = id ?? ctx.ids.next();
  if (d.circuits[cid]) throw new CommandError(`Obvod ${cid} už existuje.`);
  d.circuits[cid] = {
    id: cid,
    origin: originFor(ctx, origin),
    locked: false,
    panelDeviceId,
    channel,
    phase,
  };
});

// ---------------------------------------------------------------- KNX linie

function checkLineAddress(d: D, area: number, line: number, self: Id | null): void {
  for (const n of [area, line])
    if (!(Number.isInteger(n) && n >= 0 && n <= 15))
      throw new CommandError('Oblast a linie jsou celá čísla 0–15.');
  const clash = Object.values(d.busLines).find(
    (l) => l.area === area && l.line === line && l.id !== self,
  );
  if (clash) throw new CommandError(`Linie ${area}.${line} už existuje.`);
}

export const addBusLine = defineCommand<{
  area: number;
  line: number;
  supplyMa?: number | null;
  panelId?: Id | null;
  id?: Id;
  origin?: Origin;
}>('busLine.add', (d, p, ctx) => {
  checkLineAddress(d, p.area, p.line, null);
  if (p.panelId && !d.panels[p.panelId]) throw new CommandError('Rozvaděč neexistuje.');
  if (p.supplyMa != null && !(p.supplyMa > 0))
    throw new CommandError('Proud zdroje musí být kladný.');
  const id = p.id ?? ctx.ids.next();
  if (d.busLines[id]) throw new CommandError(`Linie ${id} už existuje.`);
  d.busLines[id] = {
    id,
    origin: originFor(ctx, p.origin),
    locked: false,
    area: p.area,
    line: p.line,
    supplyMa: p.supplyMa ?? null,
    panelId: p.panelId ?? null,
    order: null,
  };
});

export const setBusTopology = defineCommand<{ lineId: Id; topology: 'chain' | 'star' | 'tree' }>(
  'busLine.topology',
  (d, { lineId, topology }, ctx) => {
    userOnly(ctx, 'Topologii');
    const line = d.busLines[lineId];
    if (!line || line.locked) throw new CommandError('Linie chybí nebo je zamčená.');
    if (topology !== 'chain' && !line.panelId)
      throw new CommandError('Nejprve vyberte rozvaděč linie.');
    const members = Object.values(d.busMembers).filter((m) => m.lineId === lineId);
    const ids = new Set(
      members.flatMap((m) => (m.member.kind === 'device' ? [m.member.deviceId] : [])),
    );
    if (
      members.some((m) => m.locked) ||
      [...ids].some((id) => d.devices[id]?.locked) ||
      Object.values(d.cables).some(
        (c) =>
          c.kind === 'bus' &&
          ids.has(c.deviceId) &&
          (c.locked || c.frozen || c.free || c.viaRoutes.length || c.bends.length),
      )
    )
      throw new CommandError('Linie obsahuje zamčený prvek nebo ručně vedený kabel.');
    line.topology = topology;
    line.origin = 'manual';
  },
  z.strictObject({
    lineId: z.string().refine((v): v is Id => isId(v), 'Neplatné ID linie'),
    topology: z.enum(['chain', 'star', 'tree']),
  }),
);

export const updateBusLine = defineCommand<{
  id: Id;
  area?: number;
  line?: number;
  supplyMa?: number | null;
  panelId?: Id | null;
}>('busLine.update', (d, p, ctx) => {
  const l = d.busLines[p.id];
  if (!l) throw new CommandError(`Linie ${p.id} neexistuje.`);
  checkLineAddress(d, p.area ?? l.area, p.line ?? l.line, l.id);
  if (p.supplyMa != null && !(p.supplyMa > 0))
    throw new CommandError('Proud zdroje musí být kladný.');
  if (p.panelId && !d.panels[p.panelId]) throw new CommandError('Rozvaděč neexistuje.');
  if (p.area !== undefined) l.area = p.area;
  if (p.line !== undefined) l.line = p.line;
  if (p.supplyMa !== undefined) l.supplyMa = p.supplyMa;
  if (p.panelId !== undefined) l.panelId = p.panelId;
  l.origin = originFor(ctx);
});

export const removeBusLine = defineCommand<{ id: Id }>('busLine.remove', (d, { id }) => {
  if (!d.busLines[id]) throw new CommandError(`Linie ${id} neexistuje.`);
  for (const m of Object.values(d.busMembers)) if (m.lineId === id) delete d.busMembers[m.id];
  delete d.busLines[id];
});

const memberKey = (m: BusMemberRef) =>
  m.kind === 'device' ? `d:${m.deviceId}` : `p:${m.panelDeviceId}`;

/** Zařazení účastníka do linie (nebo změna jeho fyzické adresy). */
export const setBusMember = defineCommand<{
  member: BusMemberRef;
  lineId: Id;
  index: number;
  id?: Id;
  origin?: Origin;
}>('busMember.set', (d, { member, lineId, index, id, origin }, ctx) => {
  if (!d.busLines[lineId]) throw new CommandError(`Linie ${lineId} neexistuje.`);
  if (member.kind === 'device' && !d.devices[member.deviceId])
    throw new CommandError(`Prvek ${member.deviceId} neexistuje.`);
  if (member.kind === 'panelDevice') {
    const kind = d.panelDevices[member.panelDeviceId]?.kind;
    if (!kind || !KNX_BUS_KINDS.includes(kind))
      throw new CommandError('Na sběrnici jde jen KNX přístroj s fyzickou adresou.');
  }
  if (!(Number.isInteger(index) && index >= 0 && index <= 255))
    throw new CommandError('Index účastníka je celé číslo 0–255.');
  const key = memberKey(member);
  const existing = Object.values(d.busMembers).find((m) => memberKey(m.member) === key);
  const clash = Object.values(d.busMembers).find(
    (m) => m.lineId === lineId && m.index === index && m !== existing,
  );
  if (clash) {
    const l = d.busLines[lineId]!;
    throw new CommandError(`Fyzická adresa ${l.area}.${l.line}.${index} už je obsazená.`);
  }
  if (existing) {
    if (existing.lineId !== lineId && member.kind === 'device')
      stripBusOrder(d, member.deviceId, existing.lineId);
    existing.lineId = lineId;
    existing.index = index;
    existing.origin = originFor(ctx, origin);
    return;
  }
  const mid = id ?? ctx.ids.next();
  d.busMembers[mid] = {
    id: mid,
    origin: originFor(ctx, origin),
    locked: false,
    lineId,
    member: { ...member },
    index,
  };
});

export const removeBusMember = defineCommand<{ id: Id }>('busMember.remove', (d, { id }) => {
  const m = d.busMembers[id];
  if (!m) throw new CommandError(`Účastník ${id} neexistuje.`);
  if (m.member.kind === 'device') stripBusOrder(d, m.member.deviceId, m.lineId);
  delete d.busMembers[id];
});

/**
 * Ruční pořadí řetězu kabelu linie (Q27): prvky účastníků od rozvaděče; null = automaticky.
 * Mění jen uživatel – automatika (návrh) pořadí nikdy nepřepíše.
 */
export const setBusLineOrder = defineCommand<{ lineId: Id; order: Id[] | null }>(
  'busLine.setOrder',
  (d, { lineId, order }, ctx) => {
    userOnly(ctx, 'Pořadí řetězu linie');
    const line = d.busLines[lineId];
    if (!line) throw new CommandError(`Linie ${lineId} neexistuje.`);
    if (order !== null) {
      if (new Set(order).size !== order.length)
        throw new CommandError('Prvek je v pořadí dvakrát.');
      const members = new Set(
        Object.values(d.busMembers)
          .filter((m) => m.lineId === lineId && m.member.kind === 'device')
          .map((m) => (m.member.kind === 'device' ? m.member.deviceId : null)),
      );
      const bad = order.find((x) => !members.has(x));
      if (bad) throw new CommandError(`Prvek ${bad} není účastníkem linie.`);
    }
    line.order = order === null ? null : [...order];
  },
);

// ---------------------------------------------------------------- skupinové adresy

/** Tvar „hlavní/střední/pod“ s rozsahy 0–31 / 0–7 / 0–255. */
export function parseGroupAddress(s: string): [number, number, number] | null {
  const m = /^(\d{1,2})\/(\d)\/(\d{1,3})$/.exec(s.trim());
  if (!m) return null;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (a > 31 || b > 7 || c > 255) return null;
  return [a, b, c];
}

export const sameControlTarget = (a: ControlTarget, b: ControlTarget): boolean =>
  a.kind === 'device'
    ? b.kind === 'device' && a.deviceId === b.deviceId
    : a.kind === 'function'
      ? b.kind === 'function' && a.functionId === b.functionId
      : b.kind === 'channel' && a.panelDeviceId === b.panelDeviceId && a.channel === b.channel;

/** Adresa cíle v dané roli; bez role základní povel funkce (spínání, stmívání, nahoru/dolů). */
export function groupAddressOf(
  p: Project | D,
  target: ControlTarget,
  fn: ControlFunction,
  role: GaRole | 'scene' = FUNCTION_ROLE[fn],
) {
  return Object.values(p.groupAddresses).find(
    (g) => gaRoleOf(g) === role && sameControlTarget(g.target, target),
  );
}

/** Nastaví skupinovou adresu cíle a funkce (založí ji, když ještě není). */
export const setGroupAddress = defineCommand<{
  target: ControlTarget;
  function: ControlFunction;
  address: string;
  name?: string;
  /** Role ve funkci; bez ní základní povel funkce. */
  role?: GaRole;
  dpt?: string | null;
  verify?: true;
  id?: Id;
  origin?: Origin;
}>('groupAddress.set', (d, p, ctx) => {
  const parsed = parseGroupAddress(p.address);
  if (!parsed) throw new CommandError('Skupinová adresa má tvar H/S/P (0–31/0–7/0–255).');
  const address = parsed.join('/');
  if (address === '0/0/0') throw new CommandError('Adresa 0/0/0 je vyhrazená.');
  if (p.role && gaFunctionOf(p.role) !== p.function)
    throw new CommandError('Role adresy nepatří k její funkci.');
  if (p.dpt != null && !/^\d{1,3}\.\d{3}$/.test(p.dpt))
    throw new CommandError('Datový typ má tvar 1.001.');
  if (p.target.kind === 'device' && !d.devices[p.target.deviceId])
    throw new CommandError('Cíl adresy neexistuje.');
  if (p.target.kind === 'channel' && d.panelDevices[p.target.panelDeviceId]?.kind !== 'knxActuator')
    throw new CommandError('Cíl adresy neexistuje.');
  if (p.target.kind === 'function') {
    const f = d.knxFunctions[p.target.functionId];
    if (!f || knxFunctionRole(f as KnxFunction) !== gaRoleOf(p))
      throw new CommandError('Adresa neodpovídá funkci KNX.');
  }
  const existing = groupAddressOf(d, p.target, p.function, p.role);
  const clash = Object.values(d.groupAddresses).find(
    (g) => g.address === address && g !== existing,
  );
  if (clash) throw new CommandError(`Adresa ${address} už patří jiné funkci.`);
  if (existing) {
    existing.address = address;
    if (p.name !== undefined) existing.name = p.name;
    if (p.dpt !== undefined) existing.dpt = p.dpt;
    existing.origin = originFor(ctx, p.origin);
    return;
  }
  const id = p.id ?? ctx.ids.next();
  d.groupAddresses[id] = {
    id,
    origin: originFor(ctx, p.origin),
    locked: false,
    target: { ...p.target },
    function: p.function,
    address,
    name: p.name ?? '',
    ...(p.role ? { role: p.role } : {}),
    ...(p.dpt !== undefined ? { dpt: p.dpt } : {}),
    ...(p.verify ? { verify: p.verify } : {}),
  };
});

export const removeGroupAddress = defineCommand<{ id: Id }>('groupAddress.remove', (d, { id }) => {
  if (!d.groupAddresses[id]) throw new CommandError(`Adresa ${id} neexistuje.`);
  delete d.groupAddresses[id];
});
