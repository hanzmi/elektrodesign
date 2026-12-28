import type { CatalogItem } from '@ed/catalog';
import { type BusMemberRef, type GaRole, type KnxMoment, type Project } from '@ed/core';
import {
  type HandoverTask,
  channelName,
  deviceInfos,
  etsHandover,
  keyNames,
  knxSchemeOf,
} from '@ed/electrical';
import { knxTexts } from './knxText';
import cs from './locales/cs.json';

/** Seznam ručního nastavení v ETS, stejný pro aplikaci, CSV i MCP. */
type ItemOf = (code: string) => CatalogItem | null;
const T = cs.knxHandover;

export interface HandoverRow {
  physical: string;
  device: string;
  /** Kanál aktoru nebo klávesa. */
  where: string;
  what: string;
  addresses: string;
  dpt: string;
  note: string;
}

const momentText = (at: KnxMoment): string => {
  if (at.kind === 'time')
    return `${String(Math.floor(at.minutes / 60)).padStart(2, '0')}:${String(at.minutes % 60).padStart(2, '0')}`;
  const name = cs.knxFn.moment[at.kind].toLowerCase();
  return at.offsetMin === 0
    ? name
    : `${name} ${at.offsetMin > 0 ? '+' : '−'}${Math.abs(at.offsetMin)} min`;
};

/** Hodnota scény nebo programu s jednotkou. */
export function roleValueText(role: GaRole, value: number | string): string {
  if (role === 'light.switch') return cs.knxFn.switch[value === 0 ? '0' : '1'];
  if (role === 'blind.move') return cs.knxFn.move[value === 0 ? '0' : '1'];
  if (role === 'light.cct') return `${value} K`;
  return typeof value === 'number' ? `${value} %` : value;
}

export function handoverRows(p: Project, itemOf: ItemOf): HandoverRow[] {
  const { deviceName, roomName } = knxTexts(p, itemOf);
  const scheme = knxSchemeOf(p);
  const infos = deviceInfos(p, itemOf);
  const roleName = (r: GaRole | 'scene') => (r === 'scene' ? T.sceneObject : scheme.roles[r].name);
  const { devices, schedules } = etsHandover(p, itemOf);
  const refName = (r: BusMemberRef) => {
    if (r.kind === 'device') return deviceName(r.deviceId);
    const pd = p.panelDevices[r.panelDeviceId];
    return pd ? `${p.panels[pd.panelId]?.label ?? '?'}/${pd.label}` : '?';
  };
  const taskRow = (
    t: HandoverTask,
    ref: BusMemberRef,
  ): Omit<HandoverRow, 'physical' | 'device'> => {
    if (t.kind === 'key') {
      const b = t.binding;
      const code = ref.kind === 'device' ? p.devices[ref.deviceId]?.catalogCode : undefined;
      const sensor = itemOf(code ?? '')?.category === 'knxSensor';
      return {
        where: b ? `${T.key} ${b.key} ${b.long ? cs.knxPlan.long : cs.knxPlan.short}` : '',
        what: b
          ? keyNames[b.action] + (b.scene ? ` ${b.scene}` : '')
          : sensor
            ? cs.knxPlan.sensor
            : T.keyUnknown,
        addresses: [t.address, t.status].filter(Boolean).join(', '),
        dpt: t.dpt,
        note: t.address === null ? T.noAddress : t.status ? T.listens : '',
      };
    }
    const where = t.channel === null ? '' : channelName(t.channel);
    const name = deviceName(t.deviceId);
    if (t.kind === 'object')
      return {
        where,
        what: `${name}: ${roleName(t.role)}`,
        addresses: t.addresses.join(', '),
        dpt: t.dpt,
        note: t.verify ? cs.knx.verify : '',
      };
    if (t.kind === 'delay')
      return {
        where,
        what: `${name}: ${T.delay.replace('{{s}}', String(t.seconds))}`,
        addresses: '',
        dpt: '',
        note: T.parameter,
      };
    return {
      where,
      what: `${name}: ${T.scene} ${t.number} ${t.name}: ${roleName(t.role)} = ${roleValueText(t.role, t.value)}`,
      addresses: '',
      dpt: '',
      note: T.parameter,
    };
  };
  return [
    ...devices.flatMap((d) => {
      const head = {
        physical: d.physical ?? '',
        device: [
          d.ref.kind === 'device' && infos.get(d.ref.deviceId)?.roomId
            ? roomName(infos.get(d.ref.deviceId)!.roomId)
            : '',
          refName(d.ref),
        ]
          .filter(Boolean)
          .join(' · '),
      };
      const rows = d.tasks.map((t) => ({ ...head, ...taskRow(t, d.ref) }));
      return rows.length
        ? rows
        : [{ ...head, where: '', what: T.noTasks, addresses: '', dpt: '', note: '' }];
    }),
    ...schedules.map(({ function: f, address }) => {
      const run = p.knxFunctions[f.functionId];
      const value =
        run?.kind === 'central' ? roleValueText(run.role, f.value) : `${T.scene} ${f.value}`;
      const days = f.days.map((d) => cs.knxFn.day[String(d) as '1']).join(' ');
      return {
        physical: '',
        device: cs.knxFn.kind.schedule,
        where: '',
        what: `${f.name}: ${days} ${momentText(f.at)} → ${run && 'name' in run ? run.name : '?'} = ${value}`,
        addresses: address ?? '',
        dpt: '',
        note: T.clock,
      };
    }),
  ];
}

export function handoverCsv(p: Project, itemOf: ItemOf): string {
  const q = (v: string) => `"${v.replaceAll('"', '""').replace(/\s*[\r\n]+\s*/g, ' ')}"`;
  const head = [T.physical, T.device, T.where, T.what, T.addresses, T.dpt, T.note];
  const rows = handoverRows(p, itemOf).map((r) => [
    r.physical,
    r.device,
    r.where,
    r.what,
    r.addresses,
    r.dpt,
    r.note,
  ]);
  return '\uFEFF' + [head, ...rows].map((r) => r.map(q).join(';')).join('\r\n') + '\r\n';
}
