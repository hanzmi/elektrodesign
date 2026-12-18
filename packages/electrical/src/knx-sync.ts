import {
  type BusMemberRef,
  type ControlFunction,
  type Id,
  type Project,
  CommandError,
  defineCommand,
} from '@ed/core';
import { KNX_DPT } from './knx-export';
import { parseGroupAddress } from './wiring-commands';

/**
 * Synchronizace zpět z ETS (M8e): porovná načtený projekt ETS s návrhem a navrhne převzetí
 * názvů a adres skupinových adres, které integrátor v ETS upravil. Zařízení a linie páruje
 * podle fyzické adresy jen do přehledu; nic z ETS nezakládá.
 */

/** Co porovnání z projektu ETS potřebuje (`readKnxproj` z `@ed/io` dává nadmnožinu). */
export interface EtsSnapshot {
  lines: { area: number; line: number; name: string }[];
  devices: { address: string; name: string; room: string | null; groupAddresses: string[] }[];
  groupAddresses: { address: string; name: string; dpt: string | null }[];
}

/** Navržená změna naší skupinové adresy; `address`/`name` jsou dnešní hodnoty. */
export interface KnxSyncChange {
  id: Id;
  address: string;
  name: string;
  toAddress?: string;
  toName?: string;
}

export interface KnxSyncDevice {
  /** Fyzická adresa „oblast.linie.zařízení“. */
  address: string;
  ours: BusMemberRef | null;
  label: string | null;
  ets: { name: string; room: string | null; groupAddresses: number } | null;
}

export interface KnxSyncPlan {
  changes: KnxSyncChange[];
  /** Změny, které nejdou převzít, protože adresa je u nás zamčená. */
  locked: KnxSyncChange[];
  /** Hlavní datový typ v ETS jiný, než odpovídá funkci. */
  dptMismatch: { id: Id; address: string; expected: string; ets: string }[];
  onlyEts: EtsSnapshot['groupAddresses'];
  onlyOurs: { id: Id; address: string; name: string }[];
  devices: KnxSyncDevice[];
  linesOnlyEts: EtsSnapshot['lines'];
}

/** „DPST-1-1“ (zápis exportu) → „1.001“ (zápis importu). */
const dptOf = (f: ControlFunction) => {
  const [, main, sub] = KNX_DPT[f].split('-');
  return `${main}.${sub!.padStart(3, '0')}`;
};

const norm = (s: string) => s.trim().toLocaleLowerCase('cs');
const mainType = (dpt: string) => dpt.split('.')[0]!;

function addressKey(address: string, sep: '/' | '.'): number[] {
  return address.split(sep).map(Number);
}

function compareAddress(sep: '/' | '.') {
  return (x: string, y: string) => {
    const a = addressKey(x, sep);
    const b = addressKey(y, sep);
    for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return (a[i] ?? 0) - (b[i] ?? 0);
    return 0;
  };
}
const byGa = compareAddress('/');
const byPa = compareAddress('.');

/** Názvy, které jsou na své straně jedinečné (párování podle názvu jen jednoznačně). */
function uniqueByName<T>(items: T[], name: (t: T) => string): Map<string, T> {
  const seen = new Map<string, T | null>();
  for (const it of items) {
    const key = norm(name(it));
    if (!key) continue;
    seen.set(key, seen.has(key) ? null : it);
  }
  return new Map([...seen].filter((e): e is [string, T] => e[1] !== null));
}

