import { type Draft, isDraft } from 'immer';
import type { Id } from './ids';
import type { Connection, Project } from './model';

/**
 * Úklid vazeb (připojení, ovládání, rozvaděče) při mazání entit, aby model zůstal konzistentní.
 * Volá se uvnitř příkazů, takže je součástí jednoho kroku undo.
 */

type D = Draft<Project>;

const byDevice = new WeakMap<object, Map<Id, Connection>>();

/**
 * Připojení prvku (nejvýš jedno). Zmrazený stav projektu má rejstřík, protože výpočty se na
 * připojení ptají u každého prvku celé stavby. Rozpracovaný příkaz (draft) i nezmrazený projekt
 * se ještě mohou změnit, proto se procházejí přímo.
 */
export function connectionOfDevice(d: Project | D, deviceId: Id): Connection | undefined {
  const all = d.connections;
  if (isDraft(all) || !Object.isFrozen(all))
    return Object.values(all).find((c) => c.deviceId === deviceId);
  let index = byDevice.get(all);
  if (!index) {
    index = new Map();
    for (const c of Object.values(all)) if (!index.has(c.deviceId)) index.set(c.deviceId, c);
    byDevice.set(all, index);
  }
  return index.get(deviceId);
}

/** Prvek, u kterého kabel připojení končí (u vývodu je to značka rozvaděče). */
function cableEnd(d: Project | D, to: Connection['to']): Id | undefined {
  if (to.kind === 'device') return to.deviceId;
  return d.panels[d.panelDevices[to.panelDeviceId]?.panelId ?? ('' as Id)]?.deviceId;
}

/**
 * Připojení zaniká (`to` = null) nebo vede jinam: ručně nakreslený tvar kabelu patřil ke starému
 * cíli a k novému by mířil skrz stěny. Zamčený kabel se nemění.
 */
export function dropCableShape(
  d: D,
  c: Pick<Connection, 'deviceId' | 'to'>,
  to: Connection['to'] | null,
): void {
  if (to && cableEnd(d, to) === cableEnd(d, c.to)) return;
  dropDrawnCables(d, c.deviceId);
}

/** Zahodí ručně nakreslený tvar silového kabelu prvku (i přívodu rozvaděče); zamčený nechá. */
export function dropDrawnCables(d: D, deviceId: Id): void {
  for (const x of Object.values(d.cables)) {
    if (x.deviceId !== deviceId || (x.kind !== 'power' && x.kind !== 'signal')) continue;
    if (x.locked || !x.free) continue;
    x.free = false;
    x.bends = [];
    if (x.cableType === null && !x.viaRoutes.length && !x.entry && !x.frozen) delete d.cables[x.id];
  }
}

/** Smaže přístroj rozvaděče a vše, co na něj odkazuje. */
export function removePanelDeviceCascade(d: D, panelDeviceId: Id): void {
  for (const c of Object.values(d.connections))
    if (c.to.kind === 'panelDevice' && c.to.panelDeviceId === panelDeviceId) {
      dropCableShape(d, c, null);
      delete d.connections[c.id];
    }
  for (const l of Object.values(d.controlLinks))
    if (l.target.kind === 'channel' && l.target.panelDeviceId === panelDeviceId)
      delete d.controlLinks[l.id];
  for (const c of Object.values(d.circuits))
    if (c.panelDeviceId === panelDeviceId) delete d.circuits[c.id];
  for (const m of Object.values(d.busMembers))
    if (m.member.kind === 'panelDevice' && m.member.panelDeviceId === panelDeviceId)
      delete d.busMembers[m.id];
  for (const g of Object.values(d.groupAddresses))
    if (g.target.kind === 'channel' && g.target.panelDeviceId === panelDeviceId)
      delete d.groupAddresses[g.id];
  for (const pd of Object.values(d.panelDevices)) {
    if (pd.rcdId === panelDeviceId) pd.rcdId = null;
    if (pd.supplyId === panelDeviceId) pd.supplyId = null;
    const cs = pd.channelSupplies;
    if (cs?.includes(panelDeviceId)) {
      const left = cs.map((g) => (g === panelDeviceId ? null : g));
      while (left.length && left[left.length - 1] === null) left.pop();
      if (left.length) pd.channelSupplies = left;
      else delete pd.channelSupplies;
    }
  }
  // podružný rozvaděč napájený z tohoto vývodu zůstane pod nadřazeným, jen bez určeného vývodu
  for (const p of Object.values(d.panels))
    if (p.feedDeviceId === panelDeviceId) p.feedDeviceId = null;
  delete d.panelDevices[panelDeviceId];
}

