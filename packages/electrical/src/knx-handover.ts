import type { CatalogItem } from '@ed/catalog';
import {
  type BusMemberRef,
  type GaRole,
  type Id,
  type KeyBinding,
  type KnxFunction,
  type Project,
  SCENE_DPT,
} from '@ed/core';
import { type KnxElement, knxIndex, linkRole } from './knx-elements';
import { gaDpt, roleDpt } from './knx-export';
import { knxFunctionReport } from './knx-functions';
import { knxSchemeOf } from './knx-plan';
import { type EtsSnapshot, diffKnxproj } from './knx-sync';

/**
 * Předání do ETS: co je po importu skupinových adres potřeba u každého přístroje nastavit ručně.
 * Soubor s adresami totiž nenese vazby na komunikační objekty ani parametry aplikací.
 */

export type HandoverTask =
  /** Přiřadit adresy komunikačnímu objektu; první je vysílací, další centrální nebo scéna. */
  | {
      kind: 'object';
      channel: number | null;
      deviceId: Id;
      role: GaRole | 'scene';
      dpt: string;
      addresses: string[];
      verify: boolean;
    }
  /** Nastavit klávesu; čidlo bez klávesy má `binding` null. */
  | {
      kind: 'key';
      binding: KeyBinding | null;
      role: GaRole | 'scene';
      dpt: string;
      address: string | null;
      /** Stav, který klávesa potřebuje pro přepínání. */
      status: string | null;
    }
  /** Hodnota uložená v aktoru pod číslem scény. */
  | {
      kind: 'scene';
      channel: number | null;
      deviceId: Id;
      number: number;
      name: string;
      role: GaRole;
      value: number | string;
    }
  | { kind: 'delay'; channel: number | null; deviceId: Id; seconds: number };

export interface HandoverDevice {
  ref: BusMemberRef;
  /** Fyzická adresa; null = přístroj ji ještě nemá. */
  physical: string | null;
  tasks: HandoverTask[];
}

export interface EtsHandover {
  devices: HandoverDevice[];
  /** Časové programy: přístroj s hodinami nebo logikou v návrhu není. */
  schedules: { function: Extract<KnxFunction, { kind: 'schedule' }>; address: string | null }[];
}

const refKey = (r: BusMemberRef) =>
  r.kind === 'device' ? `d:${r.deviceId}` : `p:${r.panelDeviceId}`;
const byPhysical = (a: string | null, b: string | null): number =>
  a === null ? (b === null ? 0 : 1) : b === null ? -1 : a.localeCompare(b, 'cs', { numeric: true });