export function diffKnxproj(p: Project, ets: EtsSnapshot): KnxSyncPlan {
  const ours = Object.values(p.groupAddresses);
  const oursByAddress = new Map(ours.map((g) => [g.address, g]));
  const pairs: { ours: (typeof ours)[number]; ets: EtsSnapshot['groupAddresses'][number] }[] = [];
  const restEts: EtsSnapshot['groupAddresses'] = [];
  const pairedOurs = new Set<Id>();
  for (const e of ets.groupAddresses) {
    const g = oursByAddress.get(e.address);
    if (g) {
      pairs.push({ ours: g, ets: e });
      pairedOurs.add(g.id);
    } else restEts.push(e);
  }
  const etsByName = uniqueByName(restEts, (e) => e.name);
  const oursByName = uniqueByName(
    ours.filter((g) => !pairedOurs.has(g.id)),
    (g) => g.name,
  );
  const onlyEts: KnxSyncPlan['onlyEts'] = [];
  for (const e of restEts) {
    const key = norm(e.name);
    const g = key && etsByName.get(key) === e ? oursByName.get(key) : undefined;
    if (g) {
      pairs.push({ ours: g, ets: e });
      pairedOurs.add(g.id);
    } else onlyEts.push(e);
  }

  const changes: KnxSyncChange[] = [];
  const locked: KnxSyncChange[] = [];
  const dptMismatch: KnxSyncPlan['dptMismatch'] = [];
  for (const { ours: g, ets: e } of pairs) {
    const change: KnxSyncChange = { id: g.id, address: g.address, name: g.name };
    if (e.address !== g.address) change.toAddress = e.address;
    if (e.name.trim() && e.name.trim() !== g.name.trim()) change.toName = e.name.trim();
    if (change.toAddress !== undefined || change.toName !== undefined)
      (g.locked ? locked : changes).push(change);
    const expected = dptOf(g.function);
    if (e.dpt && mainType(e.dpt) !== mainType(expected))
      dptMismatch.push({ id: g.id, address: g.address, expected, ets: e.dpt });
  }
  const byChangeAddress = (a: KnxSyncChange, b: KnxSyncChange) => byGa(a.address, b.address);

  // zařízení podle fyzické adresy
  const devices = new Map<string, KnxSyncDevice>();
  for (const m of Object.values(p.busMembers)) {
    const line = p.busLines[m.lineId];
    if (!line) continue;
    const address = `${line.area}.${line.line}.${m.index}`;
    const label =
      m.member.kind === 'device'
        ? (p.devices[m.member.deviceId]?.label ?? null)
        : (p.panelDevices[m.member.panelDeviceId]?.label ?? null);
    devices.set(address, { address, ours: { ...m.member }, label, ets: null });
  }
  for (const d of ets.devices) {
    const info = { name: d.name, room: d.room, groupAddresses: d.groupAddresses.length };
    const hit = devices.get(d.address);
    if (hit) hit.ets = info;
    else devices.set(d.address, { address: d.address, ours: null, label: null, ets: info });
  }
  const lineKeys = new Set(Object.values(p.busLines).map((l) => `${l.area}.${l.line}`));

  return {
    changes: changes.sort(byChangeAddress),
    locked: locked.sort(byChangeAddress),
    dptMismatch: dptMismatch.sort((a, b) => byGa(a.address, b.address)),
    onlyEts: onlyEts.sort((a, b) => byGa(a.address, b.address)),
    onlyOurs: ours
      .filter((g) => !pairedOurs.has(g.id))
      .map((g) => ({ id: g.id, address: g.address, name: g.name }))
      .sort((a, b) => byGa(a.address, b.address)),
    devices: [...devices.values()].sort((a, b) => byPa(a.address, b.address)),
    linesOnlyEts: ets.lines.filter((l) => !lineKeys.has(`${l.area}.${l.line}`)),
  };
}

/**
 * Převezme vybrané změny z ETS najednou (jedno zpět). Kolize adres se kontroluje až po všech
 * změnách, takže projde i prohození dvou adres. Mění jen uživatel; zamčené adresy odmítne.
 */
export const applyKnxSync = defineCommand<{
  changes: { id: Id; address?: string; name?: string }[];
}>('knx.sync.apply', (d, { changes }, ctx) => {
  if (ctx.actor !== 'user') throw new CommandError('Převzetí z ETS potvrzuje jen uživatel.');
  for (const c of changes) {
    const g = d.groupAddresses[c.id];
    if (!g) throw new CommandError(`Skupinová adresa ${c.id} neexistuje.`);
    if (g.locked) throw new CommandError(`Skupinová adresa ${g.address} je zamčená.`);
    if (c.address !== undefined) {
      const parsed = parseGroupAddress(c.address);
      if (!parsed) throw new CommandError('Skupinová adresa má tvar H/S/P (0–31/0–7/0–255).');
      g.address = parsed.join('/');
    }
    if (c.name !== undefined) g.name = c.name;
    g.origin = 'manual';
  }
  const seen = new Set<string>();
  for (const g of Object.values(d.groupAddresses)) {
    if (seen.has(g.address))
      throw new CommandError(`Adresa ${g.address} by patřila dvěma funkcím.`);
    seen.add(g.address);
  }
});
