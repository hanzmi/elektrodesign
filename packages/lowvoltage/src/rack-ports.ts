import type { CatalogItem } from '@ed/catalog';
import type { Id, PortLink, Project, RackDevice } from '@ed/core';
import { type ItemOf, lvPorts, needsPoe } from './cabling';
import {
  occupiedU,
  portConnector,
  type PortSetting,
  rackLinkAt,
  switchPortAt,
} from './rack-commands';
import { portIssues, type PortIssue } from './rack-links';
import { rackModels } from './unifi';

/** Obsazení racku: volné pozice U po souvislých úsecích shora. */
export function rackSpace(p: Project, rackId: Id) {
  const heightU = p.racks[rackId]?.heightU ?? 0;
  const taken = occupiedU(p, rackId);
  const free: { from: number; to: number }[] = [];
  for (let u = 1; u <= heightU; u++) {
    if (taken.has(u)) continue;
    const last = free.at(-1);
    if (last?.to === u - 1) last.to = u;
    else free.push({ from: u, to: u });
  }
  const sizes = free.map((x) => x.to - x.from + 1);
  const freeU = sizes.reduce((a, b) => a + b, 0);
  return { heightU, usedU: heightU - freeU, freeU, longestFreeU: Math.max(0, ...sizes), free };
}

/** Co port umí podle katalogu; `poe` null = výrobce neuvádí, na kterém portu PoE je. */
export interface PortCapability {
  sfp: boolean;
  connector: string;
  speedMbps: number | null;
  poe: boolean | null;
  poeW: number | null;
}

/** Schopnost portu (od 0) podle modelu; null = přístroj nemá model s údaji o portech. */
export function portCapability(p: Project, rd: RackDevice, index: number): PortCapability | null {
  const model = rackModels(p).find((m) => m.code === rd.modelCode);
  const port = model?.portSettings.find((x) => x.port === index + 1);
  if (!model || !port) return null;
  const unknownPoe =
    !port.sfp && model.poeBudgetW !== null && !model.portSettings.some((x) => x.poe);
  return {
    sfp: port.sfp,
    connector: portConnector(port),
    speedMbps: port.speedMbps,
    poe: unknownPoe ? null : port.poe,
    poeW: port.poeW ?? null,
  };
}

/** V čem nastavení portu překračuje model. Neznámý údaj rozdíl není. */
export type PortDifference = 'connector' | 'speed' | 'poe' | 'poeW';
export function portDifferences(can: PortCapability | null, set: PortSetting): PortDifference[] {
  if (!can) return [];
  const out: PortDifference[] = [];
  if (can.sfp !== set.sfp) out.push('connector');
  if (can.speedMbps && set.speedMbps && set.speedMbps > can.speedMbps) out.push('speed');
  if (set.poe && can.poe === false) out.push('poe');
  if (set.poe && can.poeW && set.poeW && set.poeW > can.poeW) out.push('poeW');
  return out;
}

/** Proč na port switche nejde připojit prvek přes patch panel; null = jde. */
export type PortBlock =
  | { code: 'sfp' }
  | { code: 'noPoe' }
  | { code: 'device'; deviceId: Id }
  | { code: 'rackDevice'; rackDeviceId: Id; port: number };

export function switchPortBlock(
  p: Project,
  sw: RackDevice,
  index: number,
  item: CatalogItem | null,
  except?: Id,
): PortBlock | null {
  const link = Object.values(p.portLinks).find(
    (l) => l.switchDeviceId === sw.id && l.switchPort === index && l.id !== except,
  );
  if (link) return { code: 'device', deviceId: link.deviceId };
  const up = rackLinkAt(p, sw.id, index);
  if (up) {
    const peer = up.a.rackDeviceId === sw.id && up.a.port === index ? up.b : up.a;
    return { code: 'rackDevice', ...peer };
  }
  const port = switchPortAt(sw, index);
  if (port.sfp) return { code: 'sfp' };
  return needsPoe(item) && !port.poe ? { code: 'noPoe' } : null;
}

export type EndpointIssue =
  | { code: 'missingRackLink' | 'missingSwitchLink' | 'sfpCopperConflict' | 'missingPoE' }
  | PortIssue;

/** Nálezy cesty jednoho portu prvku k switchi. */
export function endpointIssues(
  p: Project,
  item: CatalogItem | null,
  kind: PortLink['kind'],
  link: PortLink | undefined,
): EndpointIssue[] {
  if (!link || !p.rackDevices[link.rackDeviceId]) return [{ code: 'missingRackLink' }];
  if (kind === 'coax') return [];
  const sw = link.switchDeviceId ? p.rackDevices[link.switchDeviceId] : undefined;
  if (!sw) return [{ code: 'missingSwitchLink' }];
  if (link.switchPort === null) return [];
  const port = switchPortAt(sw, link.switchPort);
  const out: EndpointIssue[] = [];
  if (port.sfp) out.push({ code: 'sfpCopperConflict' });
  else if (needsPoe(item) && !port.poe) out.push({ code: 'missingPoE' });
  return [...out, ...portIssues(item, port)];
}

/** Každý slaboproudý port ve stavbě a jeho cesta: prvek → patch panel → switch. Porty od 0. */
export function networkEndpoints(p: Project, itemOf: ItemOf) {
  const links = new Map(
    Object.values(p.portLinks).map((l) => [`${l.deviceId}:${l.kind}:${l.port}`, l]),
  );
  return Object.values(p.devices).flatMap((d) => {
    const item = itemOf(d.catalogCode);
    const count = lvPorts(item);
    return (['data', 'coax'] as const).flatMap((kind) =>
      Array.from({ length: count[kind] }, (_, port) => {
        const link = links.get(`${d.id}:${kind}:${port}`);
        return {
          deviceId: d.id,
          kind,
          port,
          of: count[kind],
          link: link ?? null,
          rackId: link ? (p.rackDevices[link.rackDeviceId]?.rackId ?? null) : null,
          issues: endpointIssues(p, item, kind, link),
        };
      }),
    );
  });
}
export type NetworkEndpoint = ReturnType<typeof networkEndpoints>[number];
