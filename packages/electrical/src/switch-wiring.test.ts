import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  connectionOfDevice,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice, removeDevice } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import { addPanelDevice, connectDevice, createPanel } from './connection-commands';
import { traceToPanel } from './connections';
import { switchArmEnds } from './plan/symbols';
import {
  type SwitchPlan,
  isWiredToController,
  planConnectBehind,
  planControl,
  planTraveller,
  staircaseGroup,
  switchTerminals,
  switchWiring,
} from './switch-wiring';

const itemOf = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;

function setup() {
  const ids = createSeededIdGenerator(5);
  const ctx: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'T' }, ids);
  const run = (cmd: Command) => void (p = execute(p, cmd, ctx).state);
  run(addFloor({ name: '1.NP' }));
  const place = (code: string): Id => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId: p.floorOrder[0]!,
        catalogCode: code,
        placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: null,
      }),
    );
    return id;
  };
  const panelId = ids.next();
  const fa = ids.next();
  run(createPanel({ id: panelId, deviceId: place('GEN-RZV'), label: 'RP' }));
  run(addPanelDevice({ id: fa, panelId, kind: 'breaker', label: 'FA01' }));
  return {
    get p() {
      return p;
    },
    run,
    place,
    feed: (deviceId: Id) =>
      run(connectDevice({ deviceId, to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 } })),
    apply: (plan: SwitchPlan) => {
      if (!plan.ok) throw new Error(plan.reason);
      plan.commands.forEach(run);
    },
    terminals: (id: Id) =>
      switchTerminals(p, itemOf(p.devices[id]!.catalogCode), id).map((t) => t.devices),
    controllers: (light: Id) =>
      Object.values(p.controlLinks)
        .filter((l) => l.target.kind === 'device' && l.target.deviceId === light)
        .map((l) => l.controllerId)
        .sort(),
  };
}

describe('svorky spínačů podle řazení', () => {
  it.each([
    ['GEN-SP-1', null, 0],
    ['GEN-SP-5', 'series', 2],
    ['GEN-SP-6', 'staircase', 1],
    ['GEN-SP-6-IP44', 'staircase', 1],
    ['GEN-SP-7', 'cross', 2],
    ['GEN-SP-ZAL', null, 0],
    ['GEN-ZAS-1', null, 0],
  ])('%s → %s', (code, wiring, count) => {
    const s = setup();
    expect(switchWiring(itemOf(code))).toBe(wiring);
    expect(switchTerminals(s.p, itemOf(code), s.place(code))).toHaveLength(count);
  });

  it('svorky leží na koncích ramen značky', () => {
    expect(switchArmEnds('switch5', 260, false)).toHaveLength(2);
    expect(switchArmEnds('switch6', 260, false)).toHaveLength(2);
    expect(switchArmEnds('switch7', 260, false)).toHaveLength(4);
    expect(switchArmEnds('socket', 260, false)).toEqual([]);
    const [a, b] = switchArmEnds('switch5', 260, false);
    expect(a![0]).toBeCloseTo(b![0]);
    expect(a![1]).toBeCloseTo(-b![1]);
  });
});

describe('řazení 5', () => {
  it('každý výstup má své svítidlo a svítidlo je za spínačem i připojené', () => {
    const s = setup();
    const sw = s.place('GEN-SP-5');
    const a = s.place('GEN-SV-STROP');
    const b = s.place('GEN-SV-STROP');
    s.feed(sw);
    s.apply(planControl(s.p, itemOf, sw, a, 'switch', 1));
    s.apply(planControl(s.p, itemOf, sw, b, 'switch', 2));
    expect(s.terminals(sw)).toEqual([[a], [b]]);
    expect(traceToPanel(s.p, a).terminal).not.toBeNull();
    expect(planControl(s.p, itemOf, sw, a, 'switch', 1)).toEqual({
      ok: false,
      reason: 'linkExists',
    });
    // běžné svítidlo se na druhý výstup přeřadí
    s.apply(planControl(s.p, itemOf, sw, a, 'switch', 2));
    expect(s.terminals(sw)).toEqual([[], [a, b]]);
  });

  it('lustr s pětižilovým vývodem smí být na obou výstupech', () => {
    const s = setup();
    const sw = s.place('GEN-SP-5');
    const l = s.place('GEN-SV-STROP5');
    s.apply(planControl(s.p, itemOf, sw, l, 'switch', 1));
    s.apply(planControl(s.p, itemOf, sw, l, 'switch', 2));
    expect(s.terminals(sw)).toEqual([[l], [l]]);
  });

  it('svítidla připojená za spínač obsadí volné výstupy, další už ne', () => {
    const s = setup();
    const sw = s.place('GEN-SP-5');
    const [a, b, c] = [0, 1, 2].map(() => s.place('GEN-SV-STROP')) as [Id, Id, Id];
    for (const l of [a, b, c]) s.apply(planConnectBehind(s.p, itemOf, l, sw));
    expect(s.terminals(sw)).toEqual([[a], [b]]);
    expect(s.controllers(c)).toEqual([sw]);
  });
});

