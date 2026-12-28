import type { CatalogItem } from '@ed/catalog';
import {
  type Id,
  type Project,
  type RackDevice,
  type RackLink,
  type RackLinkMedium,
  CommandError,
  RACK_LINK_MEDIA,
  defineCommand,
  isId,
} from '@ed/core';
import { z } from 'zod';
import {
  guard,
  isActive,
  originFor,
  portConnector,
  rackLinkAt,
  switchPortAt,
} from './rack-commands';

/**
 * Propojení aktivních prvků sítě mezi sebou: router–switch a switch–switch, i mezi racky.
 * Koncové prvky (zásuvky, AP, kamery) dál propojuje `PortLink`.
 */

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');
const end = z.strictObject({ rackDeviceId: id, port: z.int().nonnegative() });

export type RackLinkInput = {
  /** ID stávajícího spoje = přepojení; jinak vznikne nový. */
  id?: Id | undefined;
  a: RackLink['a'];
  b: RackLink['b'];
  medium: RackLinkMedium;
  lengthM?: number | null | undefined;
  locked?: boolean | undefined;
};

export const setRackLink = defineCommand<RackLinkInput>(
  'rackLink.set',
  (d, p, ctx) => {
    const existing = p.id ? d.rackLinks[p.id] : undefined;
    if (existing) {
      guard(ctx, existing, 'Propojení přístrojů');
      if (existing.locked && p.locked !== false)
        throw new CommandError('Propojení přístrojů je zamčené.');
    }
    if (!RACK_LINK_MEDIA.includes(p.medium)) throw new CommandError('Neznámý druh propojení.');
    if (p.lengthM != null && !(Number.isFinite(p.lengthM) && p.lengthM > 0))
      throw new CommandError('Délka propojení musí být kladná.');
    if (p.a.rackDeviceId === p.b.rackDeviceId)
      throw new CommandError('Propojení musí vést mezi dvěma přístroji.');
    const same = (x: RackLink['a'], y: RackLink['a']) =>
      x.rackDeviceId === y.rackDeviceId && x.port === y.port;
    const kept = !!existing && same(existing.a, p.a) && same(existing.b, p.b);
    for (const e of existing ? [existing.a, existing.b, p.a, p.b] : [p.a, p.b]) {
      const rd = d.rackDevices[e.rackDeviceId];
      if (!rd) throw new CommandError(`Přístroj racku ${e.rackDeviceId} neexistuje.`);
      if (!kept && rd.locked) throw new CommandError(`Přístroj ${rd.label} je zamčený.`);
    }
    for (const e of [p.a, p.b]) {
      const rd = d.rackDevices[e.rackDeviceId]!;
      if (!isActive(rd)) throw new CommandError(`${rd.label} nemá síťové porty.`);
      if (!Number.isInteger(e.port) || e.port < 0 || e.port >= rd.ports)
        throw new CommandError(`Port ${e.port + 1} přístroj ${rd.label} nemá.`);
      const other = rackLinkAt(d, rd.id, e.port);
      if (
        (other && other !== existing) ||
        Object.values(d.portLinks).some(
          (l) => l.switchDeviceId === rd.id && l.switchPort === e.port,
        )
      )
        throw new CommandError(`Port ${e.port + 1} na ${rd.label} je obsazený.`);
      if (p.medium !== 'copper' && !switchPortAt(rd, e.port).sfp)
        throw new CommandError(
          `Port ${e.port + 1} na ${rd.label} je RJ45. Optika a DAC potřebují SFP.`,
        );
    }
    const linkId = p.id ?? ctx.ids.next();
    d.rackLinks[linkId] = {
      id: linkId,
      origin: originFor(ctx),
      locked: p.locked ?? existing?.locked ?? false,
      a: { ...p.a },
      b: { ...p.b },
      medium: p.medium,
      lengthM: p.lengthM === undefined ? (existing?.lengthM ?? null) : p.lengthM,
    };
  },
  z.strictObject({
    id: id.optional(),
    a: end,
    b: end,
    medium: z.enum(RACK_LINK_MEDIA),
    lengthM: z.number().positive().nullable().optional(),
    locked: z.boolean().optional(),
  }),
);

export const removeRackLink = defineCommand<{ id: Id }>(
  'rackLink.remove',
  (d, p, ctx) => {
    const l = d.rackLinks[p.id];
    if (!l) throw new CommandError(`Propojení ${p.id} neexistuje.`);
    guard(ctx, l, 'Propojení přístrojů');
    if (l.locked) throw new CommandError('Propojení přístrojů je zamčené.');
    for (const e of [l.a, l.b])
      if (d.rackDevices[e.rackDeviceId]?.locked)
        throw new CommandError(`Přístroj ${d.rackDevices[e.rackDeviceId]!.label} je zamčený.`);
    delete d.rackLinks[p.id];
  },
  z.strictObject({ id }),
);

/**
 * Výkon portu PoE a výkon, který z něj má připojený prvek jistý, W (IEEE 802.3af, 802.3at,
 * 802.3bt typ 3 a 4; rozdíl je dovolená ztráta v kabelu). Zdroj: Microchip Developer Help,
 * PoE Standards; DigiKey, IEEE 802.3bt Solutions.
 */
export const POE_CLASSES = [
  { name: 'PoE', portW: 15.4, deviceW: 12.95 },
  { name: 'PoE+', portW: 30, deviceW: 25.5 },
  { name: 'PoE++', portW: 60, deviceW: 51 },
  { name: 'PoE++', portW: 90, deviceW: 71.3 },
] as const;

