import type { CatalogItem } from '@ed/catalog';
import type { ControlTarget, Id, Project } from '@ed/core';
import {
  type KnxCommand,
  type KnxParticipant,
  groupAddressCsv,
  groupAddressXml,
  keyNames,
  knxParticipants,
  knxSchemeOf,
  terminalLabel,
} from '@ed/electrical';
import { roomFinder } from '@ed/geometry';
import { knxTexts } from './knxText';
import cs from './locales/cs.json';

/** Účastníci KNX a soubor pro ETS slovy, stejně pro aplikaci i pro MCP. */
type ItemOf = (code: string) => CatalogItem | null;
const T = cs.knxMember;

/** Co se po stisku nebo pohybu stane. U přepnutí podle stavu, který klávesa zná. */
export function reactionText(c: Pick<KnxCommand, 'reaction' | 'status' | 'link'>): string {
  return T.reaction[c.reaction]
    .replace('{{address}}', c.status?.address ?? '')
    .replace('{{n}}', String(c.link.binding?.scene ?? '?'));
}
export const commandIssue = (code: KnxCommand['issues'][number]): string => T.commandIssue[code];

/** Soubor pro ETS; Domů, záložka KNX i MCP dostanou stejný obsah. */
export function etsFile(p: Project, format: 'csv' | 'xml', itemOf: ItemOf): string {
  const names = cs.link.function;
  const opts = {
    functionName: (f: keyof typeof names) => names[f],
    itemOf,
    verifyText: cs.knx.verify,
  };
  return format === 'csv' ? groupAddressCsv(p, opts) : groupAddressXml(p, opts);
}

/** Přehled pro MCP. */
export function participantRows(p: Project, itemOf: ItemOf) {
  const { deviceName, roomName } = knxTexts(p, itemOf);
  const find = roomFinder(p);
  const roles = knxSchemeOf(p).roles;
  const name = (x: KnxParticipant) => {
    const pd = p.panelDevices[x.id];
    return pd ? `${p.panels[pd.panelId]?.label ?? '?'}/${pd.label}` : deviceName(x.id);
  };
  const functionName = (id: Id) => {
    const f = p.knxFunctions[id];
    return f && 'name' in f ? f.name : '?';
  };
  const place = (t: ControlTarget) =>
    t.kind === 'channel'
      ? terminalLabel(p, t)
      : t.kind === 'function'
        ? functionName(t.functionId)
        : deviceName(t.deviceId);
  return knxParticipants(p, itemOf).map((x) => ({
    id: x.id,
    kind: x.ref.kind,
    name: name(x),
    room: x.ref.kind === 'device' ? roomName(find(x.id)) : null,
    lineId: x.lineId,
    physical: x.physical,
    position: x.position,
    keys: x.keys,
    commands: x.commands.map((c) => ({
      linkId: c.link.id,
      key: c.link.binding?.key ?? null,
      long: c.link.binding?.long ?? null,
      action: c.link.binding ? keyNames[c.link.binding.action] : null,
      output: place(c.element?.target ?? c.link.target),
      controls: c.element ? [...new Set(c.element.deviceIds.map(deviceName))] : [],
      address: c.address?.address ?? null,
      status: c.status?.address ?? null,
      reaction: reactionText(c),
      issues: c.issues,
    })),
    outputs: x.outputs.map((o) => ({
      output: place(o.element.target),
      deviceIds: o.element.deviceIds,
      addresses: o.addresses.map((g) => {
        const role = g.role ?? null;
        return { address: g.address, role: role && roles[role].name };
      }),
      controlledBy: o.controls.map((l) => l.id),
      functionIds: o.functionIds,
    })),
  }));
}
