import {
  type CommandContext,
  CommandError,
  type Id,
  type NetAddress,
  type Project,
  type Vlan,
  defineCommand,
  isId,
} from '@ed/core';
import { z } from 'zod';
import { guard, originFor } from './rack-commands';

/** Evidence VLAN, podsítí IPv4 a adres. Konflikty se hlásí, zápis kvůli nim neselže. */

/** IPv4 jako číslo, null = neplatný zápis. */
export function parseIp(text: string): number | null {
  const parts = text.split('.');
  if (parts.length !== 4 || !parts.every((x) => /^(0|[1-9]\d{0,2})$/.test(x) && Number(x) < 256))
    return null;
  return parts.reduce((n, x) => n * 256 + Number(x), 0);
}
const ipText = (n: number) => [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) % 256).join('.');

/** Podsíť z CIDR: první (síťová) a poslední (všesměrová) adresa. */
export function parseSubnet(text: string): { first: number; last: number; prefix: number } | null {
  const [address, prefixText, ...rest] = text.split('/');
  if (rest.length || !/^\d{1,2}$/.test(prefixText ?? '')) return null;
  const ip = parseIp(address!);
  const prefix = Number(prefixText);
  // /31 a /32 nemají síťovou a všesměrovou adresu, v domácí síti nedávají smysl
  if (ip === null || prefix < 1 || prefix > 30) return null;
  const size = 2 ** (32 - prefix);
  const first = Math.floor(ip / size) * size;
  return { first, last: first + size - 1, prefix };
}

const ipField = (value: string | null | undefined, what: string) => {
  if (value != null && parseIp(value) === null)
    throw new CommandError(`${what} „${value}“ není platná adresa IPv4.`);
};

function locked(ctx: CommandContext, entity: Vlan | NetAddress, what: string, unlock = false) {
  guard(ctx, entity, what);
  if (entity.locked && !unlock) throw new CommandError(`${what}: položka je zamčená.`);
}

export type VlanInput = {
  /** ID stávající VLAN = úprava; jinak vznikne nová. */
  id?: Id | undefined;
  vid?: number | undefined;
  name?: string | undefined;
  subnet?: string | null | undefined;
  gateway?: string | null | undefined;
  dhcp?: { from: string; to: string } | null | undefined;
  locked?: boolean | undefined;
};

const id = z.string().refine((v): v is Id => isId(v), 'Neplatné ID');

export const setVlan = defineCommand<VlanInput>(
  'vlan.set',
  (d, p, ctx) => {
    const old = p.id ? d.vlans[p.id] : undefined;
    if (old) locked(ctx, old, 'VLAN', p.locked === false);
    const vid = p.vid ?? old?.vid;
    if (vid === undefined || !Number.isInteger(vid) || vid < 1 || vid > 4094)
      throw new CommandError('Číslo VLAN musí být od 1 do 4094.');
    const name = (p.name ?? old?.name ?? '').trim();
    if (!name) throw new CommandError('VLAN potřebuje název.');
    if (p.subnet != null) {
      const net = parseSubnet(p.subnet);
      if (!net) throw new CommandError(`Podsíť „${p.subnet}“ zapiš jako 192.168.10.0/24.`);
      const canonical = `${ipText(net.first)}/${net.prefix}`;
      if (canonical !== p.subnet)
        throw new CommandError(`Podsíť „${p.subnet}“ začíná adresou ${canonical}.`);
    }
    ipField(p.gateway, 'Brána');
    ipField(p.dhcp?.from, 'Začátek DHCP');
    ipField(p.dhcp?.to, 'Konec DHCP');
    if (p.dhcp && parseIp(p.dhcp.from)! > parseIp(p.dhcp.to)!)
      throw new CommandError('Začátek DHCP je za koncem.');
    const vlanId = p.id ?? ctx.ids.next();
    d.vlans[vlanId] = {
      id: vlanId,
      origin: originFor(ctx),
      locked: p.locked ?? old?.locked ?? false,
      vid,
      name,
      subnet: p.subnet === undefined ? (old?.subnet ?? null) : p.subnet,
      gateway: p.gateway === undefined ? (old?.gateway ?? null) : p.gateway,
      dhcp: p.dhcp === undefined ? (old?.dhcp ?? null) : p.dhcp && { ...p.dhcp },
    };
  },
  z.strictObject({
    id: id.optional(),
    vid: z.int().min(1).max(4094).optional(),
    name: z.string().min(1).optional(),
    subnet: z.string().nullable().optional(),
    gateway: z.string().nullable().optional(),
    dhcp: z.strictObject({ from: z.string(), to: z.string() }).nullable().optional(),
    locked: z.boolean().optional(),
  }),
);

