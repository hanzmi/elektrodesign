import {
  type KnxPlan,
  type KnxPlanItem,
  type SlotMatch,
  terminalLabel,
  traceToPanel,
} from '@ed/electrical';
import { type Id, type Project } from '@ed/core';
import type { CatalogItem } from '@ed/catalog';
import cs from './locales/cs.json';

/** Texty návrhu KNX, stejné pro náhled v aplikaci i pro odpovědi MCP. */
type ItemOf = (code: string) => CatalogItem | null;
const pick = (dict: Record<string, string>, key: string) => dict[key] ?? key;

export const templateName = (id: string) => pick(cs.knxTemplate.name, id);
export const slotName = (id: string) => pick(cs.knxTemplate.slot, id);
export const slotStatus = (s: SlotMatch['status']) => cs.knxTemplate.status[s];

export function knxTexts(p: Project, itemOf: ItemOf) {
  const deviceName = (id: Id) => {
    const d = p.devices[id];
    return d ? d.label.trim() || itemOf(d.catalogCode)?.name || d.catalogCode : '?';
  };
  const roomName = (id: Id | null) => {
    const r = id && p.rooms[id];
    return r ? [r.number, r.name].filter(Boolean).join(' ') : '–';
  };
  /** Název v nabídce: stejné prvky odliší svorka v rozvaděči. */
  const optionName = (id: Id) => {
    const { terminal } = traceToPanel(p, id);
    return terminal ? `${deviceName(id)} · ${terminalLabel(p, terminal)}` : deviceName(id);
  };
  const press = (b: { key: number; long: boolean }) =>
    `${cs.knxPlan.key} ${b.key} ${b.long ? cs.knxPlan.long : cs.knxPlan.short}`;
  const action = (a: string) => pick(cs.knxPlan.action, a);
  const itemText = (i: KnxPlanItem): string => {
    switch (i.kind) {
      case 'groupAddress':
        return `${i.address} · ${i.name} · ${i.dpt}${i.verify ? ` · ${cs.knx.verify}` : ''}`;
      case 'controlLink':
        return [
          roomName(i.roomId),
          deviceName(i.controllerId),
          ...(i.binding ? [press(i.binding), action(i.binding.action)] : [cs.knxPlan.sensor]),
        ]
          .join(' · ')
          .concat(` → ${deviceName(i.deviceId)}`);
      case 'busLine':
        return `${i.address} · ${cs.knxPlan.newLine}`;
      case 'busMember': {
        if (i.member.kind === 'device')
          return `${i.address} · ${roomName(i.roomId)} · ${deviceName(i.member.deviceId)}`;
        const pd = p.panelDevices[i.member.panelDeviceId]!;
        return `${i.address} · ${p.panels[pd.panelId]?.label ?? '?'}/${pd.label}`;
      }
    }
  };
  const conflictText = (c: KnxPlan['conflicts'][number]) =>
    `${roomName(c.roomId)} · ${deviceName(c.controllerId)} · ${press(c)} · ${action(c.action)} (${slotName(c.slotId)}): ${cs.knxTemplate.conflict[c.code]}`;
  return { deviceName, optionName, roomName, press, itemText, conflictText };
}
