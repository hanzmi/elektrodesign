import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import {
  addRackDevice,
  createRack,
  linkPort,
  rackRefusal,
  switchPortAt,
  updateRack,
  updateRackDevice,
} from './rack-commands';
import { setRackLink } from './rack-links';
import {
  networkEndpoints,
  portCapability,
  portDifferences,
  rackSpace,
  switchPortBlock,
} from './rack-ports';

const itemOf = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;

/** Rack 6 U: patch panel na 1 U, switch USW-Pro-Max-24-PoE na 4 U. */
function setup() {
  const ids = createSeededIdGenerator(149);
  const user: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'NET' }, ids);
  const run = (c: Command) => (p = execute(p, c, user).state);
  run(addFloor({ name: '1.NP' }));
  const place = (catalogCode: string, x: number): Id => {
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
  const [rack, panel, sw, router] = [ids.next(), ids.next(), ids.next(), ids.next()];
  run(createRack({ id: rack, deviceId: place('GEN-DR', 0), label: 'DR1', heightU: 6 }));
  run(addRackDevice({ id: panel, rackId: rack, kind: 'patchPanel', ports: 24 }));
  run(
    addRackDevice({
      id: sw,
      rackId: rack,
      kind: 'switch',
      positionU: 4,
      modelCode: 'USW-Pro-Max-24-PoE',
    }),
  );
  const link = (deviceId: Id, port: number, rackPort: number, switchPort: number | null) =>
    run(
      linkPort({
        deviceId,
        kind: 'data',
        port,
        rackDeviceId: panel,
        rackPort,
        switchDeviceId: switchPort === null ? null : sw,
        switchPort,
      }),
    );
  return {
    get p() {
      return p;
    },
    run,
    place,
    link,
    rack,
    panel,
    sw,
    router,
  };
}

describe('obsazení racku', () => {
  it('volné úseky, důvod odmítnutí a stejná věta v příkazu', () => {
    const s = setup();
    expect(rackSpace(s.p, s.rack)).toEqual({
      heightU: 6,
      usedU: 2,
      freeU: 4,
      longestFreeU: 2,
      free: [
        { from: 2, to: 3 },
        { from: 5, to: 6 },
      ],
    });
    expect(rackRefusal(s.p, s.rack, 2, 2)).toBeNull();
    expect(rackRefusal(s.p, s.rack, 3, 2)).toBe('Pozice 4 U je obsazená (SW1).');
    expect(rackRefusal(s.p, s.rack, 6, 2)).toBe('Přístroj se nevejde do racku (6 U).');
    expect(rackRefusal(s.p, s.rack, 4, 1, s.sw)).toBeNull();
    expect(() => s.run(updateRackDevice({ id: s.panel, positionU: 4 }))).toThrow(
      'Pozice 4 U je obsazená (SW1).',
    );
    expect(() => s.run(addRackDevice({ rackId: s.rack, kind: 'nvr', heightU: 3 }))).toThrow(
      'V racku není volné místo pro přístroj vysoký 3 U.',
    );
  });

  it('změna velikosti nechá přístroje na místě a řekne, který se nevejde', () => {
    const s = setup();
    const before = s.p.rackDevices;
    expect(() => s.run(updateRack({ id: s.rack, heightU: 3 }))).toThrow(
      'Přístroje zabírají 4 U. Do 3 U se nevejde SW1.',
    );
    s.run(updateRack({ id: s.rack, heightU: 4 }));
    expect(s.p.rackDevices).toEqual(before);
    expect(rackSpace(s.p, s.rack).freeU).toBe(2);
  });
});

describe('port switche: co umí a jak je nastavený', () => {
  it('nastavení nad možnosti modelu vypíše, model zůstane', () => {
    const s = setup();
    const at = (i: number) => {
      const rd = s.p.rackDevices[s.sw]!;
      const can = portCapability(s.p, rd, i);
      return { can, diff: portDifferences(can, switchPortAt(rd, i)) };
    };
    expect(at(0)).toEqual({
      can: { sfp: false, connector: 'RJ45', speedMbps: 1000, poe: true, poeW: 32 },
      diff: [],
    });
    expect(at(24).can).toMatchObject({ connector: 'SFP+', speedMbps: 10000, poe: false });
    s.run(updateRackDevice({ id: s.sw, switchPort: { port: 1, speedMbps: 2500, poeW: 60 } }));
    expect(at(0).diff).toEqual(['speed', 'poeW']);
    s.run(updateRackDevice({ id: s.sw, switchPort: { port: 17, speedMbps: 1000, poe: false } }));
    expect(at(16)).toMatchObject({ can: { speedMbps: 2500, poe: true }, diff: [] });
    s.run(updateRackDevice({ id: s.sw, switchPort: { port: 25, sfp: false, poe: true } }));
    expect(at(24).diff).toEqual(['connector', 'poe']);
  });

  it('bez modelu a u portu bez údaje o PoE nic netvrdí', () => {
    const s = setup();
    expect(portCapability(s.p, s.p.rackDevices[s.panel]!, 0)).toBeNull();
    s.run(addRackDevice({ id: s.router, rackId: s.rack, kind: 'router', modelCode: 'UCG-Fiber' }));
    s.run(updateRackDevice({ id: s.router, switchPort: { port: 1, poe: true } }));
    const rd = s.p.rackDevices[s.router]!;
    expect(portCapability(s.p, rd, 0)).toMatchObject({ poe: null });
    expect(portDifferences(portCapability(s.p, rd, 0), switchPortAt(rd, 0))).toEqual([]);
  });
});

describe('cesta od prvku ke switchi', () => {
  it('důvod, proč port nejde použít', () => {
    const s = setup();
    const camera = s.place('GEN-KAM', 2000);
    const socket = s.place('GEN-DZ-2', 4000);
    s.link(camera, 0, 0, 0);
    s.run(addRackDevice({ id: s.router, rackId: s.rack, kind: 'router', ports: 4, positionU: 2 }));
    s.run(
      setRackLink({
        a: { rackDeviceId: s.sw, port: 1 },
        b: { rackDeviceId: s.router, port: 3 },
        medium: 'copper',
      }),
    );
    s.run(updateRackDevice({ id: s.sw, switchPort: { port: 3, poe: false } }));
    const block = (i: number, code: string, except?: Id) =>
      switchPortBlock(s.p, s.p.rackDevices[s.sw]!, i, itemOf(code), except);
    expect(block(0, 'GEN-DZ-2')).toEqual({ code: 'device', deviceId: camera });
    expect(block(0, 'GEN-KAM', Object.values(s.p.portLinks)[0]!.id)).toBeNull();
    expect(block(1, 'GEN-DZ-2')).toEqual({
      code: 'rackDevice',
      rackDeviceId: s.router,
      port: 3,
    });
    expect(block(2, 'GEN-DZ-2')).toBeNull();
    expect(block(2, 'GEN-KAM')).toEqual({ code: 'noPoe' });
    expect(block(24, 'GEN-DZ-2')).toEqual({ code: 'sfp' });

    s.link(socket, 0, 1, null);
    s.link(camera, 0, 0, 2);
    expect(
      networkEndpoints(s.p, itemOf).map((e) => [e.deviceId, e.port, e.issues.map((x) => x.code)]),
    ).toEqual(
      expect.arrayContaining([
        [camera, 0, ['missingPoE']],
        [socket, 0, ['missingSwitchLink']],
        [socket, 1, ['missingRackLink']],
      ]),
    );
  });
});