export const removeVlan = defineCommand<{ id: Id }>(
  'vlan.remove',
  (d, p, ctx) => {
    const v = d.vlans[p.id];
    if (!v) throw new CommandError(`VLAN ${p.id} neexistuje.`);
    locked(ctx, v, 'VLAN');
    if (Object.values(d.netAddresses).some((a) => a.vlanId === p.id))
      throw new CommandError(`VLAN ${v.vid} má přiřazené adresy. Nejdřív je odeber.`);
    delete d.vlans[p.id];
  },
  z.strictObject({ id }),
);

export type NetAddressInput = {
  id?: Id | undefined;
  vlanId?: Id | undefined;
  /** Prvek ve výkresu, nebo přístroj v racku. Právě jeden, po založení se nemění. */
  deviceId?: Id | null | undefined;
  rackDeviceId?: Id | null | undefined;
  /** null = adresu přidělí DHCP. */
  ip?: string | null | undefined;
  locked?: boolean | undefined;
};

export const setNetAddress = defineCommand<NetAddressInput>(
  'netAddress.set',
  (d, p, ctx) => {
    const old = p.id ? d.netAddresses[p.id] : undefined;
    if (old) locked(ctx, old, 'Adresa', p.locked === false);
    const vlanId = p.vlanId ?? old?.vlanId;
    if (!vlanId || !d.vlans[vlanId]) throw new CommandError('Adresa potřebuje existující VLAN.');
    const deviceId = p.deviceId ?? old?.deviceId ?? null;
    const rackDeviceId = p.rackDeviceId ?? old?.rackDeviceId ?? null;
    if (!!deviceId === !!rackDeviceId)
      throw new CommandError('Adresa patří právě jednomu prvku nebo přístroji racku.');
    const owner = deviceId ? d.devices[deviceId] : d.rackDevices[rackDeviceId!];
    if (!owner) throw new CommandError(`Prvek ${deviceId ?? rackDeviceId} neexistuje.`);
    if (owner.locked) throw new CommandError('Prvek s touto adresou je zamčený.');
    const addressId = p.id ?? ctx.ids.next();
    if (
      Object.values(d.netAddresses).some(
        (a) =>
          a.id !== addressId &&
          a.vlanId === vlanId &&
          a.deviceId === deviceId &&
          a.rackDeviceId === rackDeviceId,
      )
    )
      throw new CommandError('Prvek už v této VLAN adresu má.');
    ipField(p.ip, 'Adresa');
    d.netAddresses[addressId] = {
      id: addressId,
      origin: originFor(ctx),
      locked: p.locked ?? old?.locked ?? false,
      vlanId,
      deviceId,
      rackDeviceId,
      ip: p.ip === undefined ? (old?.ip ?? null) : p.ip,
    };
  },
  z.strictObject({
    id: id.optional(),
    vlanId: id.optional(),
    deviceId: id.nullable().optional(),
    rackDeviceId: id.nullable().optional(),
    ip: z.string().nullable().optional(),
    locked: z.boolean().optional(),
  }),
);

export const removeNetAddress = defineCommand<{ id: Id }>(
  'netAddress.remove',
  (d, p, ctx) => {
    const a = d.netAddresses[p.id];
    if (!a) throw new CommandError(`Adresa ${p.id} neexistuje.`);
    locked(ctx, a, 'Adresa');
    const owner = a.deviceId ? d.devices[a.deviceId] : d.rackDevices[a.rackDeviceId!];
    if (owner?.locked) throw new CommandError('Prvek s touto adresou je zamčený.');
    delete d.netAddresses[p.id];
  },
  z.strictObject({ id }),
);