/** Smaže rozvaděč i s přístroji; podřízené rozvaděče ztratí napájení. */
export function removePanelCascade(d: D, panelId: Id): void {
  for (const pd of Object.values(d.panelDevices))
    if (pd.panelId === panelId) removePanelDeviceCascade(d, pd.id);
  for (const p of Object.values(d.panels))
    if (p.fedFrom === panelId) {
      dropDrawnCables(d, p.deviceId);
      p.fedFrom = null;
      p.feedDeviceId = null;
    }
  for (const l of Object.values(d.busLines)) if (l.panelId === panelId) l.panelId = null;
  delete d.panels[panelId];
}

/**
 * Úklid po smazání prvku: jeho připojení zmizí, prvky připojené za ním se přepojí na jeho
 * nadřazený bod (řetěz obvodu se nepřeruší), ovládací vazby zmizí, rozvaděč se smaže.
 */
/** Zařízení TZB i s vazbou místností na rozdělovač. */
export function removeUnitCascade(d: D, unitId: Id): void {
  delete d.units[unitId];
  for (const r of Object.values(d.rooms))
    if (r.heat?.floor?.manifoldId === unitId) delete r.heat.floor;
}

export function removeDeviceLinks(d: D, deviceId: Id): void {
  const own = connectionOfDevice(d, deviceId);
  const upstream = own ? own.to : null;
  if (own) delete d.connections[own.id];
  for (const c of Object.values(d.connections)) {
    if (c.to.kind !== 'device' || c.to.deviceId !== deviceId) continue;
    if (upstream && !(upstream.kind === 'device' && upstream.deviceId === c.deviceId)) {
      dropCableShape(d, c, upstream);
      c.to = { ...upstream };
      // schodišťové zapojení pokračuje, jen když i smazaný spínač byl uprostřed řetězu
      if (!own?.traveller) delete c.traveller;
    } else {
      dropCableShape(d, c, null);
      delete d.connections[c.id];
    }
  }
  for (const l of Object.values(d.controlLinks))
    if (
      l.controllerId === deviceId ||
      (l.target.kind === 'device' && l.target.deviceId === deviceId)
    )
      delete d.controlLinks[l.id];
  for (const m of Object.values(d.busMembers))
    if (m.member.kind === 'device' && m.member.deviceId === deviceId) delete d.busMembers[m.id];
  stripBusOrder(d, deviceId);
  for (const g of Object.values(d.groupAddresses))
    if (g.target.kind === 'device' && g.target.deviceId === deviceId) delete d.groupAddresses[g.id];
  for (const u of Object.values(d.units))
    if (u.controlDeviceId === deviceId) delete u.controlDeviceId;
  for (const c of Object.values(d.cables)) if (c.deviceId === deviceId) delete d.cables[c.id];
  for (const p of Object.values(d.panels)) if (p.deviceId === deviceId) removePanelCascade(d, p.id);
  for (const l of Object.values(d.portLinks)) if (l.deviceId === deviceId) delete d.portLinks[l.id];
  for (const a of Object.values(d.netAddresses))
    if (a.deviceId === deviceId) delete d.netAddresses[a.id];
  for (const r of Object.values(d.racks)) if (r.deviceId === deviceId) removeRackCascade(d, r.id);
  for (const room of Object.values(d.rooms))
    for (const s of room.lightScenes ?? []) if (s.levels[deviceId]) delete s.levels[deviceId];
  for (const f of Object.values(d.knxFunctions))
    if (f.kind === 'offDelay') {
      if (f.deviceId === deviceId) delete d.knxFunctions[f.id];
    } else if (f.kind === 'central') f.except = f.except.filter((x) => x !== deviceId);
    else if (f.kind === 'scenes')
      for (const s of f.scenes) s.states = s.states.filter((x) => x.deviceId !== deviceId);
  for (const l of Object.values(d.alarmLinks))
    if (l.deviceId === deviceId) {
      bridgeAlarmBus(d, deviceId, l.afterDeviceId);
      delete d.alarmLinks[l.id];
    }
  for (const u of Object.values(d.alarmUnits))
    if (u.deviceId === deviceId) removeAlarmUnitCascade(d, u.id);
}

