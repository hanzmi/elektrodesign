import type { CatalogItem } from '@ed/catalog';
import {
  type Command,
  type CommandContext,
  type Id,
  type IdGenerator,
  type PortLink,
  type Project,
  type RackDevice,
  type RackDeviceKind,
  execute,
} from '@ed/core';
import { pointInPolygon, resolveDevice, resolveFloorRooms } from '@ed/geometry';
import {
  rackLinkAt,
  switchPortAt,
  hasPoe,
  addRackDevice,
  firstFreeU,
  linkPort,
  unlinkPort,
  updateRackDevice,
  type PortSetting,
} from './rack-commands';
import { portIssues } from './rack-links';

/**
 * Návrh kabeláže slaboproudu do hvězdy (v2 S2): každý datový port prvku dostane port patch
 * panelu v racku, koaxiální port výstup rozbočovače TV. Chybějící patch panely, switch a
 * rozbočovač návrh doplní (Q68). Ruční a zamčená propojení a přístroje zůstanou beze změny,
 * opakovaný návrh drží stávající automatická propojení, dokud platí.
 */

export type ItemOf = (code: string) => CatalogItem | null;

/** Patch panel 1U po 24 portech (Q68). */
export const PATCH_PANEL_PORTS = 24;
/** Velikosti switchů, ze kterých návrh vybírá nejmenší dostatečnou. */
export const SWITCH_SIZES = [8, 16, 24, 48] as const;

/** Počet datových a koaxiálních portů prvku (počty z katalogu, jinak přípojná místa). */
export function lvPorts(item: CatalogItem | null): { data: number; coax: number } {
  if (!item) return { data: 0, coax: 0 };
  const count = (t: string) => item.ports.filter((x) => x.type === t).length;
  return {
    data: item.lowVoltage?.dataPorts ?? count('data'),
    coax: item.lowVoltage?.coaxPorts ?? count('coax'),
  };
}

/**
 * Prvek napájený přes PoE: katalog uvádí příkon PoE, nebo jde o kameru či přístupový bod
 * (zvyklost; příkon zůstává neznámý, dokud ho katalog nemá).
 */
export function needsPoe(item: CatalogItem | null): boolean {
  if (!item) return false;
  return (
    (item.lowVoltage?.poeW ?? 0) > 0 || item.category === 'camera' || item.category === 'wifiAp'
  );
}

interface Spot {
  floorId: Id;
  floorIndex: number;
  x: number;
  y: number;
  /** Číslo místnosti pro řazení; '' = mimo místnost. */
  room: string;
  roomName: string;
}

/** Poloha, podlaží a místnost prvků slaboproudu (pro přiřazení k racku a pořadí portů). */
function spots(p: Project, ids: Iterable<Id>): Map<Id, Spot> {
  const rooms = new Map<
    Id,
    { number: string; name: string; polygon: { x: number; y: number }[] }[]
  >();
  const out = new Map<Id, Spot>();
  for (const id of ids) {
    const d = p.devices[id];
    if (!d) continue;
    if (!rooms.has(d.floorId))
      rooms.set(
        d.floorId,
        resolveFloorRooms(p, d.floorId).rooms.flatMap((r) =>
          r.polygon
            ? [
                {
                  number: p.rooms[r.id]?.number ?? '',
                  name: p.rooms[r.id]?.name ?? '',
                  polygon: r.polygon,
                },
              ]
            : [],
        ),
      );
    const pose = resolveDevice(p, d)?.pose ?? { x: 0, y: 0, rotationDeg: 0 };
    const rad = (pose.rotationDeg * Math.PI) / 180;
    const probe = { x: pose.x + 50 * Math.cos(rad), y: pose.y + 50 * Math.sin(rad) };
    const room = rooms.get(d.floorId)!.find((r) => pointInPolygon(probe, r.polygon));
    out.set(id, {
      floorId: d.floorId,
      floorIndex: p.floorOrder.indexOf(d.floorId),
      x: pose.x,
      y: pose.y,
      room: room?.number ?? '',
      roomName: room?.name ?? '',
    });
  }
  return out;
}

