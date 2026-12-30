import type { CatalogItem } from '@ed/catalog';
import { type CableKind, type Id, type Project, isAssemblyBridge } from '@ed/core';
import { resolveDevice } from '@ed/geometry';
import { isContact, panelFeeder } from '../connections';
import { twoOptOpenPath } from '../two-opt';

/**
 * Které kabely v projektu jsou (M4 C4): silový kabel z každého připojení (prvek → předchozí prvek
 * nebo rozvaděč přístroje; u okenního kontaktu signální), přívod podružného rozvaděče z nadřazeného, sběrnicový kabel mezi sousedy řetězu účastníků linie KNX a
 * slaboproudý kabel z každého propojeného portu do racku (do hvězdy, v2 S2).
 */
export interface CableSpec {
  /** Prvek, který kabel napájí (konec „od“). */
  deviceId: Id;
  kind: CableKind;
  /** Port prvku (slaboproud: zásuvka 2× RJ45 má dva kabely); silový a sběrnice 0. */
  port: number;
  /** Prvek na druhém konci (předchozí prvek, nebo značka rozvaděče). */
  toDeviceId: Id;
  toPanel: boolean;
  /** Výchozí typ z katalogu (bez přepisu uživatele). */
  defaultType: string | null;
  /** Linie u sběrnicového kabelu. */
  lineId: Id | null;
  /** Přívod podružného rozvaděče: na obou koncích je rozvaděč. */
  feeder?: true;
}

type ItemOf = (code: string) => CatalogItem | null;

/** Výchozí kabel prvku: z přípojného místa daného druhu, jinak výchozí kabel položky. */
export function defaultCableType(item: CatalogItem | null, kind: CableKind): string | null {
  if (!item) return null;
  const type = kind === 'bus' ? 'knx' : kind === 'signal' || kind === 'alarm' ? kind : 'power';
  const port = item.ports.find((x) => x.type === type);
  if (port?.cableTypes[0]) return port.cableTypes[0];
  if (kind === 'bus' && item.ports.some((x) => x.type === 'power')) return null;
  return item.defaultCable;
}

const planPos = (p: Project, id: Id) => {
  const d = p.devices[id];
  const pose = d ? resolveDevice(p, d)?.pose : null;
  const floor = d ? p.floors[d.floorId] : undefined;
  return { x: pose?.x ?? 0, y: pose?.y ?? 0, z: floor?.elevationMm ?? 0 };
};

const gap = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y) + Math.abs(a.z - b.z);

/**
 * Pořadí účastníků linie: nejbližší soused od rozvaděče a zlepšení 2-opt (otevřená cesta
 * s pevným začátkem). Deterministické: shody rozhoduje ID.
 */
export function busChain(
  p: Project,
  startId: Id | null,
  members: Id[],
  manual: readonly Id[] | null = null,
): Id[] {
  const pos = new Map(members.map((m) => [m, planPos(p, m)]));
  // ruční pořadí (Q27): jeho účastníci první, ostatní za ně nejbližším sousedem, bez 2-opt
  const fixed = manual ? manual.filter((m) => pos.has(m)) : [];
  const rest = members.filter((m) => !fixed.includes(m)).sort();
  const order: Id[] = [...fixed];
  let cur = fixed.length ? pos.get(fixed.at(-1)!)! : startId ? planPos(p, startId) : null;
  while (rest.length) {
    let bi = 0;
    if (cur) {
      let best = Infinity;
      rest.forEach((m, i) => {
        const d = gap(cur!, pos.get(m)!);
        if (d < best - 1e-9) {
          best = d;
          bi = i;
        }
      });
    }
    const [m] = rest.splice(bi, 1);
    order.push(m!);
    cur = pos.get(m!)!;
  }
  if (fixed.length) return order;
  // 2-opt: začátek je rozvaděč, konec volný
  const start = startId ? planPos(p, startId) : null;
  return twoOptOpenPath(order, (a, b) => {
    const from = a === null ? start : pos.get(a)!;
    return from ? gap(from, pos.get(b)!) : 0;
  });
}

/** Řetěz kabelu linie: rozvaděč linie (je-li) a pořadí účastníků v půdorysu. */
export function busLineChain(p: Project, lineId: Id): { start: Id | null; chain: Id[] } {
  const line = p.busLines[lineId];
  if (!line) return { start: null, chain: [] };
  const members = Object.values(p.busMembers)
    .filter((m) => m.lineId === line.id && m.member.kind === 'device')
    .map((m) => (m.member.kind === 'device' ? m.member.deviceId : ('' as Id)))
    .filter((id) => p.devices[id]);
  const panel = line.panelId ? p.panels[line.panelId] : undefined;
  const start = panel && p.devices[panel.deviceId] ? panel.deviceId : null;
  return { start, chain: busChain(p, start, members, line.order) };
}

/** Každá větev směřuje jen k dřívějšímu účastníku nebo ke zdroji. */
export function busParents(p: Project, lineId: Id) {
  const { start, chain } = busLineChain(p, lineId);
  const mode = p.busLines[lineId]?.topology ?? 'chain';
  const parents = new Map<Id, Id>();
  const seen = start ? [start] : [];
  const pos = new Map([...seen, ...chain].map((id) => [id, planPos(p, id)]));
  for (const id of chain) {
    let prev = seen.at(-1);
    if (mode === 'star') prev = start ?? undefined;
    if (mode === 'tree')
      for (const v of seen) {
        if (!prev || gap(pos.get(v)!, pos.get(id)!) < gap(pos.get(prev)!, pos.get(id)!)) prev = v;
      }
    if (prev && prev !== id) parents.set(id, prev);
    seen.push(id);
  }
  return parents;
}