export type VlanIssue =
  | 'duplicateVid'
  | 'subnetMissing'
  | 'subnetOverlap'
  | 'gatewayOutside'
  | 'dhcpOutside'
  | 'gatewayInDhcp';
export type AddressIssue = 'subnetMissing' | 'outside' | 'duplicate' | 'gateway' | 'inDhcp';

/** VLAN podle čísla a adresy s nalezenými konflikty. */
export function ipPlan(p: Project) {
  const vlans = Object.values(p.vlans)
    .sort((a, b) => a.vid - b.vid || a.name.localeCompare(b.name, 'cs'))
    .map((v) => ({ v, net: v.subnet ? parseSubnet(v.subnet) : null }));
  const byId = new Map(vlans.map((x) => [x.v.id, x]));
  /** Použitelná adresa hostitele: uvnitř podsítě, ne síťová ani všesměrová. */
  const host = (net: { first: number; last: number }, ip: string) => {
    const n = parseIp(ip)!;
    return n > net.first && n < net.last;
  };
  const inPool = (v: Vlan, ip: string) =>
    !!v.dhcp && parseIp(ip)! >= parseIp(v.dhcp.from)! && parseIp(ip)! <= parseIp(v.dhcp.to)!;

  const byIp = new Map<string, number>();
  for (const a of Object.values(p.netAddresses))
    if (a.ip) byIp.set(a.ip, (byIp.get(a.ip) ?? 0) + 1);

  return {
    vlans: vlans.map(({ v, net }) => {
      const issues: VlanIssue[] = [];
      const others = vlans.filter((o) => o.v !== v);
      if (others.some((o) => o.v.vid === v.vid)) issues.push('duplicateVid');
      if (!net) {
        if (v.gateway || v.dhcp) issues.push('subnetMissing');
      } else {
        if (others.some((o) => o.net && o.net.first <= net.last && net.first <= o.net.last))
          issues.push('subnetOverlap');
        if (v.gateway && !host(net, v.gateway)) issues.push('gatewayOutside');
        if (v.dhcp && !(host(net, v.dhcp.from) && host(net, v.dhcp.to))) issues.push('dhcpOutside');
      }
      if (v.gateway && inPool(v, v.gateway)) issues.push('gatewayInDhcp');
      return {
        id: v.id,
        vid: v.vid,
        name: v.name,
        subnet: v.subnet,
        gateway: v.gateway,
        dhcp: v.dhcp,
        locked: v.locked,
        /** Počet použitelných adres; null = bez podsítě. */
        hosts: net ? net.last - net.first - 1 : null,
        addresses: Object.values(p.netAddresses).filter((a) => a.vlanId === v.id).length,
        issues,
      };
    }),
    addresses: Object.values(p.netAddresses)
      .map((a) => {
        const { v, net } = byId.get(a.vlanId)!;
        const issues: AddressIssue[] = [];
        if (a.ip) {
          if (!net) issues.push('subnetMissing');
          else if (!host(net, a.ip)) issues.push('outside');
          if (byIp.get(a.ip)! > 1) issues.push('duplicate');
          // adresu brány smí mít jen router
          const router = !!a.rackDeviceId && p.rackDevices[a.rackDeviceId]?.kind === 'router';
          if (a.ip === v.gateway && !router) issues.push('gateway');
          if (inPool(v, a.ip)) issues.push('inDhcp');
        }
        return {
          id: a.id,
          vlanId: a.vlanId,
          vid: v.vid,
          deviceId: a.deviceId,
          rackDeviceId: a.rackDeviceId,
          ip: a.ip,
          locked: a.locked,
          issues,
        };
      })
      .sort((a, b) => a.vid - b.vid || (parseIp(a.ip ?? '') ?? 2 ** 32) - (parseIp(b.ip ?? '') ?? 2 ** 32)), // prettier-ignore
  };
}
