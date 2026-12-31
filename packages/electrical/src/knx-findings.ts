import {
  GA_ROLES,
  type ControlLink,
  type ControlTarget,
  type GaRole,
  type GroupAddress,
  type Id,
  type Project,
  gaRoleOf,
} from '@ed/core';
import type { CatalogItem } from '@ed/catalog';
import { type Finding, type FindingEntity, type RulesProfile } from '@ed/rules';
import { channelName, terminalLabel } from './connections';
import { controlTargetExists, knxIndex } from './knx-elements';
import { gaDpt, roleDpt } from './knx-export';
import { knxFunctionReport } from './knx-functions';
import { knxSchemeOf } from './knx-plan';
import { busLineReport } from './proposal';
import { parseGroupAddress } from './wiring-commands';

/** Stavová role, bez které povel nemá zpětnou vazbu. */
const STATUS_OF: Partial<Record<GaRole, GaRole>> = {
  'light.switch': 'light.switchStatus',
  'light.dim': 'light.valueStatus',
  'light.value': 'light.valueStatus',
  'light.cct': 'light.cctStatus',
  'colour.rgb': 'colour.rgbStatus',
  'colour.rgbw': 'colour.rgbwStatus',
  'blind.position': 'blind.positionStatus',
  'blind.slat': 'blind.slatStatus',
};

