import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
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
import { proposeCabling } from './cabling';
import {
  addRackDevice,
  createRack,
  linkPort,
  portConnector,
  removeRackDevice,
  updateRackDevice,
} from './rack-commands';
import {
  type RackLinkInput,
  networkDiagram,
  portIssues,
  rackLinkReport,
  removeRackLink,
  setRackLink,
} from './rack-links';

const itemOf = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;

/** Dva racky: R1 s routerem a switchem, R2 se switchem. Switche mají porty 25 a 26 SFP+. */
function setup() {
  const ids = createSeededIdGenerator(99);
  const user: CommandContext = { ids, actor: 'user' };
  const auto: CommandContext = { ids, actor: 'automation' };
  let p: Project = createProject({ name: 'NET' }, ids);
  const run = (c: Parameters<typeof execute>[1], ctx = user) => (p = execute(p, c, ctx).state);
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
  const rack = (label: string, x: number) => {
    const id = ids.next();
    run(createRack({ id, deviceId: place('GEN-DR', x), label, heightU: 12 }));
    return id;
  };
  const [r1, r2] = [rack('DR1', 0), rack('DR2', 9000)];
  const add = (f: Parameters<typeof addRackDevice>[0]) => {
    const id = ids.next();
    run(addRackDevice({ ...f, id }));
    return id;
  };
  const router = add({ rackId: r1, kind: 'router', ports: 4 });
  const sw1 = add({ rackId: r1, kind: 'switch', modelCode: 'USW-Pro-24-PoE' });
  const sw2 = add({ rackId: r2, kind: 'switch', modelCode: 'USW-Pro-24-PoE' });
  const link = (a: [Id, number], b: [Id, number], extra: Partial<RackLinkInput> = {}) => {
    const id = extra.id ?? ids.next();
    const end = ([rackDeviceId, port]: [Id, number]) => ({ rackDeviceId, port: port - 1 });
    run(setRackLink({ medium: 'copper', ...extra, id, a: end(a), b: end(b) }));
    return id;
  };
  return {
    get p() {
      return p;
    },
    ids,
    auto,
    run,
    place,
    add,
    link,
    r1,
    r2,
    router,
    sw1,
    sw2,
  };
}

describe('propojení přístrojů racků', () => {
  it('router–switch a dva racky optikou: rychlost, moduly a schéma', () => {
    const s = setup();
    s.link([s.router, 1], [s.sw1, 24]);
    s.link([s.sw1, 25], [s.sw2, 25], { medium: 'fiber', lengthM: 20 });
    const report = rackLinkReport(s.p);
    expect(report.map((l) => l.issues)).toEqual([[], []]);
    expect(report.find((l) => l.medium === 'fiber')).toMatchObject({
      speedMbps: 10000,
      lengthM: 20,
      a: { rack: 'DR1', port: 25, connector: 'SFP+' },
      b: { rack: 'DR2', port: 25 },
      modules: [{ connector: 'SFP+' }, { connector: 'SFP+' }],
    });
    const { nodes } = networkDiagram(s.p, itemOf);
    expect(nodes.map((n) => [n.id, n.level, n.connected])).toEqual(
      expect.arrayContaining([
        [s.router, 0, true],
        [s.sw1, 1, true],
        [s.sw2, 2, true],
      ]),
    );
  });

  it('bez spoje je druhý rack oddělený', () => {
    const s = setup();
    s.link([s.router, 1], [s.sw1, 1]);
    expect(
      networkDiagram(s.p, itemOf)
        .nodes.filter((n) => !n.connected)
        .map((n) => n.id),
    ).toEqual([s.sw2]);
  });

  it('ruční přepojení uvolní starý port a obsazený port odmítne', () => {
    const s = setup();
    const id = s.link([s.router, 1], [s.sw1, 1]);
    s.link([s.router, 2], [s.sw1, 2], { id });
    expect(Object.keys(s.p.rackLinks)).toEqual([id]);
    s.link([s.router, 1], [s.sw2, 1]);
    expect(() => s.link([s.router, 2], [s.sw2, 2])).toThrow(/obsazený/);
    const [pp, outlet] = [
      s.add({ rackId: s.r1, kind: 'patchPanel', ports: 24 }),
      s.place('GEN-DZ-1', 500),
    ];
    const patch = (switchPort: number) =>
      linkPort({
        deviceId: outlet,
        kind: 'data',
        port: 0,
        rackDeviceId: pp,
        rackPort: 0,
        switchDeviceId: s.sw1,
        switchPort,
      });
    expect(() => s.run(patch(1))).toThrow(/obsazený/);
    s.run(patch(4));
    expect(() => s.link([s.router, 3], [s.sw1, 5])).toThrow(/obsazený/);
  });

  it('optika a DAC chtějí SFP, zapojený port nejde přepnout ani zrušit', () => {
    const s = setup();
    expect(() => s.link([s.sw1, 24], [s.sw2, 25], { medium: 'fiber' })).toThrow(/RJ45/);
    expect(() => s.link([s.sw1, 24], [s.sw1, 25])).toThrow(/dvěma/);
    expect(() => s.link([s.sw1, 27], [s.sw2, 25])).toThrow(/nemá/);
    s.link([s.sw1, 25], [s.sw2, 25], { medium: 'dac' });
    expect(rackLinkReport(s.p)[0]).toMatchObject({ issues: ['dacBetweenRacks'], modules: [] });
    expect(() =>
      s.run(updateRackDevice({ id: s.sw1, switchPort: { port: 25, sfp: false } })),
    ).toThrow(/odpoj/);
    expect(() => s.run(updateRackDevice({ id: s.sw1, ports: 24 }))).toThrow(/zapojené/);
  });

  it('různé rychlosti a smyčka jsou nález', () => {
    const s = setup();
    s.run(updateRackDevice({ id: s.sw2, switchPort: { port: 25, speedMbps: 1000 } }));
    s.link([s.sw1, 25], [s.sw2, 25], { medium: 'fiber' });
    s.link([s.sw1, 26], [s.sw2, 26], { medium: 'fiber' });
    const issues = rackLinkReport(s.p).flatMap((l) => l.issues);
    expect(issues.sort()).toEqual(['linkSpeedMismatch', 'networkLoop']);
  });

  it('zámek spoje i přístroje a ruční původ', () => {
    const s = setup();
    const id = s.link([s.router, 1], [s.sw1, 1]);
    expect(() => s.run(removeRackLink({ id }), s.auto)).toThrow(/automatika/);
    s.link([s.router, 1], [s.sw1, 1], { id, locked: true });
    expect(() => s.run(removeRackLink({ id }))).toThrow(/zamčené/);
    expect(() => s.link([s.router, 2], [s.sw1, 1], { id })).toThrow(/zamčené/);
    s.link([s.router, 1], [s.sw1, 1], { id, locked: false });
    s.run(updateRackDevice({ id: s.sw1, locked: true }));
    expect(() => s.link([s.router, 2], [s.sw1, 1], { id })).toThrow(/zamčený/);
    s.run(updateRackDevice({ id: s.sw1, locked: false }));
    s.run(removeRackDevice({ id: s.sw1 }));
    expect(s.p.rackLinks).toEqual({});
  });
});

