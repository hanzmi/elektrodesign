import type { CatalogItem } from '@ed/catalog';
import {
  type BusMemberRef,
  type ControlLink,
  type ControlTarget,
  type GaRole,
  type GroupAddress,
  type Id,
  KEY_ACTIONS,
  KNX_BUS_KINDS,
  type KeyAction,
  type Project,
  ACTION_ROLE,
  knxFunctionActions,
} from '@ed/core';
import { traceToPanel } from './connections';
import { type KnxElement, type KnxIndex, isMotionSensor, knxIndex, linkRole } from './knx-elements';
import { gaDpt } from './knx-export';
import { knxFunctionReport } from './knx-functions';
import { isKnxDevice } from './proposal';
import { busLineChain } from './routing/specs';
import { parseGroupAddress } from './wiring-commands';

type ItemOf = (code: string) => CatalogItem | null;

/** Kolik kláves (vstupů) má tlačítko nebo tlačítkové rozhraní; vazby jich unesou nejvýš 8. */
export const knxKeyCount = (item: CatalogItem | null | undefined): number =>
  item?.category === 'knxPushbutton' || item?.symbol === 'knxInput'
    ? Math.min(8, item.knx?.channels ?? 0)
    : 0;

/** Povely, které cíl umí; neznámý cíl nabídne všechny. */
export function keyActionsFor(
  p: Project,
  index: KnxIndex,
  target: ControlTarget,
): readonly KeyAction[] {
  if (target.kind === 'function') {
    const f = p.knxFunctions[target.functionId];
    return f ? knxFunctionActions(f) : KEY_ACTIONS;
  }
  const e = index.elementOf(target);
  if (!e) return KEY_ACTIONS;
  return KEY_ACTIONS.filter((a) => {
    const role = ACTION_ROLE[a];
    return role === 'scene' || e.roles.some((r) => r.role === role);
  });
}

export type KnxCommandIssue =
  /** Tlačítko má víc kláves a vazba neříká, která povel posílá. */
  | 'noKey'
  /** Ovládaný prvek nevede na výstup KNX. */
  | 'noTarget'
  /** Cíl tento povel neumí, například přepnutí u žaluzie. */
  | 'unsupported'
  /** Povel nemá skupinovou adresu. */
  | 'noAddress'
  /** Přepínání bez stavové adresy. */
  | 'noStatus';

/** Co se po stisku stane; přepnutí závisí na tom, jestli klávesa zná skutečný stav. */
export type KnxReaction =
  'toggleStatus' | 'toggleBlind' | Exclude<KeyAction, 'toggle'> | 'motion' | 'sensor';

export interface KnxCommand {
  link: ControlLink;
  role: GaRole | 'scene';
  /** Ovládaná funkce KNX; u centrální funkce a neznámého cíle chybí. */
  element: KnxElement | undefined;
  address: GroupAddress | undefined;
  /** Adresa, ze které přepínač čte skutečný stav. */
  status: GroupAddress | undefined;
  reaction: KnxReaction;
  issues: KnxCommandIssue[];
}

export interface KnxOutput {
  element: KnxElement;
  addresses: GroupAddress[];
  /** Vazby z tlačítek a čidel. */
  controls: ControlLink[];
  /** Centrální povely a scény, do kterých funkce patří. */
  functionIds: Id[];
}

export interface KnxParticipant {
  ref: BusMemberRef;
  id: Id;
  lineId: Id | null;
  index: number | null;
  physical: string | null;
  /** Pořadí na kabelu od rozvaděče od 1; přístroj v rozvaděči ho nemá. */
  position: number | null;
  /** Počet kláves; 0 = není tlačítko. */
  keys: number;
  /** Tlačítko nebo čidlo, které může něco ovládat. */
  controller: boolean;
  commands: KnxCommand[];
  outputs: KnxOutput[];
}

function commandOf(p: Project, index: KnxIndex, l: ControlLink, motion: boolean, keys: number) {
  const element = index.elementOf(l.target);
  const role = linkRole(l);
  const address = index.addressFor(l);
  const toggles = l.binding?.action === 'toggle';
  const status =
    toggles && element ? index.addressesOf(element).get('light.switchStatus') : undefined;
  const t = l.target;
  const reachable =
    !!element ||
    (t.kind === 'function'
      ? !!p.knxFunctions[t.functionId]
      : t.kind === 'channel'
        ? index.channelUsed(t.panelDeviceId, t.channel)
        : (() => {
            const { terminal } = traceToPanel(p, t.deviceId);
            return !!terminal && p.panelDevices[terminal.panelDeviceId]?.kind === 'knxActuator';
          })());
  const issues: KnxCommandIssue[] = [];
  if (keys > 0 && !l.binding) issues.push('noKey');
  if (!reachable) issues.push('noTarget');
  if (element && role !== 'scene' && !element.roles.some((r) => r.role === role))
    issues.push('unsupported');
  if (!address) issues.push('noAddress');
  // centrální povel společný stav nemá, doplnit ho nejde
  else if (toggles && element && !status && !issues.includes('unsupported'))
    issues.push('noStatus');
  const reaction: KnxReaction = !l.binding
    ? motion
      ? 'motion'
      : 'sensor'
    : l.binding.action !== 'toggle'
      ? l.binding.action
      : status
        ? 'toggleStatus'
        : 'toggleBlind';
  return { link: l, role, element, address, status, reaction, issues } satisfies KnxCommand;
}

