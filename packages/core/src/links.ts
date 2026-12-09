import type { Draft } from 'immer';
import type { Id } from './ids';
import type { Project } from './model';

/**
 * Úklid vazeb (připojení, ovládání, rozvaděče) při mazání entit, aby model zůstal konzistentní.
 * Volá se uvnitř příkazů, takže je součástí jednoho kroku undo.
 */

type D = Draft<Project>;

/** Připojení prvku (nejvýš jedno). */
export function connectionOfDevice(d: Project | D, deviceId: Id) {
  return Object.values(d.connections).find((c) => c.deviceId === deviceId);
}

/** Smaže přístroj rozvaděče a vše, co na něj odkazuje. */
export function removePanelDeviceCascade(d: D, panelDeviceId: Id): void {
  for (const c of Object.values(d.connections))
    if (c.to.kind === 'panelDevice' && c.to.panelDeviceId === panelDeviceId)
      delete d.connections[c.id];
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
  }
  delete d.panelDevices[panelDeviceId];
}

/** Smaže rozvaděč i s přístroji; podřízené rozvaděče ztratí napájení. */
export function removePanelCascade(d: D, panelId: Id): void {
  for (const pd of Object.values(d.panelDevices))
    if (pd.panelId === panelId) removePanelDeviceCascade(d, pd.id);
  for (const p of Object.values(d.panels)) if (p.fedFrom === panelId) p.fedFrom = null;
  for (const l of Object.values(d.busLines)) if (l.panelId === panelId) l.panelId = null;
  delete d.panels[panelId];
}

/**
 * Úklid po smazání prvku: jeho připojení zmizí, prvky připojené za ním se přepojí na jeho
 * nadřazený bod (řetěz obvodu se nepřeruší), ovládací vazby zmizí, rozvaděč se smaže.
 */
export function removeDeviceLinks(d: D, deviceId: Id): void {
  const own = connectionOfDevice(d, deviceId);
  const upstream = own ? own.to : null;
  if (own) delete d.connections[own.id];
  for (const c of Object.values(d.connections)) {
    if (c.to.kind !== 'device' || c.to.deviceId !== deviceId) continue;
    if (upstream && !(upstream.kind === 'device' && upstream.deviceId === c.deviceId))
      c.to = { ...upstream };
    else delete d.connections[c.id];
  }
  for (const l of Object.values(d.controlLinks))
    if (
      l.controllerId === deviceId ||
      (l.target.kind === 'device' && l.target.deviceId === deviceId)
    )
      delete d.controlLinks[l.id];
  for (const m of Object.values(d.busMembers))
    if (m.member.kind === 'device' && m.member.deviceId === deviceId) delete d.busMembers[m.id];
  for (const g of Object.values(d.groupAddresses))
    if (g.target.kind === 'device' && g.target.deviceId === deviceId) delete d.groupAddresses[g.id];
  for (const c of Object.values(d.cables)) if (c.deviceId === deviceId) delete d.cables[c.id];
  for (const p of Object.values(d.panels)) if (p.deviceId === deviceId) removePanelCascade(d, p.id);
}

/** Smaže hranu trasy; nezamčené kabely ji přestanou používat samy (cesta se počítá živě). */
export function removeRouteEdgeCascade(d: D, edgeId: Id): void {
  delete d.routeEdges[edgeId];
}

/**
 * Smaže uzel trasy, jeho hrany a průchozí body kabelů přes něj. Zmrazená cesta zamčeného kabelu
 * zůstává (nález „trasa zamčeného kabelu už neexistuje“, M4 §2).
 */
export function removeRouteNodeCascade(d: D, nodeId: Id): void {
  for (const e of Object.values(d.routeEdges))
    if (e.a === nodeId || e.b === nodeId) removeRouteEdgeCascade(d, e.id);
  for (const c of Object.values(d.cables))
    if (c.waypoints.includes(nodeId)) c.waypoints = c.waypoints.filter((w) => w !== nodeId);
  delete d.routeNodes[nodeId];
}
