import {
  type Id,
  KNX_BUS_KINDS,
  type PanelDevice,
  type PanelDeviceKind,
  type Project,
} from '@ed/core';

/** LED stmívací aktor 12/24 V: svorky kanálů, V+ a GND; napájí ho zdroj DC, ne jistič. */
export const isLedActuator = (pd: Pick<PanelDevice, 'kind' | 'channelType'>): boolean =>
  pd.kind === 'knxActuator' && (pd.channelType === 'ledCv' || pd.channelType === 'ledCc');

/** Zdroj na 230 V (pro sběrnici KNX nebo 12/24 V), který napájí jistič. */
export const isMainsPsu = (pd: { kind: PanelDeviceKind }): boolean =>
  pd.kind === 'dcSupply' || pd.kind === 'knxPsu';

/** Přístroje se svorkou sběrnice KNX: účastníci, spojka linií a zdroj sběrnice. */
export const hasKnxTerminal = (pd: { kind: PanelDeviceKind }): boolean =>
  KNX_BUS_KINDS.includes(pd.kind) || pd.kind === 'knxCoupler' || pd.kind === 'knxPsu';

/** Druhy přístrojů, které mohou daný přístroj napájet (`supplyId`). */
export const supplyKinds = (
  pd: Pick<PanelDevice, 'kind' | 'channelType'>,
): readonly PanelDeviceKind[] => (isLedActuator(pd) ? ['dcSupply'] : ['breaker', 'rcbo']);

/**
 * Zdroje 12/24 V, které pracují paralelně s daným zdrojem (i on sám), podle označení: stejný
 * rozvaděč a napětí a u všech zapnutý paralelní provoz. Bez něj jen zdroj sám.
 */
export function parallelSupplies(p: Project, pd: PanelDevice): PanelDevice[] {
  if (pd.kind !== 'dcSupply' || !pd.parallel || !pd.dcVoltageV) return [pd];
  return Object.values(p.panelDevices)
    .filter(
      (x) =>
        x.kind === 'dcSupply' &&
        x.parallel &&
        x.panelId === pd.panelId &&
        x.dcVoltageV === pd.dcVoltageV,
    )
    .sort(
      (a, b) => a.label.localeCompare(b.label, 'cs', { numeric: true }) || (a.id < b.id ? -1 : 1),
    );
}

/**
 * Co přístroj napájí: LED aktor zvolený zdroj 12/24 V, bez volby jediný zdroj v rozvaděči, nebo
 * zdroje, které všechny pracují paralelně (při více zdrojích nehádáme); ostatní aktory a zdroje svůj jistič.
 */
export function directSupply(p: Project, pd: PanelDevice): PanelDevice | null {
  const chosen = pd.supplyId ? p.panelDevices[pd.supplyId] : undefined;
  if (chosen && supplyKinds(pd).includes(chosen.kind)) return chosen;
  if (!isLedActuator(pd)) return null;
  const all = Object.values(p.panelDevices).filter(
    (x) => x.panelId === pd.panelId && x.kind === 'dcSupply',
  );
  const group = all[0] ? parallelSupplies(p, all[0]) : [];
  return group.length === all.length ? (group[0] ?? null) : null;
}

/** Jistič, za kterým přístroj je: u LED aktoru jistič jeho zdroje. */
export function supplyBreaker(p: Project, pd: PanelDevice): PanelDevice | null {
  const s = directSupply(p, pd);
  return s?.kind === 'dcSupply' ? directSupply(p, s) : s;
}

/** Žaluziový aktor: kanály mají společné L po skupinách, každou napájí její jistič. */
export const isBlindActuator = (pd: Pick<PanelDevice, 'kind' | 'channelType'>): boolean =>
  pd.kind === 'knxActuator' && pd.channelType === 'blind';

export interface ChannelGroup {
  /** Kanály skupiny vzestupně. */
  channels: number[];
  /** Jistič skupiny; null = nezadaný. */
  supply: PanelDevice | null;
}

/**
 * Skupiny kanálů žaluziového aktoru: první od kanálu 1 napájí `supplyId`, další podle
 * `channelSupplies`. Ostatní aktory mají jedinou skupinu.
 */
export function channelGroups(p: Project, pd: PanelDevice): ChannelGroup[] {
  const count = Math.max(1, pd.channels ?? 1);
  const extra = isBlindActuator(pd) ? (pd.channelSupplies ?? []) : [];
  const starts = [
    { fromChannel: 1, supply: directSupply(p, pd) },
    ...extra
      .filter((g) => g.fromChannel <= count)
      .map((g) => {
        const s = g.supplyId ? p.panelDevices[g.supplyId] : undefined;
        return {
          fromChannel: g.fromChannel,
          supply: s && (s.kind === 'breaker' || s.kind === 'rcbo') ? s : null,
        };
      }),
  ];
  return starts.map((g, i) => {
    const end = (starts[i + 1]?.fromChannel ?? count + 1) - 1;
    return {
      channels: Array.from({ length: end - g.fromChannel + 1 }, (_, j) => g.fromChannel + j),
      supply: g.supply,
    };
  });
}

/** Co napájí kanál aktoru: jistič jeho skupiny (u LED aktoru zdroj 12/24 V). */
export function channelSupply(p: Project, pd: PanelDevice, channel: number): PanelDevice | null {
  if (!isBlindActuator(pd)) return directSupply(p, pd);
  const groups = channelGroups(p, pd);
  return ([...groups].reverse().find((g) => g.channels[0]! <= channel) ?? groups[0]!).supply;
}

/** Jistič, za kterým je kanál aktoru (u LED aktoru jistič jeho zdroje). */
export function channelBreaker(p: Project, pd: PanelDevice, channel: number): PanelDevice | null {
  return isBlindActuator(pd) ? channelSupply(p, pd, channel) : supplyBreaker(p, pd);
}

export interface PanelBus {
  lineId: Id | null;
  /** Přístroje linie v rozvaděči: zdroj sběrnice první, pak podle polohy na liště. */
  ids: Id[];
}

/**
 * Přístroje rozvaděče propojené sběrnicí KNX po liniích. Přístroj bez přiřazené linie patří
 * k jediné linii rozvaděče; je-li linií víc, zůstane nepropojený.
 */
export function panelBuses(p: Project, panelId: Id): PanelBus[] {
  const lineOf = new Map<Id, Id>();
  for (const m of Object.values(p.busMembers))
    if (m.member.kind === 'panelDevice') lineOf.set(m.member.panelDeviceId, m.lineId);
  const order = (d: PanelDevice) =>
    (d.kind === 'knxPsu' ? 0 : 1e8) + (d.slot ? d.slot.row * 1e4 + d.slot.index : 1e7);
  const devices = Object.values(p.panelDevices)
    .filter((d) => d.panelId === panelId && hasKnxTerminal(d))
    .sort((a, b) => order(a) - order(b) || (a.id < b.id ? -1 : 1));
  const lines = [...new Set(devices.map((d) => lineOf.get(d.id)).filter((x) => x !== undefined))];
  if (lines.length <= 1)
    return devices.length ? [{ lineId: lines[0] ?? null, ids: devices.map((d) => d.id) }] : [];
  return lines.map((lineId) => ({
    lineId,
    ids: devices.filter((d) => lineOf.get(d.id) === lineId).map((d) => d.id),
  }));
}