describe('řazení 6 a 7: schodišťové a křížové zapojení', () => {
  it('6 – 7 – 6: svítidlo ovládají všechny tři spínače', () => {
    const s = setup();
    const a = s.place('GEN-SP-6');
    const x = s.place('GEN-SP-7');
    const b = s.place('GEN-SP-6');
    const l = s.place('GEN-SV-STROP');
    s.feed(a);
    s.apply(planTraveller(s.p, itemOf, a, x));
    s.apply(planTraveller(s.p, itemOf, b, x));
    expect(connectionOfDevice(s.p, x)).toMatchObject({ to: { deviceId: a }, traveller: true });
    expect(connectionOfDevice(s.p, b)).toMatchObject({ to: { deviceId: x }, traveller: true });
    expect(s.terminals(x)).toEqual([[a, b]].flatMap((v) => v.map((id) => [id])));
    s.apply(planControl(s.p, itemOf, b, l, 'switch'));
    expect(s.controllers(l)).toEqual([a, b, x].sort());
    expect(traceToPanel(s.p, l).path).toEqual([l, b, x, a]);
    expect(isWiredToController(s.p, a, l)).toBe(true);
  });

  it('propojení až po připojení svítidla vazby doplní', () => {
    const s = setup();
    const a = s.place('GEN-SP-6');
    const b = s.place('GEN-SP-6');
    const l = s.place('GEN-SV-STROP');
    s.feed(a);
    s.apply(planControl(s.p, itemOf, a, l, 'switch'));
    s.apply(planTraveller(s.p, itemOf, b, a));
    expect(s.controllers(l)).toEqual([a, b].sort());
  });

  it('pouhé zřetězení v obvodu není schodišťové zapojení', () => {
    const s = setup();
    const a = s.place('GEN-SP-6');
    const b = s.place('GEN-SP-6');
    const l = s.place('GEN-SV-STROP');
    s.apply(planConnectBehind(s.p, itemOf, b, a));
    s.apply(planConnectBehind(s.p, itemOf, l, b));
    expect(s.controllers(l)).toEqual([b]);
    // stávající spojení jde povýšit na schodišťové
    s.apply(planTraveller(s.p, itemOf, a, b));
    expect(staircaseGroup(s.p, a)).toEqual([a, b]);
    expect(s.controllers(l)).toEqual([a, b].sort());
  });

  it('odmítne jiné řazení, obsazené svorky, dva přívody a smyčku', () => {
    const s = setup();
    const [a, b, c] = [0, 1, 2].map(() => s.place('GEN-SP-6')) as [Id, Id, Id];
    expect(planTraveller(s.p, itemOf, a, s.place('GEN-SP-1'))).toMatchObject({
      reason: 'notStaircase',
    });
    s.feed(a);
    s.feed(b);
    expect(planTraveller(s.p, itemOf, a, b)).toMatchObject({ reason: 'bothConnected' });
    s.apply(planTraveller(s.p, itemOf, a, c));
    expect(planTraveller(s.p, itemOf, c, a)).toMatchObject({ reason: 'travellerExists' });
    expect(planTraveller(s.p, itemOf, a, b)).toMatchObject({ reason: 'travellerFull' });
  });

  it('smazání prostředního spínače svorky propojí, krajního zruší', () => {
    const s = setup();
    const a = s.place('GEN-SP-6');
    const x = s.place('GEN-SP-7');
    const b = s.place('GEN-SP-6');
    s.feed(a);
    s.apply(planTraveller(s.p, itemOf, a, x));
    s.apply(planTraveller(s.p, itemOf, x, b));
    s.run(removeDevice({ id: x }));
    expect(connectionOfDevice(s.p, b)).toMatchObject({ to: { deviceId: a }, traveller: true });
    s.run(removeDevice({ id: a }));
    expect(connectionOfDevice(s.p, b)!.to.kind).toBe('panelDevice');
    expect(connectionOfDevice(s.p, b)!.traveller).toBeUndefined();
  });
});

it('svítidlo s vlastním připojením dostane jen vazbu', () => {
  const s = setup();
  const sw = s.place('GEN-SP-6');
  const l = s.place('GEN-SV-STROP');
  s.feed(l);
  s.apply(planControl(s.p, itemOf, sw, l, 'switch'));
  expect(connectionOfDevice(s.p, l)!.to.kind).toBe('panelDevice');
  expect(s.controllers(l)).toEqual([sw]);
  expect(isWiredToController(s.p, sw, l)).toBe(false);
});