/** Výstupy a vstupy, které přístroj na sběrnici obsluhuje. */
function outputsOf(p: Project, index: KnxIndex, id: Id): KnxElement[] {
  return index.elements
    .filter((e) => {
      if (e.target.kind === 'channel') return e.target.panelDeviceId === id;
      // kontakt na vstupu v rozvaděči má adresu na sobě, účastníkem je ale vstup
      return (
        e.target.deviceId === id ||
        (e.kind === 'contact' && traceToPanel(p, e.target.deviceId).terminal?.panelDeviceId === id)
      );
    })
    .sort((a, b) => (a.span[0] ?? 0) - (b.span[0] ?? 0));
}

/**
 * Účastníci KNX: poloha ve sběrnici, fyzická adresa, povely kláves a čidel a obsluhované výstupy.
 * Nejdřív po liniích (přístroje v rozvaděči, pak podle kabelu), nakonec přístroje mimo linii.
 */
export function knxParticipants(
  p: Project,
  itemOf: ItemOf,
  index: KnxIndex = knxIndex(p, itemOf),
): KnxParticipant[] {
  const functions = knxFunctionReport(p, itemOf, index);
  const links = Object.values(p.controlLinks).sort(
    (a, b) =>
      (a.binding?.key ?? 99) - (b.binding?.key ?? 99) ||
      Number(a.binding?.long ?? false) - Number(b.binding?.long ?? false) ||
      (a.id < b.id ? -1 : 1),
  );
  const members = new Map(
    Object.values(p.busMembers).map((m) => [
      m.member.kind === 'device' ? m.member.deviceId : m.member.panelDeviceId,
      m,
    ]),
  );
  const chains = new Map(
    Object.keys(p.busLines).map((id) => [id, busLineChain(p, id as Id).chain]),
  );

  const make = (ref: BusMemberRef): KnxParticipant => {
    const id = ref.kind === 'device' ? ref.deviceId : ref.panelDeviceId;
    const item = ref.kind === 'device' ? itemOf(p.devices[id]?.catalogCode ?? '') : null;
    const m = members.get(id);
    const line = m && p.busLines[m.lineId];
    const at = line ? (chains.get(line.id)?.indexOf(id) ?? -1) : -1;
    const keys = knxKeyCount(item);
    const motion = isMotionSensor(item);
    return {
      ref: { ...ref },
      id,
      lineId: line?.id ?? null,
      index: line ? m!.index : null,
      physical: line ? `${line.area}.${line.line}.${m!.index}` : null,
      position: at < 0 ? null : at + 1,
      keys,
      controller: keys > 0 || item?.category === 'knxSensor',
      commands: links
        .filter((l) => l.controllerId === id)
        .map((l) => commandOf(p, index, l, motion, keys)),
      outputs: outputsOf(p, index, id).map((e) => ({
        element: e,
        addresses: [...index.addressesOf(e).values()],
        controls: links.filter(
          (l) => l.target.kind !== 'function' && index.elementOf(l.target)?.key === e.key,
        ),
        functionIds: functions.filter((f) => f.members.includes(e)).map((f) => f.id),
      })),
    };
  };

  const label = (x: KnxParticipant) => p.panelDevices[x.id]?.label ?? '';
  const lineKey = (x: KnxParticipant) => {
    const l = x.lineId ? p.busLines[x.lineId] : undefined;
    return l ? l.area * 100 + l.line : Infinity;
  };
  const refs: BusMemberRef[] = [
    ...Object.values(p.panelDevices)
      .filter((d) => KNX_BUS_KINDS.includes(d.kind) || members.has(d.id))
      .map((d) => ({ kind: 'panelDevice' as const, panelDeviceId: d.id })),
    ...Object.values(p.devices)
      .filter((d) => isKnxDevice(itemOf(d.catalogCode)) || members.has(d.id))
      .map((d) => ({ kind: 'device' as const, deviceId: d.id })),
  ];
  return refs.map(make).sort(
    (a, b) =>
      // mimo linii: Infinity − Infinity není číslo
      (lineKey(a) === lineKey(b) ? 0 : lineKey(a) - lineKey(b)) ||
      Number(a.ref.kind === 'device') - Number(b.ref.kind === 'device') ||
      (a.position ?? 0) - (b.position ?? 0) ||
      label(a).localeCompare(label(b), 'cs', { numeric: true }) ||
      (a.id < b.id ? -1 : 1),
  );
}

/** Nejnižší volný index linie; přístroje na ní mají 1–255. */
export function freeBusIndex(p: Project, lineId: Id): number | null {
  const used = new Set(
    Object.values(p.busMembers).flatMap((m) => (m.lineId === lineId ? [m.index] : [])),
  );
  for (let i = 1; i <= 255; i++) if (!used.has(i)) return i;
  return null;
}

/** Co se do souboru pro ETS dostane a co v něm bude chybět. */
export interface EtsExportSummary {
  addresses: number;
  /** Adresy v neplatném tvaru soubor vynechá. */
  invalid: number;
  /** Adresy bez datového typu. */
  withoutDpt: number;
  /** Povely kláves a čidel KNX bez adresy; v souboru nejsou. */
  commandsWithoutAddress: number;
}

export function etsExportSummary(p: Project, itemOf: ItemOf): EtsExportSummary {
  const index = knxIndex(p, itemOf);
  const all = Object.values(p.groupAddresses);
  const valid = all.filter((g) => parseGroupAddress(g.address));
  return {
    addresses: valid.length,
    invalid: all.length - valid.length,
    withoutDpt: valid.filter((g) => !gaDpt(p, g)).length,
    commandsWithoutAddress: Object.values(p.controlLinks).filter(
      (l) =>
        isKnxDevice(itemOf(p.devices[l.controllerId]?.catalogCode ?? '')) && !index.addressFor(l),
    ).length,
  };
}