export function cableSpecs(p: Project, itemOf: ItemOf): CableSpec[] {
  const out: CableSpec[] = [];
  const item = (id: Id) => {
    const d = p.devices[id];
    return d ? itemOf(d.catalogCode) : null;
  };
  for (const c of Object.values(p.connections)) {
    // propojka zásuvek v rámečku je uvnitř krabice, vlastní kabel nemá
    if (isAssemblyBridge(p, c)) continue;
    let toDeviceId: Id | null;
    let toPanel = false;
    if (c.to.kind === 'device') toDeviceId = c.to.deviceId;
    else {
      const pd = p.panelDevices[c.to.panelDeviceId];
      const panel = pd ? p.panels[pd.panelId] : undefined;
      toDeviceId = panel?.deviceId ?? null;
      toPanel = true;
    }
    if (!toDeviceId || !p.devices[toDeviceId] || !p.devices[c.deviceId]) continue;
    // bezpotenciálový kontakt nevede síťové napětí, má vlastní druh kabelu
    const kind = isContact(item(c.deviceId)) ? 'signal' : 'power';
    out.push({
      deviceId: c.deviceId,
      kind,
      port: 0,
      toDeviceId,
      toPanel,
      defaultType: defaultCableType(item(c.deviceId), kind),
      lineId: null,
    });
  }
  for (const x of Object.values(p.panels)) {
    const feed = panelFeeder(p, x.deviceId);
    if (!feed || !p.devices[x.deviceId] || !p.devices[feed.parent.deviceId]) continue;
    // značka rozvaděče připojená jako prvek už kabel má
    if (out.some((s) => s.deviceId === x.deviceId)) continue;
    out.push({
      deviceId: x.deviceId,
      kind: 'power',
      port: 0,
      toDeviceId: feed.parent.deviceId,
      toPanel: true,
      defaultType: feed.terminal
        ? (p.panelDevices[feed.terminal.panelDeviceId]?.feederCable ?? null)
        : null,
      lineId: null,
      feeder: true,
    });
  }
  for (const line of Object.values(p.busLines)) {
    const start = line.panelId ? p.panels[line.panelId]?.deviceId : null;
    busParents(p, line.id).forEach((prev, id) => {
      out.push({
        deviceId: id,
        kind: 'bus',
        port: 0,
        toDeviceId: prev,
        toPanel: prev === start,
        defaultType: defaultCableType(item(id), 'bus'),
        lineId: line.id,
      });
    });
  }
  for (const l of Object.values(p.portLinks)) {
    const rd = p.rackDevices[l.rackDeviceId];
    const rack = rd ? p.racks[rd.rackId] : undefined;
    if (!rack || !p.devices[rack.deviceId] || !p.devices[l.deviceId]) continue;
    out.push({
      deviceId: l.deviceId,
      kind: l.kind,
      port: l.port,
      toDeviceId: rack.deviceId,
      toPanel: true,
      // typ volí uživatel v nastavení slaboproudu (Q69); nezvolený = nález typeUnknown
      defaultType: l.kind === 'data' ? p.lowVoltage.dataCableType : p.lowVoltage.coaxCableType,
      lineId: null,
    });
  }
  const alarm = (deviceId: Id, unitId: Id, after: Id | null) => {
    const toDeviceId = after ?? p.alarmUnits[unitId]?.deviceId;
    if (!toDeviceId || !p.devices[toDeviceId] || !p.devices[deviceId]) return;
    out.push({
      deviceId,
      kind: 'alarm',
      port: 0,
      toDeviceId,
      toPanel: after === null,
      defaultType: defaultCableType(item(deviceId), 'alarm'),
      lineId: null,
    });
  };
  for (const u of Object.values(p.alarmUnits))
    if (u.panelId) alarm(u.deviceId, u.panelId, u.afterDeviceId);
  for (const l of Object.values(p.alarmLinks))
    if (l.connection !== 'wireless') {
      const unit = p.alarmUnits[l.unitId];
      // sběrnice vede z ústředny, i když prvek patří k expandéru
      if (unit)
        alarm(
          l.deviceId,
          l.connection === 'bus' ? (unit.panelId ?? unit.id) : unit.id,
          l.afterDeviceId,
        );
    }
  return out.sort(
    (a, b) =>
      a.kind.localeCompare(b.kind) || a.deviceId.localeCompare(b.deviceId) || a.port - b.port,
  );
}

/** Skupina kabelů, které vedou do jednoho racku (obdoba klíče vývodu). */
export const rackKey = (rackId: Id) => 'rack:' + rackId;

export function endpointKey(v: Pick<CableSpec, 'deviceId' | 'kind' | 'port'>) {
  return v.deviceId + '#' + v.kind + '#' + v.port;
}

export function cablesByEndpoint(p: Project) {
  return new Map(Object.values(p.cables).map((c) => [endpointKey(c), c]));
}