/** Číslo a název místnosti prvků; mimo místnost prázdné. */
export function deviceRooms(p: Project, ids: Iterable<Id>): Map<Id, string> {
  return new Map(
    [...spots(p, ids)].map(([id, s]) => [id, [s.room, s.roomName].filter(Boolean).join(' ')]),
  );
}

const byLabel = (a: { label: string; id: Id }, b: { label: string; id: Id }) =>
  a.label.localeCompare(b.label, 'cs', { numeric: true }) || a.id.localeCompare(b.id);

/**
 * Rack, do kterého patří prvek (Q67): `single` = hlavní (první podle označení) rack; `perFloor` =
 * racky, které obsluhují podlaží prvku, z nich rack na stejném podlaží a nejbližší.
 */
export function rackFor(p: Project, deviceId: Id, at?: Map<Id, Spot>): Id | null {
  const racks = Object.values(p.racks)
    .filter((r) => p.devices[r.deviceId])
    .sort(byLabel);
  if (racks.length === 0) return null;
  if (p.lowVoltage.rackAssignment === 'single') return racks[0]!.id;
  const pos = at ?? spots(p, [deviceId, ...racks.map((r) => r.deviceId)]);
  const me = pos.get(deviceId);
  if (!me) return null;
  const serving = racks.filter((r) => r.floorIds === null || r.floorIds.includes(me.floorId));
  let best: { id: Id; score: number } | null = null;
  for (const r of serving) {
    const at2 = pos.get(r.deviceId);
    if (!at2) continue;
    const score =
      (at2.floorId === me.floorId ? 0 : 1e12 + Math.abs(at2.floorIndex - me.floorIndex) * 1e9) +
      Math.hypot(at2.x - me.x, at2.y - me.y);
    if (!best || score < best.score) best = { id: r.id, score };
  }
  return best?.id ?? null;
}

export type CablingChange =
  | {
      kind: 'addRackDevice';
      id: Id;
      rackId: Id;
      rdKind: RackDeviceKind;
      ports: number;
      poe: boolean;
    }
  | {
      kind: 'link';
      deviceId: Id;
      portKind: 'data' | 'coax';
      port: number;
      rackDeviceId: Id;
      rackPort: number;
      switchDeviceId: Id | null;
      switchPort: number | null;
    }
  | { kind: 'unlink'; deviceId: Id; portKind: 'data' | 'coax'; port: number }
  | { kind: 'switchPoe'; id: Id; label: string };

export type CablingWarningCode =
  'noRack' | 'noRackForFloor' | 'rackFull' | 'dataCableTypeMissing' | 'coaxCableTypeMissing';

export interface CablingWarning {
  code: CablingWarningCode;
  params: Record<string, string | number>;
}

export interface CablingProposal {
  /** Příkazy pro automatiku v pořadí provedení (jeden krok historie). */
  commands: Command[];
  changes: CablingChange[];
  warnings: CablingWarning[];
  /** Stav po přijetí návrhu. */
  preview: Project;
}

interface PortNeed {
  deviceId: Id;
  kind: 'data' | 'coax';
  port: number;
  poe: boolean;
}