/** Prvky na sběrnici EZS za vyřazeným prvkem naváže na jeho předchůdce. */
export function bridgeAlarmBus(d: D, deviceId: Id, before: Id | null): void {
  for (const x of [...Object.values(d.alarmLinks), ...Object.values(d.alarmUnits)])
    if (x.afterDeviceId === deviceId) x.afterDeviceId = before;
}

/** Smaže jednotku EZS se zapojením; u ústředny i její expandéry, zóny a podsystémy. */
export function removeAlarmUnitCascade(d: D, unitId: Id): void {
  const unit = d.alarmUnits[unitId];
  if (!unit) return;
  if (unit.panelId === null) {
    for (const u of Object.values(d.alarmUnits))
      if (u.panelId === unitId) removeAlarmUnitCascade(d, u.id);
    for (const x of Object.values(d.alarmZones))
      if (x.panelId === unitId) delete d.alarmZones[x.id];
    for (const x of Object.values(d.alarmPartitions))
      if (x.panelId === unitId) delete d.alarmPartitions[x.id];
  }
  bridgeAlarmBus(d, unit.deviceId, unit.afterDeviceId);
  for (const l of Object.values(d.alarmLinks))
    if (l.unitId === unitId) {
      bridgeAlarmBus(d, l.deviceId, l.afterDeviceId);
      delete d.alarmLinks[l.id];
    }
  delete d.alarmUnits[unitId];
}

/** Smaže přístroj racku a propojení portů, která na něj vedou (patch kabel ze switche se odpojí). */
export function removeRackDeviceCascade(d: D, rackDeviceId: Id): void {
  for (const l of Object.values(d.portLinks)) {
    if (l.rackDeviceId === rackDeviceId) delete d.portLinks[l.id];
    else if (l.switchDeviceId === rackDeviceId) {
      l.switchDeviceId = null;
      l.switchPort = null;
    }
  }
  for (const l of Object.values(d.rackLinks))
    if (l.a.rackDeviceId === rackDeviceId || l.b.rackDeviceId === rackDeviceId)
      delete d.rackLinks[l.id];
  for (const a of Object.values(d.netAddresses))
    if (a.rackDeviceId === rackDeviceId) delete d.netAddresses[a.id];
  delete d.rackDevices[rackDeviceId];
}

/** Smaže rack s jeho přístroji a propojeními. */
export function removeRackCascade(d: D, rackId: Id): void {
  for (const rd of Object.values(d.rackDevices))
    if (rd.rackId === rackId) removeRackDeviceCascade(d, rd.id);
  delete d.racks[rackId];
}

/** Smaže uzly tras bez hran: dané (konce smazané hrany), nebo všechny v projektu. */
export function removeLooseRouteNodes(
  d: D,
  ids: readonly Id[] = Object.keys(d.routeNodes) as Id[],
) {
  const used = new Set(Object.values(d.routeEdges).flatMap((e) => [e.a, e.b]));
  for (const id of ids) if (!used.has(id)) delete d.routeNodes[id];
}