/** Výkon jistý na konci kabelu: nejvyšší třída, kterou port splní; pod nejnižší údaj portu. */
export const poeAtDevice = (portW: number): number =>
  [...POE_CLASSES].reverse().find((c) => c.portW <= portW)?.deviceW ?? portW;

type Port = ReturnType<typeof switchPortAt>;
export type PortIssue =
  | { code: 'slowSwitchPort'; deviceMbps: number; portMbps: number }
  | { code: 'portPoeTooLow'; needW: number; availableW: number };

/** Nálezy portu switche proti prvku. Neznámý údaj není nález. */
export function portIssues(item: CatalogItem | null, port: Port): PortIssue[] {
  const lv = item?.lowVoltage;
  const out: PortIssue[] = [];
  if (lv?.speedMbps && port.speedMbps && lv.speedMbps > port.speedMbps)
    out.push({ code: 'slowSwitchPort', deviceMbps: lv.speedMbps, portMbps: port.speedMbps });
  if (lv?.poeW && port.poe && port.poeW && lv.poeW > poeAtDevice(port.poeW))
    out.push({ code: 'portPoeTooLow', needW: lv.poeW, availableW: poeAtDevice(port.poeW) });
  return out;
}

export type RackLinkIssue =
  'linkSpeedMismatch' | 'dacBetweenRacks' | 'mediumConnectorConflict' | 'networkLoop';

const byLabel = (a: RackDevice, b: RackDevice) =>
  a.label.localeCompare(b.label, 'cs', { numeric: true }) || a.id.localeCompare(b.id);

/** Propojení aktivních prvků: rychlost, moduly a nálezy. Porty se číslují od 1. */
export function rackLinkReport(p: Project) {
  const parent = new Map<Id, Id>();
  const root = (x: Id): Id => {
    const up = parent.get(x);
    return up === undefined || up === x ? x : root(up);
  };
  return Object.values(p.rackLinks)
    .sort((x, y) => x.id.localeCompare(y.id))
    .flatMap((l) => {
      const ends = [l.a, l.b].map((e) => {
        const rd = p.rackDevices[e.rackDeviceId];
        if (!rd) return null;
        const info = switchPortAt(rd, e.port);
        return {
          rackDeviceId: rd.id,
          label: rd.label,
          kind: rd.kind,
          rackId: rd.rackId,
          rack: p.racks[rd.rackId]?.label ?? null,
          port: e.port + 1,
          connector: portConnector(info),
          sfp: info.sfp,
          speedMbps: info.speedMbps,
        };
      });
      const [a, b] = ends;
      if (!a || !b) return [];
      const issues: RackLinkIssue[] = [];
      if (a.speedMbps && b.speedMbps && a.speedMbps !== b.speedMbps)
        issues.push('linkSpeedMismatch');
      if (l.medium === 'dac' && a.rackId !== b.rackId) issues.push('dacBetweenRacks');
      if (l.medium !== 'copper' && !(a.sfp && b.sfp)) issues.push('mediumConnectorConflict');
      if (root(a.rackDeviceId) === root(b.rackDeviceId)) issues.push('networkLoop');
      else parent.set(root(a.rackDeviceId), root(b.rackDeviceId));
      return [
        {
          id: l.id,
          a,
          b,
          medium: l.medium,
          lengthM: l.lengthM,
          locked: l.locked,
          /** Nejvyšší společná rychlost; null = některý port ji nemá. */
          speedMbps: a.speedMbps && b.speedMbps ? Math.min(a.speedMbps, b.speedMbps) : null,
          /** Konce, které potřebují samostatný modul. DAC má konektory na kabelu. */
          modules: l.medium === 'dac' ? [] : [a, b].filter((e) => e.sfp),
          issues,
        },
      ];
    });
}

/**
 * Schéma sítě: aktivní prvky po úrovních od routeru (bez routeru od prvního switche) a prvky
 * připojené na jejich porty. `connected` = prvek má cestu ke kořeni.
 */
export function networkDiagram(p: Project, itemOf: (code: string) => CatalogItem | null) {
  const links = rackLinkReport(p);
  const active = Object.values(p.rackDevices)
    .filter((x) => isActive(x) && x.ports > 0)
    .sort(byLabel);
  const level = new Map<Id, number>();
  const visit = (start: Id) => {
    const queue = [start];
    level.set(start, 0);
    for (let x = queue.shift(); x !== undefined; x = queue.shift())
      for (const l of links) {
        const next =
          l.a.rackDeviceId === x ? l.b.rackDeviceId : l.b.rackDeviceId === x ? l.a.rackDeviceId : x;
        if (level.has(next)) continue;
        level.set(next, level.get(x)! + 1);
        queue.push(next);
      }
  };
  const first = active.find((x) => x.kind === 'router') ?? active[0];
  if (first) visit(first.id);
  const connected = new Set(level.keys());
  for (const x of active) if (!level.has(x.id)) visit(x.id);
  const nodes = active.map((rd) => ({
    id: rd.id,
    label: rd.label,
    kind: rd.kind,
    rack: p.racks[rd.rackId]?.label ?? null,
    level: level.get(rd.id)!,
    connected: connected.has(rd.id),
    ends: Object.values(p.portLinks)
      .filter((l) => l.switchDeviceId === rd.id && l.switchPort !== null && p.devices[l.deviceId])
      .sort((x, y) => x.switchPort! - y.switchPort!)
      .map((l) => ({
        deviceId: l.deviceId,
        port: l.switchPort! + 1,
        issues: portIssues(
          itemOf(p.devices[l.deviceId]!.catalogCode),
          switchPortAt(rd, l.switchPort!),
        ),
      })),
  }));
  return { nodes, links };
}
