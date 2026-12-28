import {
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice, removeDevice } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import {
  type NetAddressInput,
  type VlanInput,
  ipPlan,
  parseIp,
  parseSubnet,
  removeNetAddress,
  removeVlan,
  setNetAddress,
  setVlan,
} from './ip-plan';
import { addRackDevice, createRack, removeRackDevice } from './rack-commands';

function setup() {
  const ids = createSeededIdGenerator(101);
  let p: Project = createProject({ name: 'IP' }, ids);
  const run = (c: Parameters<typeof execute>[1], actor: CommandContext['actor'] = 'user') =>
    (p = execute(p, c, { ids, actor }).state);
  run(addFloor({ name: '1.NP' }));
  const place = (catalogCode: string, x: number) => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId: p.floorOrder[0]!,
        catalogCode,
        placement: { kind: 'free', x, y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: 300,
      }),
    );
    return id;
  };
  const rackId = ids.next();
  run(createRack({ id: rackId, deviceId: place('GEN-DR', 0), label: 'DR1', heightU: 12 }));
  const router = ids.next();
  run(addRackDevice({ id: router, rackId, kind: 'router', ports: 4 }));
  const vlan = (f: VlanInput) => {
    const id = f.id ?? ids.next();
    run(setVlan({ ...f, id }));
    return id;
  };
  const address = (f: NetAddressInput) => {
    const id = f.id ?? ids.next();
    run(setNetAddress({ ...f, id }));
    return id;
  };
  const vlanIssues = (id: Id) => ipPlan(p).vlans.find((v) => v.id === id)!.issues;
  const issues = (id: Id) => ipPlan(p).addresses.find((a) => a.id === id)!.issues;
  return {
    get p() {
      return p;
    },
    run,
    router,
    vlan,
    address,
    vlanIssues,
    issues,
    cam: place('GEN-KAM', 1000),
    ap: place('GEN-AP', 2000),
  };
}
const LAN: VlanInput = {
  vid: 10,
  name: 'Domácí',
  subnet: '192.168.10.0/24',
  gateway: '192.168.10.1',
  dhcp: { from: '192.168.10.100', to: '192.168.10.199' },
};

describe('zápis IPv4', () => {
  it('adresa a podsíť', () => {
    expect(parseIp('255.255.255.255')).toBe(2 ** 32 - 1);
    for (const bad of ['', '1.2.3', '1.2.3.256', '1.2.3.04', ' 1.2.3.4', '1.2.3.4.5', '-1.2.3.4'])
      expect(parseIp(bad), bad).toBeNull();
    expect(parseSubnet('192.168.10.77/30')).toEqual({
      first: parseIp('192.168.10.76'),
      last: parseIp('192.168.10.79'),
      prefix: 30,
    });
    for (const bad of ['192.168.1.0', '192.168.1.0/31', '192.168.1.0/0', '1.1.1.0/24/1', 'x/24'])
      expect(parseSubnet(bad), bad).toBeNull();
  });
});