/** Kontroly skupinových a fyzických adres, vazeb a kapacity linií KNX. */
export function knxFindings(
  p: Project,
  opts: { itemOf: (code: string) => CatalogItem | null; profile: RulesProfile },
): Finding[] {
  const out: Finding[] = [];
  const index = knxIndex(p, opts.itemOf);
  const scheme = knxSchemeOf(p);
  const add = (
    code: string,
    severity: Finding['severity'],
    params: Finding['params'],
    entity: FindingEntity,
  ) => out.push({ ruleId: 'KNX', code, severity, params, entity });
  const entityOf = (t: ControlTarget): FindingEntity =>
    t.kind === 'device'
      ? { kind: 'device', id: t.deviceId }
      : t.kind === 'function'
        ? { kind: 'rule', ruleId: 'KNX' }
        : { kind: 'panelDevice', id: t.panelDeviceId };
  const labelOf = (id: Id) => {
    const d = p.devices[id];
    return d ? d.label.trim() || opts.itemOf(d.catalogCode)?.name || d.catalogCode : '?';
  };
  const functionName = (id: Id) => {
    const f = p.knxFunctions[id];
    return f && 'name' in f ? f.name : '?';
  };
  const targetText = (t: ControlTarget) =>
    t.kind === 'device'
      ? labelOf(t.deviceId)
      : t.kind === 'function'
        ? functionName(t.functionId)
        : terminalLabel(p, { panelDeviceId: t.panelDeviceId, channel: t.channel });
  const keyOf = (t: ControlTarget) =>
    index.elementOf(t)?.key ??
    (t.kind === 'device'
      ? `d:${t.deviceId}`
      : t.kind === 'function'
        ? `f:${t.functionId}`
        : `ch:${t.panelDeviceId}:${t.channel}`);

  // skupinové adresy: tvar, duplicity, datový typ
  const groups = Object.values(p.groupAddresses).sort((a, b) => (a.id < b.id ? -1 : 1));
  const seen = new Map<string, GroupAddress>();
  for (const g of groups) {
    const params = { address: g.address, name: g.name };
    const parsed = parseGroupAddress(g.address);
    const address = parsed?.join('/');
    if (!address || address === '0/0/0') add('gaInvalid', 'error', params, entityOf(g.target));
    else if (seen.has(address))
      add(
        'gaDuplicate',
        'error',
        { ...params, other: seen.get(address)!.name },
        entityOf(g.target),
      );
    else seen.set(address, g);
    const expected = roleDpt(scheme, gaRoleOf(g));
    const dpt = gaDpt(p, g);
    if (!dpt) add('gaMissingDpt', 'warning', { ...params, expected }, entityOf(g.target));
    else if (dpt !== expected)
      add('gaDptMismatch', 'warning', { ...params, dpt, expected }, entityOf(g.target));
  }

  // povel bez stavu a funkce, kterou nic neovládá
  const linked = new Set(Object.values(p.controlLinks).map((l) => keyOf(l.target)));
  const byTarget = new Map<string, GroupAddress[]>();
  for (const g of groups)
    byTarget.set(keyOf(g.target), [...(byTarget.get(keyOf(g.target)) ?? []), g]);
  for (const [key, list] of byTarget) {
    // centrální povel ani scéna vlastní stav nemá a bez tlačítka ji spouští program nebo vizualizace
    if (list[0]!.target.kind === 'function') continue;
    const have = new Set(list.map(gaRoleOf));
    for (const status of GA_ROLES) {
      if (have.has(status)) continue;
      const command = list.find((g) => {
        const role = gaRoleOf(g);
        return role !== 'scene' && STATUS_OF[role] === status;
      });
      if (command)
        add(
          'gaMissingStatus',
          'warning',
          { address: command.address, name: command.name, role: scheme.roles[status].name },
          entityOf(command.target),
        );
    }
    // kontakt a čidlo vysílají samy, vazbu nepotřebují
    const source = list.every((g) => ['contact.state', 'motion.state'].includes(gaRoleOf(g)));
    if (!source && !linked.has(key))
      add(
        'gaUnlinked',
        'info',
        { address: list[0]!.address, name: list[0]!.name, count: list.length },
        entityOf(list[0]!.target),
      );
  }

  // jeden nález na cíl: opravuje se místo, ne každý ovladač zvlášť
  const idle = new Map<string, ControlLink[]>();
  for (const l of Object.values(p.controlLinks)) {
    if (controlTargetExists(p, l.target, index)) continue;
    const key = JSON.stringify(l.target);
    idle.set(key, [...(idle.get(key) ?? []), l]);
  }
  for (const links of idle.values())
    add(
      'linkNoTarget',
      'error',
      {
        target: targetText(links[0]!.target),
        controls: [
          ...new Set(
            links.map((l) =>
              l.binding ? `${labelOf(l.controllerId)} (${l.binding.key})` : labelOf(l.controllerId),
            ),
          ),
        ].join(', '),
      },
      { kind: 'device', id: links[0]!.controllerId },
    );

  // CCT pásek je jedno světlo: teplou a studenou bílou nemají ovládat dvě klávesy zvlášť.
  // Vazba bez přiřazené klávesy ještě žádná klávesa není.
  for (const e of index.elements) {
    if (!e.cct) continue;
    const links = Object.values(p.controlLinks).filter(
      (l) => l.binding && l.target.kind === 'channel' && index.elementOf(l.target)?.key === e.key,
    );
    const channelOf = (l: (typeof links)[number]) =>
      l.target.kind === 'channel' ? l.target.channel : 0;
    if (new Set(links.map(channelOf)).size < 2) continue;
    links.sort((a, b) => channelOf(a) - channelOf(b) || a.binding!.key - b.binding!.key);
    add(
      'cctSplitKeys',
      'warning',
      {
        label: targetText(e.target),
        strip: labelOf(e.deviceId),
        keys: links.map((l) => `${l.binding!.key} → ${channelName(channelOf(l))}`).join(', '),
      },
      { kind: 'device', id: links[0]!.controllerId },
    );
  }

  // centrální povely, scény a časování
  for (const row of knxFunctionReport(p, opts.itemOf, index))
    for (const issue of row.issues) {
      const f = row.function;
      add(
        `fn${issue[0]!.toUpperCase()}${issue.slice(1)}`,
        issue === 'noAddress' ? 'info' : 'warning',
        { name: f.kind === 'offDelay' ? labelOf(f.deviceId) : f.name },
        f.kind === 'offDelay'
          ? { kind: 'device', id: f.deviceId }
          : { kind: 'rule', ruleId: 'KNX' },
      );
    }

  // fyzické adresy a kapacita linií
  const physical = new Set<string>();
  for (const m of Object.values(p.busMembers).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const line = p.busLines[m.lineId];
    const address = `${line ? `${line.area}.${line.line}` : '?'}.${m.index}`;
    const entity: FindingEntity =
      m.member.kind === 'device'
        ? { kind: 'device', id: m.member.deviceId }
        : { kind: 'panelDevice', id: m.member.panelDeviceId };
    const label =
      m.member.kind === 'device'
        ? labelOf(m.member.deviceId)
        : (p.panelDevices[m.member.panelDeviceId]?.label ?? '?');
    const whole = (n: number, max: number) => Number.isInteger(n) && n >= 0 && n <= max;
    if (!line || !whole(line.area, 15) || !whole(line.line, 15) || !whole(m.index, 255))
      add('paInvalid', 'error', { address, label }, entity);
    else if (physical.has(address)) add('paDuplicate', 'error', { address, label }, entity);
    physical.add(address);
  }
  for (const r of busLineReport(p, opts)) {
    if (r.budget === null) continue;
    const line = p.busLines[r.lineId]!;
    const entity: FindingEntity = line.panelId
      ? { kind: 'panel', id: line.panelId }
      : { kind: 'rule', ruleId: 'KNX' };
    const count = r.members.length;
    if (count > r.budget)
      add('busLineFull', 'error', { label: r.address, count, max: r.budget }, entity);
    else if (r.issues.includes('tooManyDevices'))
      add(
        'busSegmentFull',
        'error',
        { label: r.address, count, units: r.units, max: r.budget },
        entity,
      );
  }
  return out;
}