/** Návrh kabeláže do hvězdy. Neprovádí nic – vrací příkazy a náhled. */
export function proposeCabling(
  project: Project,
  opts: { itemOf: ItemOf; ids: IdGenerator },
): CablingProposal {
  const ctx: CommandContext = { ids: opts.ids, actor: 'automation' };
  const commands: Command[] = [];
  const changes: CablingChange[] = [];
  const warnings: CablingWarning[] = [];
  let p = project;
  const run = (c: Command) => {
    p = execute(p, c, ctx).state;
    commands.push(c);
  };

  // 1) porty prvků slaboproudu a jejich rack
  const needs: PortNeed[] = [];
  for (const d of Object.values(project.devices)) {
    const item = opts.itemOf(d.catalogCode);
    const n = lvPorts(item);
    const poe = needsPoe(item);
    for (let i = 0; i < n.data; i++) needs.push({ deviceId: d.id, kind: 'data', port: i, poe });
    for (let i = 0; i < n.coax; i++)
      needs.push({ deviceId: d.id, kind: 'coax', port: i, poe: false });
  }
  const pos = spots(project, [
    ...new Set([
      ...needs.map((x) => x.deviceId),
      ...Object.values(project.racks).map((r) => r.deviceId),
    ]),
  ]);
  needs.sort((a, b) => {
    const sa = pos.get(a.deviceId)!;
    const sb = pos.get(b.deviceId)!;
    return (
      sa.floorIndex - sb.floorIndex ||
      sa.room.localeCompare(sb.room, 'cs', { numeric: true }) ||
      Math.round(sa.y - sb.y) ||
      Math.round(sa.x - sb.x) ||
      a.deviceId.localeCompare(b.deviceId) ||
      a.kind.localeCompare(b.kind) ||
      a.port - b.port
    );
  });
  if (needs.length === 0) return { commands, changes, warnings, preview: p };
  if (Object.keys(project.racks).length === 0) {
    warnings.push({ code: 'noRack', params: { ports: needs.length } });
    return { commands, changes, warnings, preview: p };
  }

  const linkOf = (n: PortNeed): PortLink | undefined =>
    Object.values(p.portLinks).find(
      (l) => l.deviceId === n.deviceId && l.kind === n.kind && l.port === n.port,
    );
  const isFixed = (l: PortLink) => l.locked || l.origin === 'manual';
  const devs = (rackId: Id, kind: RackDeviceKind): RackDevice[] =>
    Object.values(p.rackDevices)
      .filter((x) => x.rackId === rackId && x.kind === kind)
      .sort((a, b) => a.positionU - b.positionU || a.id.localeCompare(b.id));

  // 2) rozdělení do racků; ruční propojení drží rack svého přístroje
  const perRack = new Map<Id, PortNeed[]>();
  const noRackFloors = new Set<Id>();
  for (const n of needs) {
    const l = linkOf(n);
    const fixedRack = l && isFixed(l) ? p.rackDevices[l.rackDeviceId]?.rackId : undefined;
    const rackId = fixedRack ?? rackFor(project, n.deviceId, pos);
    if (!rackId) {
      noRackFloors.add(pos.get(n.deviceId)!.floorId);
      continue;
    }
    perRack.set(rackId, [...(perRack.get(rackId) ?? []), n]);
  }
  for (const f of noRackFloors)
    warnings.push({ code: 'noRackForFloor', params: { floor: project.floors[f]?.name ?? f } });

  // 3) neplatná nebo přesunutá automatická propojení se uvolní
  for (const n of needs) {
    const l = linkOf(n);
    if (!l || isFixed(l)) continue;
    const target = p.rackDevices[l.rackDeviceId];
    const want = [...perRack.entries()].find(([, list]) => list.includes(n))?.[0];
    const valid = !!target && target.rackId === want && l.rackPort < target.ports;
    if (!valid) {
      run(unlinkPort({ deviceId: n.deviceId, kind: n.kind, port: n.port }));
      changes.push({ kind: 'unlink', deviceId: n.deviceId, portKind: n.kind, port: n.port });
    }
  }

  for (const [rackId, list] of [...perRack.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const rack = p.racks[rackId]!;
    const add = (kind: RackDeviceKind, ports: number, poe: boolean): Id | null => {
      if (firstFreeU(p, rackId, 1) === null) {
        if (!warnings.some((w) => w.code === 'rackFull' && w.params['rack'] === rack.label))
          warnings.push({ code: 'rackFull', params: { rack: rack.label } });
        return null;
      }
      const id = opts.ids.next();
      run(addRackDevice({ id, rackId, kind, ports, poe, heightU: 1, reason: 'cabling' }));
      changes.push({ kind: 'addRackDevice', id, rackId, rdKind: kind, ports, poe });
      return id;
    };
    const used = (rdId: Id, field: 'rack' | 'switch') =>
      new Set(
        Object.values(p.portLinks).flatMap((l) =>
          field === 'rack'
            ? l.rackDeviceId === rdId
              ? [l.rackPort]
              : []
            : l.switchDeviceId === rdId && l.switchPort !== null
              ? [l.switchPort]
              : [],
        ),
      );
    /** Volné porty přístrojů druhu `kind`, chybí-li `count`, doplní nový přístroj. */
    const freePorts = (
      kind: 'patchPanel' | 'tvSplitter',
      count: number,
      size: (missing: number) => number,
      poe: boolean,
      field: 'rack' | 'switch',
    ) => {
      const out: { id: Id; port: number }[] = [];
      for (const rd of devs(rackId, kind)) {
        const taken = used(rd.id, field);
        for (let i = 0; i < rd.ports && out.length < count; i++)
          if (!taken.has(i)) out.push({ id: rd.id, port: i });
      }
      while (out.length < count) {
        const id = add(kind, size(count - out.length), poe);
        if (!id) break;
        const ports = p.rackDevices[id]!.ports;
        for (let i = 0; i < ports && out.length < count; i++) out.push({ id, port: i });
      }
      return out;
    };

    const open = list.filter((n) => !linkOf(n));
    const data = open.filter((n) => n.kind === 'data');
    const coax = open.filter((n) => n.kind === 'coax');
    const panelPorts = freePorts('patchPanel', data.length, () => PATCH_PANEL_PORTS, false, 'rack');
    const splitterPorts = freePorts('tvSplitter', coax.length, (m) => m, false, 'rack');
    // patch kabely: datová propojení racku bez switche (i stávající), PoE se pozná podle prvků
    const all = list.filter((n) => n.kind === 'data');
    const needSwitch = all.filter((n) => {
      const l = linkOf(n);
      if (!l) return true;
      if (isFixed(l)) return false;
      const sw = l.switchDeviceId ? p.rackDevices[l.switchDeviceId] : null;
      if (!sw || l.switchPort === null) return true;
      const port = switchPortAt(sw, l.switchPort);
      return port.sfp || (n.poe && !port.poe);
    });
    const available: { id: Id; port: number; poe: boolean; info: PortSetting }[] = [];
    const collect = (sw: RackDevice) => {
      const taken = used(sw.id, 'switch');
      for (let i = 0; i < sw.ports; i++) {
        const info = switchPortAt(sw, i);
        if (!taken.has(i) && !info.sfp && !rackLinkAt(p, sw.id, i))
          available.push({ id: sw.id, port: i, poe: info.poe, info });
      }
    };
    for (const sw of devs(rackId, 'switch')) collect(sw);
    const required = needSwitch.filter((n) => n.poe).length;
    let missing = required - available.filter((x) => x.poe).length;
    for (const sw of devs(rackId, 'switch')) {
      if (missing <= 0) break;
      if (sw.poe || sw.locked || sw.origin !== 'auto' || sw.portSettings?.length) continue;
      const free = available.filter((x) => x.id === sw.id);
      if (!free.length) continue;
      run(updateRackDevice({ id: sw.id, poe: true }));
      changes.push({ kind: 'switchPoe', id: sw.id, label: sw.label });
      for (const x of free) x.poe = true;
      missing -= free.length;
    }
    while (available.length < needSwitch.length || missing > 0) {
      const size = Math.max(needSwitch.length - available.length, missing);
      const id = add('switch', SWITCH_SIZES.find((s) => s >= size) ?? 48, missing > 0);
      if (!id) break;
      const sw = p.rackDevices[id]!;
      collect(sw);
      if (sw.poe) missing -= sw.ports;
    }
    // Zásuvkám přednostně přidělíme běžné porty. Napájené rezervujeme pro kamery a AP.
    let remaining = required;
    const assignments = new Map<PortNeed, { id: Id; port: number }>();
    for (const n of needSwitch) {
      // známá rychlost prvku: nejpomalejší port, který mu stačí; jinak první volný
      const item = opts.itemOf(p.devices[n.deviceId]?.catalogCode ?? '');
      const rank = (x: (typeof available)[number]): number =>
        !item?.lowVoltage?.speedMbps
          ? 0
          : portIssues(item, x.info).length
            ? Infinity
            : (x.info.speedMbps ?? 0);
      let index = -1;
      available.forEach((x, i) => {
        if (x.poe === n.poe && (index < 0 || rank(x) < rank(available[index]!))) index = i;
      });
      if (n.poe) remaining--;
      else if (index < 0 && available.length > remaining) index = 0;
      if (index >= 0) assignments.set(n, available.splice(index, 1)[0]!);
    }
    const assign = (n: PortNeed, target: { id: Id; port: number } | undefined) => {
      const existing = linkOf(n);
      const rackDeviceId = existing?.rackDeviceId ?? target?.id;
      const rackPort = existing?.rackPort ?? target?.port;
      if (rackDeviceId === undefined || rackPort === undefined) return;
      const sw = assignments.get(n);
      const switchDeviceId = sw?.id ?? existing?.switchDeviceId ?? null;
      const switchPort = sw?.port ?? existing?.switchPort ?? null;
      if (
        existing &&
        existing.switchDeviceId === switchDeviceId &&
        existing.switchPort === switchPort
      )
        return;
      run(
        linkPort({
          deviceId: n.deviceId,
          kind: n.kind,
          port: n.port,
          rackDeviceId,
          rackPort,
          switchDeviceId,
          switchPort,
        }),
      );
      changes.push({
        kind: 'link',
        deviceId: n.deviceId,
        portKind: n.kind,
        port: n.port,
        rackDeviceId,
        rackPort,
        switchDeviceId,
        switchPort,
      });
    };
    for (const n of all) {
      const l = linkOf(n);
      if (l && isFixed(l)) continue;
      assign(n, l ? undefined : panelPorts[data.indexOf(n)]);
    }
    coax.forEach((n, i) => assign(n, splitterPorts[i]));
  }

  const linked = Object.values(p.portLinks);
  if (linked.some((l) => l.kind === 'data') && !p.lowVoltage.dataCableType)
    warnings.push({ code: 'dataCableTypeMissing', params: {} });
  if (linked.some((l) => l.kind === 'coax') && !p.lowVoltage.coaxCableType)
    warnings.push({ code: 'coaxCableTypeMissing', params: {} });
  return { commands, changes, warnings, preview: p };
}

export interface PoeRow {
  missingPorts?: number[];
  switchId: Id;
  label: string;
  /** Součet příkonů PoE připojených prvků, W; null = některý prvek příkon nemá. */
  demandW: number | null;
  budgetW: number | null;
  devices: number;
  /** Překročení rozpočtu; null = nelze ověřit. */
  over: boolean | null;
}

/** PoE rozpočet switchů (pravidlo LV.POE_BUDGET): ověří se jen při známém příkonu i rozpočtu. */
export function poeReport(p: Project, itemOf: ItemOf): PoeRow[] {
  return Object.values(p.rackDevices)
    .filter((x) => x.kind === 'switch')
    .sort((a, b) => a.label.localeCompare(b.label, 'cs', { numeric: true }))
    .flatMap((sw) => {
      const missingPorts: number[] = [];
      const fed = Object.values(p.portLinks).flatMap((l) => {
        if (l.switchDeviceId !== sw.id || l.switchPort === null) return [];
        const item = itemOf(p.devices[l.deviceId]?.catalogCode ?? '');
        if (!needsPoe(item)) return [];
        if (!switchPortAt(sw, l.switchPort).poe) missingPorts.push(l.switchPort + 1);
        return [item];
      });
      if (fed.length === 0) return [];
      const known = fed.every((i) => (i?.lowVoltage?.poeW ?? null) !== null);
      const demandW = known ? fed.reduce((s, i) => s + (i!.lowVoltage!.poeW ?? 0), 0) : null;
      const budgetW = hasPoe(sw) ? sw.poeBudgetW : 0;
      const over = demandW === null || budgetW === null ? null : demandW > budgetW;
      return [
        {
          switchId: sw.id,
          label: sw.label,
          demandW,
          budgetW,
          devices: fed.length,
          over,
          ...(missingPorts.length ? { missingPorts } : {}),
        },
      ];
    });
}