export function etsHandover(p: Project, itemOf: (code: string) => CatalogItem | null): EtsHandover {
  const index = knxIndex(p, itemOf);
  const scheme = knxSchemeOf(p);
  const devices = new Map<string, HandoverDevice>();
  const deviceOf = (ref: BusMemberRef): HandoverDevice => {
    const known = devices.get(refKey(ref));
    if (known) return known;
    const next: HandoverDevice = { ref, physical: null, tasks: [] };
    devices.set(refKey(ref), next);
    return next;
  };
  // i přístroj bez jediné vazby potřebuje v ETS založit
  for (const m of Object.values(p.busMembers)) {
    const line = p.busLines[m.lineId];
    if (line) deviceOf({ ...m.member }).physical = `${line.area}.${line.line}.${m.index}`;
  }
  const place = (e: KnxElement) =>
    e.target.kind === 'device'
      ? { ref: { kind: 'device' as const, deviceId: e.target.deviceId }, channel: null }
      : {
          ref: { kind: 'panelDevice' as const, panelDeviceId: e.target.panelDeviceId },
          channel: e.target.channel,
        };

  const functions = knxFunctionReport(p, itemOf, index);
  const addressOf = new Map(functions.map((r) => [r.id, r.address]));
  for (const e of index.elements) {
    const { ref, channel } = place(e);
    const tasks = deviceOf(ref).tasks;
    const own = index.addressesOf(e);
    const base = { channel, deviceId: e.deviceId };
    for (const { role } of e.roles) {
      const g = own.get(role);
      const central = functions.flatMap((r) =>
        r.function.kind === 'central' &&
        r.function.role === role &&
        r.address !== null &&
        r.members.includes(e)
          ? [r.address]
          : [],
      );
      const addresses = [...(g ? [g.address] : []), ...central];
      if (addresses.length === 0) continue;
      tasks.push({
        kind: 'object',
        ...base,
        role,
        dpt: (g && gaDpt(p, g)) ?? roleDpt(scheme, role),
        addresses,
        verify: g?.verify === true,
      });
    }
    for (const { function: f, address, members } of functions) {
      if (!members.includes(e)) continue;
      if (f.kind === 'offDelay') tasks.push({ kind: 'delay', ...base, seconds: f.seconds });
      if (f.kind !== 'scenes') continue;
      if (address !== null)
        tasks.push({
          kind: 'object',
          ...base,
          role: 'scene',
          dpt: SCENE_DPT,
          addresses: [address],
          verify: true,
        });
      for (const s of f.scenes)
        for (const x of s.states)
          if (e.deviceIds.includes(x.deviceId))
            tasks.push({
              kind: 'scene',
              ...base,
              number: s.number,
              name: s.name,
              role: x.role,
              value: x.value,
            });
    }
  }

  const links = Object.values(p.controlLinks).filter((l) => {
    const item = itemOf(p.devices[l.controllerId]?.catalogCode ?? '');
    return item?.category.startsWith('knx');
  });
  links.sort(
    (a, b) =>
      (a.binding?.key ?? 0) - (b.binding?.key ?? 0) ||
      Number(a.binding?.long ?? false) - Number(b.binding?.long ?? false) ||
      (a.id < b.id ? -1 : 1),
  );
  for (const l of links) {
    const role = linkRole(l);
    const g = index.addressFor(l);
    const e = index.elementOf(l.target);
    const status = l.binding?.action === 'toggle' && e ? index.addressesOf(e) : undefined;
    deviceOf({ kind: 'device', deviceId: l.controllerId }).tasks.push({
      kind: 'key',
      binding: l.binding ?? null,
      role,
      dpt: (g && gaDpt(p, g)) ?? roleDpt(scheme, role),
      address: g?.address ?? null,
      status: status?.get('light.switchStatus')?.address ?? null,
    });
  }

  return {
    devices: [...devices.values()].sort(
      (a, b) => byPhysical(a.physical, b.physical) || (refKey(a.ref) < refKey(b.ref) ? -1 : 1),
    ),
    schedules: functions.flatMap(({ function: f }) =>
      f.kind === 'schedule' ? [{ function: f, address: addressOf.get(f.functionId) ?? null }] : [],
    ),
  };
}

/** Skupinové adresy, které má mít přístroj v ETS na objektech. */
export function handoverAddresses(d: HandoverDevice): string[] {
  const out = new Set<string>();
  for (const t of d.tasks) {
    if (t.kind === 'object') for (const a of t.addresses) out.add(a);
    if (t.kind === 'key') for (const a of [t.address, t.status]) if (a) out.add(a);
  }
  return [...out];
}

export interface EtsLinkGap {
  ref: BusMemberRef;
  physical: string;
  /** Kolik očekávaných adres už na objektech je. */
  linked: number;
  missing: string[];
}

/**
 * Porovná vazby objektů v projektu ETS s návrhem. Přístroj se páruje fyzickou adresou, adresa
 * změněná v ETS se bere pod novým číslem. Na kterém objektu adresa je, se neposuzuje.
 */
export function etsLinkGaps(
  p: Project,
  itemOf: (code: string) => CatalogItem | null,
  ets: EtsSnapshot,
): EtsLinkGap[] {
  const diff = diffKnxproj(p, ets);
  const renamed = new Map(
    [...diff.changes, ...diff.locked].flatMap((c) =>
      c.toAddress ? [[c.address, c.toAddress]] : [],
    ),
  );
  const inEts = new Map(ets.devices.map((d) => [d.address, new Set(d.groupAddresses)]));
  return etsHandover(p, itemOf).devices.flatMap((d) => {
    const found = d.physical === null ? undefined : inEts.get(d.physical);
    if (!found || d.physical === null) return [];
    const wanted = handoverAddresses(d);
    const missing = wanted.filter((a) => !found.has(renamed.get(a) ?? a));
    return [{ ref: d.ref, physical: d.physical, linked: wanted.length - missing.length, missing }];
  });
}
