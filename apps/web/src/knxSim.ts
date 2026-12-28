import type { CatalogItem } from '@ed/catalog';
import type { ControlLink, GaRole, Id, Project } from '@ed/core';
import {
  type KnxElement,
  type KnxSimElement,
  type KnxSimStep,
  type KnxSimTelegram,
  type KnxSimulator,
  keyNames,
  knxSchemeOf,
  terminalLabel,
} from '@ed/electrical';
import { roleValueText } from './knxHandover';
import { knxTexts } from './knxText';
import cs from './locales/cs.json';

/** Texty simulace KNX, stejné pro aplikaci i pro odpovědi MCP. */
const T = cs.knxSim;

export function knxSimTexts(p: Project, itemOf: (code: string) => CatalogItem | null) {
  const { deviceName, press } = knxTexts(p, itemOf);
  const roles = knxSchemeOf(p).roles;
  const place = (t: KnxElement['target']) =>
    t.kind === 'channel' ? terminalLabel(p, t) : deviceName(t.deviceId);
  const linkText = (l: ControlLink) =>
    l.binding
      ? `${press(l.binding)}: ${keyNames[l.binding.action]}${l.binding.scene ? ` ${l.binding.scene}` : ''}`
      : cs.knxPlan.sensor;
  const functionName = (id: Id) => {
    const f = p.knxFunctions[id];
    return f && 'name' in f ? f.name : '?';
  };
  const state = (s: KnxSimElement, e: Pick<KnxElement, 'kind'>): string => {
    if (e.kind === 'blind')
      return [
        s.moving
          ? T.moving[s.moving]
          : s.position === null
            ? T.positionUnknown
            : `${T.position} ${s.position} %`,
        ...(s.slat === null ? [] : [`${T.slat} ${s.slat} %`]),
      ].join(', ');
    if (!s.on) return T.off;
    return [
      s.level === null ? T.on : `${T.on} ${s.level} %`,
      ...(s.cct === null ? [] : [`${s.cct} K`]),
      ...(s.colour === null ? [] : [s.colour]),
      ...(s.offIn === null ? [] : [T.offIn.replace('{{s}}', String(s.offIn))]),
    ].join(', ');
  };
  const value = (t: KnxSimTelegram): string => {
    if (t.role === 'scene') return `${cs.knxHandover.scene} ${t.value}`;
    if (t.role === 'light.dim') return Number(t.value) > 0 ? T.brighter : T.darker;
    if (t.role === 'blind.step') return T.step;
    // stav má stejnou jednotku jako povel
    return roleValueText(t.role.replace(/Status$/, '') as GaRole, t.value);
  };
  const telegram = (sim: KnxSimulator, t: KnxSimTelegram): string => {
    const source = t.sourceId ? deviceName(t.sourceId) : cs.knxFn.kind.schedule;
    const role = t.role === 'scene' ? cs.knxHandover.sceneObject : roles[t.role].name;
    const head = `${source} → ${t.address} ${role} = ${value(t)}`;
    if (t.status || t.effects.length === 0) return head;
    const ends = t.effects.map((x) => {
      const e = sim.index.elements.find((k) => k.key === x.key)!;
      const names = [...new Set(x.deviceIds.map(deviceName))].join(', ');
      return `${place(x.target)} → ${names}: ${state(x.after, e)}`;
    });
    return `${head} → ${ends.join('; ')}`;
  };
  const event = (sim: KnxSimulator, e: KnxSimStep['event']): string => {
    if (e.kind === 'elapse') return T.elapse;
    if (e.kind === 'schedule') return `${cs.knxFn.kind.schedule}: ${functionName(e.functionId)}`;
    if (e.kind === 'sensor') return `${deviceName(e.deviceId)}: ${e.on ? T.motion : T.calm}`;
    const l = sim.links.find((x) => x.id === e.linkId);
    return l ? `${deviceName(l.controllerId)} · ${linkText(l)}` : '?';
  };
  return { deviceName, functionName, linkText, state, telegram, event, place };
}

export const simIssue = (code: KnxSimStep['issues'][number]): string => T.issue[code];
export const simAssumptions = Object.values(T.assumption);
