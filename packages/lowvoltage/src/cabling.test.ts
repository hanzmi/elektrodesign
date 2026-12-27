import { DEFAULT_CATALOG_CZ, type CatalogItem } from '@ed/catalog';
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
import { lvPorts, poeReport, proposeCabling, rackFor } from './cabling';
import {
  addRackDevice,
  createRack,
  linkPort,
  setLowVoltageSettings,
  updateRack,
  updateRackDevice,
} from './rack-commands';

const items = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const itemOf = (c: string): CatalogItem | null => items.get(c) ?? null;

function setup(seed = 77) {
  const ids = createSeededIdGenerator(seed);
  const user: CommandContext = { ids, actor: 'user' };
  const auto: CommandContext = { ids, actor: 'automation' };
  let p: Project = createProject({ name: 'S2' }, ids);
  p = execute(p, addFloor({ name: '1.NP' }), user).state;
  p = execute(p, addFloor({ name: '2.NP', elevationMm: 3000 }), user).state;
  const [f1, f2] = p.floorOrder as [Id, Id];
  const place = (code: string, x: number, floorId = f1): Id => {
    const id = ids.next();
    p = execute(
      p,
      placeDevice({
        id,
        floorId,
        catalogCode: code,
        placement: { kind: 'free', x, y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: 300,
      }),
      user,
    ).state;
    return id;
  };
  const rack = (deviceId: Id, label: string): Id => {
    const id = ids.next();
    p = execute(p, createRack({ id, deviceId, label, heightU: 9 }), user).state;
    return id;
  };
  const accept = (pr: { commands: Parameters<typeof execute>[1][] }) => {
    for (const c of pr.commands) p = execute(p, c, auto).state;
  };
  return {
    ids,
    user,
    auto,
    f1,
    f2,
    place,
    rack,
    accept,
    get p() {
      return p;
    },
    set p(v: Project) {
      p = v;
    },
  };
}

describe('návrh kabeláže do hvězdy (v2 S2)', () => {
  it('porty prvku z katalogu: 2× RJ45, TV, kamera', () => {
    expect(lvPorts(itemOf('GEN-DZ-2'))).toEqual({ data: 2, coax: 0 });
    expect(lvPorts(itemOf('GEN-TV'))).toEqual({ data: 0, coax: 1 });
    expect(lvPorts(itemOf('GEN-ZAS-1'))).toEqual({ data: 0, coax: 0 });
  });

  it('bez racku nic nenavrhne a upozorní', () => {
    const s = setup();
    s.place('GEN-DZ-2', 1000);
    const pr = proposeCabling(s.p, { itemOf, ids: s.ids });
    expect(pr.commands).toEqual([]);
    expect(pr.warnings).toEqual([{ code: 'noRack', params: { ports: 2 } }]);
  });

  it('doplní patch panel, PoE switch a rozbočovač TV; porty v pořadí polohy; deterministické', () => {
    const s = setup();
    const r = s.rack(s.place('GEN-DR', 0), 'DR1');
    const far = s.place('GEN-DZ-2', 5000);
    const near = s.place('GEN-DZ-1', 1000);
    const cam = s.place('GEN-KAM', 3000);
    const tv = s.place('GEN-TV', 2000);
    const pr = proposeCabling(s.p, { itemOf, ids: createSeededIdGenerator(1) });
    const again = proposeCabling(s.p, { itemOf, ids: createSeededIdGenerator(1) });
    expect(again.commands).toEqual(pr.commands);
    const rd = Object.values(pr.preview.rackDevices);
    expect(rd.map((x) => [x.kind, x.positionU, x.ports, x.poe])).toEqual([
      ['patchPanel', 1, 24, false],
      ['tvSplitter', 2, 1, false],
      ['switch', 3, 8, true],
    ]);
    expect(rd.every((x) => x.rackId === r && x.origin === 'auto' && x.poeBudgetW === null)).toBe(
      true,
    );
    const links = Object.values(pr.preview.portLinks);
    const data = links.filter((l) => l.kind === 'data').sort((a, b) => a.rackPort - b.rackPort);
    expect(data.map((l) => [l.deviceId, l.port])).toEqual([
      [near, 0],
      [cam, 0],
      [far, 0],
      [far, 1],
    ]);
    expect(data.map((l) => l.switchPort)).toEqual([0, 1, 2, 3]);
    expect(links.find((l) => l.kind === 'coax')).toMatchObject({
      deviceId: tv,
      rackPort: 0,
      switchDeviceId: null,
    });
    expect(pr.warnings.map((w) => w.code)).toEqual([
      'dataCableTypeMissing',
      'coaxCableTypeMissing',
    ]);
  });

  it('opakovaný návrh nic nemění; nový prvek dostane další volný port', () => {
    const s = setup();
    s.rack(s.place('GEN-DR', 0), 'DR1');
    s.place('GEN-DZ-2', 5000);
    s.p = execute(s.p, setLowVoltageSettings({ dataCableType: 'U/UTP Cat6' }), s.user).state;
    s.accept(proposeCabling(s.p, { itemOf, ids: s.ids }));
    expect(proposeCabling(s.p, { itemOf, ids: s.ids }).commands).toEqual([]);
    const ap = s.place('GEN-AP', 100);
    const pr = proposeCabling(s.p, { itemOf, ids: s.ids });
    expect(pr.changes.filter((c) => c.kind !== 'link')).toEqual([
      { kind: 'switchPoe', id: expect.any(String), label: 'SW1' },
    ]);
    const l = Object.values(pr.preview.portLinks).find((x) => x.deviceId === ap)!;
    expect(l.rackPort).toBe(2);
    expect(pr.warnings).toEqual([]);
  });

  it('ruční propojení a ruční přístroj návrh nepřepíše (automatika nemění manual/locked)', () => {
    const s = setup();
    const r = s.rack(s.place('GEN-DR', 0), 'DR1');
    const pp = s.ids.next();
    s.p = execute(
      s.p,
      addRackDevice({ id: pp, rackId: r, kind: 'patchPanel', ports: 12 }),
      s.user,
    ).state;
    const o = s.place('GEN-DZ-1', 1000);
    s.p = execute(
      s.p,
      linkPort({ deviceId: o, kind: 'data', port: 0, rackDeviceId: pp, rackPort: 7 }),
      s.user,
    ).state;
    const o2 = s.place('GEN-DZ-1', 2000);
    const pr = proposeCabling(s.p, { itemOf, ids: s.ids });
    s.accept(pr);
    expect(Object.values(s.p.portLinks).find((l) => l.deviceId === o)).toMatchObject({
      rackPort: 7,
      locked: true,
      switchDeviceId: null,
    });
    // ruční patch panel se použije, obsazený port 7 se přeskočí
    expect(Object.values(s.p.portLinks).find((l) => l.deviceId === o2)).toMatchObject({
      rackDeviceId: pp,
      rackPort: 0,
    });
    expect(s.p.rackDevices[pp]).toMatchObject({ origin: 'manual', ports: 12 });
  });

  it('přiřazení k racku: podle podlaží, nebo vše do hlavního racku', () => {
    const s = setup();
    const r1 = s.rack(s.place('GEN-DR', 0), 'DR1');
    const r2 = s.rack(s.place('GEN-DR', 0, s.f2), 'DR2');
    const up = s.place('GEN-DZ-1', 1000, s.f2);
    expect(rackFor(s.p, up)).toBe(r2);
    s.p = execute(s.p, updateRack({ id: r2, floorIds: [s.f1] }), s.user).state;
    s.p = execute(s.p, updateRack({ id: r1, floorIds: [s.f1] }), s.user).state;
    expect(rackFor(s.p, up)).toBeNull();
    expect(proposeCabling(s.p, { itemOf, ids: s.ids }).warnings[0]).toEqual({
      code: 'noRackForFloor',
      params: { floor: '2.NP' },
    });
    s.p = execute(s.p, setLowVoltageSettings({ rackAssignment: 'single' }), s.user).state;
    expect(rackFor(s.p, up)).toBe(r1);
  });

  it('plný rack upozorní a nepřiřazené porty nechá bez propojení', () => {
    const s = setup();
    const r = s.rack(s.place('GEN-DR', 0), 'DR1');
    s.p = execute(s.p, updateRack({ id: r, heightU: 1 }), s.user).state;
    s.place('GEN-DZ-1', 1000);
    const pr = proposeCabling(s.p, { itemOf, ids: s.ids });
    expect(pr.warnings.map((w) => w.code)).toContain('rackFull');
    expect(Object.values(pr.preview.rackDevices)).toHaveLength(1);
  });
});

describe('PoE rozpočet (LV.POE_BUDGET)', () => {
  it('neznámý příkon nebo rozpočet = nelze ověřit; známé hodnoty porovná', () => {
    const s = setup();
    s.rack(s.place('GEN-DR', 0), 'DR1');
    s.place('GEN-KAM', 1000);
    s.place('GEN-AP', 2000);
    s.accept(proposeCabling(s.p, { itemOf, ids: s.ids }));
    const sw = Object.values(s.p.rackDevices).find((x) => x.kind === 'switch')!;
    expect(poeReport(s.p, itemOf)).toEqual([
      { switchId: sw.id, label: 'SW1', demandW: null, budgetW: null, devices: 2, over: null },
    ]);
    const withPoe = (code: string, w: number): CatalogItem => ({
      ...items.get(code)!,
      lowVoltage: { ...items.get(code)!.lowVoltage!, poeW: w },
    });
    const known = (c: string) =>
      c === 'GEN-KAM' ? withPoe(c, 13) : c === 'GEN-AP' ? withPoe(c, 15) : itemOf(c);
    s.p = execute(s.p, updateRackDevice({ id: sw.id, poeBudgetW: 25 }), s.user).state;
    expect(poeReport(s.p, known)[0]).toMatchObject({ demandW: 28, budgetW: 25, over: true });
    s.p = execute(s.p, updateRackDevice({ id: sw.id, poeBudgetW: 60 }), s.user).state;
    expect(poeReport(s.p, known)[0]).toMatchObject({ over: false });
  });
});

it('rezervuje PoE pro kameru a vynechá SFP i při opakovaném návrhu', () => {
  const s = setup();
  const rackId = s.rack(s.place('GEN-DR', 0), 'DR1');
  const id = s.ids.next();
  s.p = execute(s.p, addRackDevice({ id, rackId, kind: 'switch', ports: 4 }), s.user).state;
  const set = (port: number, poe: boolean, sfp = false) => {
    s.p = execute(
      s.p,
      updateRackDevice({ id, switchPort: { port, poe, sfp, speedMbps: sfp ? 10000 : 2500 } }),
      s.user,
    ).state;
  };
  set(1, false, true);
  set(2, true);
  const socket = s.place('GEN-DZ-1', 1000),
    cam = s.place('GEN-KAM', 2000);
  s.accept(proposeCabling(s.p, { itemOf, ids: s.ids }));
  const find = (deviceId: Id) => Object.values(s.p.portLinks).find((l) => l.deviceId === deviceId)!;
  expect(find(socket)).toMatchObject({ switchDeviceId: id, switchPort: 2 });
  expect(find(cam)).toMatchObject({ switchDeviceId: id, switchPort: 1 });
  expect(() => set(2, false, true)).toThrow(/patch panel/);
  expect(() => set(1, true, true)).toThrow(/SFP/);
  expect(() => set(5, true)).toThrow(/port/);
  expect(() => execute(s.p, linkPort({ ...find(socket), switchPort: 0 }), s.user)).toThrow(/SFP/);
  set(2, false);
  set(4, true);
  expect(poeReport(s.p, itemOf)[0]?.missingPorts).toEqual([2]);
  s.accept(proposeCabling(s.p, { itemOf, ids: s.ids }));
  expect(find(cam).switchPort).toBe(3);
  expect(proposeCabling(s.p, { itemOf, ids: s.ids }).commands).toHaveLength(0);
});