describe('VLAN a adresy', () => {
  it('správný plán nemá konflikt a router smí mít adresu brány', () => {
    const s = setup();
    const v = s.vlan(LAN);
    const gw = s.address({ vlanId: v, rackDeviceId: s.router, ip: '192.168.10.1' });
    const cam = s.address({ vlanId: v, deviceId: s.cam, ip: '192.168.10.20' });
    const ap = s.address({ vlanId: v, deviceId: s.ap });
    expect(s.vlanIssues(v)).toEqual([]);
    expect([gw, cam, ap].flatMap(s.issues)).toEqual([]);
    expect(ipPlan(s.p).vlans[0]).toMatchObject({ hosts: 254, addresses: 3 });
    // DHCP bez pevné adresy je poslední
    expect(ipPlan(s.p).addresses.map((a) => a.ip)).toEqual(['192.168.10.1', '192.168.10.20', null]);
  });

  it('konflikty VLAN', () => {
    const s = setup();
    const a = s.vlan(LAN);
    const b = s.vlan({ vid: 10, name: 'Kamery', subnet: '192.168.0.0/16' });
    expect(s.vlanIssues(a)).toEqual(['duplicateVid', 'subnetOverlap']);
    expect(s.vlanIssues(b)).toEqual(['duplicateVid', 'subnetOverlap']);
    s.vlan({ id: b, vid: 20, subnet: '192.168.11.0/24' });
    expect(s.vlanIssues(a)).toEqual([]);
    s.vlan({ id: a, gateway: '192.168.10.255' });
    expect(s.vlanIssues(a)).toEqual(['gatewayOutside']);
    s.vlan({ id: a, gateway: '192.168.10.150' });
    expect(s.vlanIssues(a)).toEqual(['gatewayInDhcp']);
    s.vlan({ id: a, gateway: null, dhcp: { from: '192.168.10.200', to: '192.168.11.10' } });
    expect(s.vlanIssues(a)).toEqual(['dhcpOutside']);
    s.vlan({ id: a, subnet: null });
    expect(s.vlanIssues(a)).toEqual(['subnetMissing']);
  });

  it('konflikty adres', () => {
    const s = setup();
    const v = s.vlan(LAN);
    const w = s.vlan({ vid: 20, name: 'Kamery' });
    const cam = s.address({ vlanId: v, deviceId: s.cam, ip: '192.168.10.1' });
    expect(s.issues(cam)).toEqual(['gateway']);
    const ap = s.address({ vlanId: v, deviceId: s.ap, ip: '192.168.10.1' });
    expect(s.issues(ap)).toEqual(['duplicate', 'gateway']);
    s.address({ id: ap, ip: '192.168.10.150' });
    expect(s.issues(ap)).toEqual(['inDhcp']);
    for (const ip of ['192.168.10.0', '192.168.10.255', '192.168.11.5']) {
      s.address({ id: ap, ip });
      expect(s.issues(ap), ip).toEqual(['outside']);
    }
    // stejná adresa v jiné VLAN bez podsítě
    const other = s.address({ vlanId: w, deviceId: s.cam, ip: '192.168.10.1' });
    expect(s.issues(other)).toEqual(['subnetMissing', 'duplicate']);
  });

  it('odmítne neplatný zápis', () => {
    const s = setup();
    const v = s.vlan(LAN);
    const bad: [VlanInput, string][] = [
      [{ vid: 0, name: 'A' }, '1 do 4094'],
      [{ vid: 4095, name: 'A' }, '1 do 4094'],
      [{ vid: 5, name: ' ' }, 'název'],
      [{ vid: 5, name: 'A', subnet: '10.0.0.5/24' }, '10.0.0.0/24'],
      [{ vid: 5, name: 'A', subnet: '10.0.0.0' }, 'zapiš jako'],
      [{ vid: 5, name: 'A', gateway: '10.0.0' }, 'Brána'],
      [{ vid: 5, name: 'A', dhcp: { from: '10.0.0.9', to: '10.0.0.2' } }, 'za koncem'],
    ];
    for (const [input, message] of bad) expect(() => s.run(setVlan(input))).toThrow(message);
    const worse: [NetAddressInput, string][] = [
      [{ vlanId: s.cam, deviceId: s.cam }, 'existující VLAN'],
      [{ vlanId: v }, 'právě jednomu'],
      [{ vlanId: v, deviceId: s.cam, rackDeviceId: s.router }, 'právě jednomu'],
      [{ vlanId: v, deviceId: s.router }, 'neexistuje'],
      [{ vlanId: v, deviceId: s.cam, ip: 'x' }, 'není platná'],
    ];
    for (const [input, message] of worse)
      expect(() => s.run(setNetAddress(input))).toThrow(message);
    s.address({ vlanId: v, deviceId: s.cam });
    expect(() => s.address({ vlanId: v, deviceId: s.cam })).toThrow('už v této VLAN');
    expect(() => s.run(removeVlan({ id: v }))).toThrow('přiřazené adresy');
  });

  it('zámek a automatika', () => {
    const s = setup();
    const v = s.vlan(LAN);
    const a = s.address({ vlanId: v, deviceId: s.cam });
    expect(() => s.run(setVlan({ id: v, name: 'X' }), 'automation')).toThrow('automatika');
    expect(() => s.run(removeNetAddress({ id: a }), 'automation')).toThrow('automatika');
    s.vlan({ id: v, locked: true });
    expect(() => s.vlan({ id: v, name: 'X' })).toThrow('zamčená');
    s.address({ id: a, locked: true });
    expect(() => s.run(removeNetAddress({ id: a }))).toThrow('zamčená');
    s.address({ id: a, locked: false });
    s.run(removeNetAddress({ id: a }));
    s.vlan({ id: v, locked: false });
    s.run(removeVlan({ id: v }));
    expect([s.p.vlans, s.p.netAddresses]).toEqual([{}, {}]);
  });

  it('se smazaným prvkem zmizí i jeho adresa', () => {
    const s = setup();
    const v = s.vlan(LAN);
    s.address({ vlanId: v, deviceId: s.cam });
    s.address({ vlanId: v, rackDeviceId: s.router });
    s.run(removeDevice({ id: s.cam }));
    s.run(removeRackDevice({ id: s.router }));
    expect(s.p.netAddresses).toEqual({});
  });
});