/** Smaže trasu, její hrany i jejich osamocené konce a volbu trasy u kabelů. */
export function removeRouteCascade(d: D, routeId: Id): void {
  const ends: Id[] = [];
  for (const e of Object.values(d.routeEdges))
    if (e.routeId === routeId) {
      ends.push(e.a, e.b);
      delete d.routeEdges[e.id];
      for (const r of d.pipework?.runs ?? [])
        if (r.replaces.includes(e.id)) r.replaces = r.replaces.filter((x) => x !== e.id);
    }
  removeLooseRouteNodes(d, ends);
  for (const c of Object.values(d.cables)) {
    if (!c.viaRoutes.includes(routeId)) continue;
    const rest = c.viaRoutes.filter((r) => r !== routeId);
    c.viaRoutes = rest.filter((r, i) => r !== rest[i - 1]);
    // kabel bez dalšího rozhodnutí uživatele entitu nepotřebuje (vedení je zase automatické)
    if (
      !c.locked &&
      c.cableType === null &&
      !c.viaRoutes.length &&
      !c.free &&
      !c.entry &&
      !c.frozen
    )
      delete d.cables[c.id];
  }
  delete d.routes[routeId];
}

/**
 * Smaže hranu trasy; nezamčené kabely ji přestanou používat samy (cesta se počítá živě). Trasa bez
 * hran zmizí i s volbou u kabelů, konec bez další hrany také.
 */
export function removeRouteEdgeCascade(d: D, edgeId: Id): void {
  const edge = d.routeEdges[edgeId];
  if (!edge) return;
  const { routeId, a, b } = edge;
  delete d.routeEdges[edgeId];
  for (const r of d.pipework?.runs ?? [])
    if (r.replaces.includes(edgeId)) r.replaces = r.replaces.filter((x) => x !== edgeId);
  removeLooseRouteNodes(d, [a, b]);
  if (!Object.values(d.routeEdges).some((e) => e.routeId === routeId))
    removeRouteCascade(d, routeId);
}

/**
 * Smaže uzel trasy a jeho hrany. Zmrazená cesta zamčeného kabelu zůstává (nález „trasa zamčeného
 * kabelu už neexistuje“, M4 §2).
 */
export function removeRouteNodeCascade(d: D, nodeId: Id): void {
  for (const e of Object.values(d.routeEdges))
    if (e.a === nodeId || e.b === nodeId) removeRouteEdgeCascade(d, e.id);
  delete d.routeNodes[nodeId];
}

/** Další volné označení trasy s předponou (T → T3, když existují T1 a T2). */
export function nextRouteLabel(
  p: { routes: Record<Id, { label: string }> },
  prefix: string,
): string {
  let max = 0;
  const re = new RegExp(`^${prefix}([0-9]+)$`);
  for (const r of Object.values(p.routes)) {
    const m = re.exec(r.label.trim());
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}${max + 1}`;
}

/** Jsou oba prvky členy stejného rámečku? */
export function sameAssembly(p: Project | D, a: Id, b: Id): boolean {
  const pa = p.devices[a]?.placement;
  const pb = p.devices[b]?.placement;
  return pa?.kind === 'assembly' && pb?.kind === 'assembly' && pa.assemblyId === pb.assemblyId;
}

/**
 * Propojka v rámečku: připojení prvku na jiného člena téhož rámečku (zásuvky v jedné krabici
 * propojené uvnitř, bez vlastního kabelu).
 */
export function isAssemblyBridge(p: Project | D, c: Pick<Connection, 'deviceId' | 'to'>): boolean {
  return c.to.kind === 'device' && sameAssembly(p, c.deviceId, c.to.deviceId);
}

/** Člen rámečku, přes který se prvek připojuje (konec řetězu propojek); jinak prvek sám. */
export function bridgeLead(p: Project | D, deviceId: Id): Id {
  const seen = new Set<Id>();
  let cur = deviceId;
  for (;;) {
    seen.add(cur);
    const c = connectionOfDevice(p, cur);
    if (!c || c.to.kind !== 'device' || !sameAssembly(p, cur, c.to.deviceId)) return cur;
    if (seen.has(c.to.deviceId)) return cur;
    cur = c.to.deviceId;
  }
}

/** Odebere prvek z ručního pořadí řetězu linií (smazání prvku nebo odchod z linie). */
export function stripBusOrder(d: Draft<Project>, deviceId: Id, lineId?: Id): void {
  for (const l of Object.values(d.busLines)) {
    if (!l.order || (lineId !== undefined && l.id !== lineId)) continue;
    if (l.order.includes(deviceId)) l.order = l.order.filter((x) => x !== deviceId);
  }
}