describe('port switche proti prvku', () => {
  const port = { port: 1, poe: true, sfp: false, speedMbps: 1000, poeW: 15.4 };

  it('2,5Gb AP na 1Gb portu a slabé PoE; neznámý údaj není nález', () => {
    expect(portIssues(itemOf('U7-Pro'), port)).toEqual([
      { code: 'slowSwitchPort', deviceMbps: 2500, portMbps: 1000 },
      { code: 'portPoeTooLow', needW: 21, availableW: 12.95 },
    ]);
    expect(portIssues(itemOf('U7-Pro'), { ...port, speedMbps: 2500, poeW: 30 })).toEqual([]);
    expect(portIssues(itemOf('U7-Pro'), { ...port, speedMbps: null, poeW: null })).toEqual([]);
    expect(portIssues(itemOf('GEN-AP'), port)).toEqual([]);
  });

  it('návrh kabeláže dá 2,5Gb AP na 2,5Gb port a nevezme port propojení', () => {
    const s = setup();
    const sw = s.add({ rackId: s.r1, kind: 'switch', modelCode: 'USW-Pro-Max-24-PoE' });
    s.run(removeRackDevice({ id: s.sw1 }));
    s.link([s.router, 1], [sw, 17]);
    const ap = s.place('U7-Pro', 1000);
    const { preview } = proposeCabling(s.p, { itemOf, ids: s.ids });
    const l = Object.values(preview.portLinks).find((x) => x.deviceId === ap)!;
    expect([l.switchDeviceId, l.switchPort]).toEqual([sw, 17]);
    expect(networkDiagram(preview, itemOf).nodes.flatMap((n) => n.ends)).toEqual([
      { deviceId: ap, port: 18, issues: [] },
    ]);
  });

  it('výkon PoE portu: jen kladný a se zapnutým PoE', () => {
    const s = setup();
    const set = (v: object) =>
      s.run(updateRackDevice({ id: s.sw1, switchPort: { port: 1, ...v } }));
    const poeW = () => s.p.rackDevices[s.sw1]!.portSettings!.find((x) => x.port === 1)!.poeW;
    set({ poeW: 30 });
    expect(poeW()).toBe(30);
    expect(() => set({ poeW: 0 })).toThrow(/kladný/);
    set({ poe: false });
    expect(poeW()).toBeUndefined();
    expect(() => set({ poeW: 30 })).toThrow(/PoE/);
  });

  it('název konektoru podle rychlosti', () => {
    const name = (speedMbps: number | null, sfp = true) => portConnector({ sfp, speedMbps });
    expect([name(null), name(1000), name(10000), name(25000), name(1000, false)]).toEqual([
      'SFP',
      'SFP',
      'SFP+',
      'SFP28',
      'RJ45',
    ]);
  });
});
