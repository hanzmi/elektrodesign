import {
  type Command,
  type Id,
  type PipeMedium,
  type Project,
  type RouteDiscipline,
  type UnitKind,
  addFloor,
  removeFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import {
  addRiser,
  addRoom,
  addRoutePath,
  addWalls,
  placeDevice,
  removeDevice,
  setRouteDiscipline,
} from '@ed/geometry';
import { beforeEach, describe, expect, it } from 'vitest';
import { airBalance, irrigationZones, serviceQuantities, serviceReport } from './network';
import { emptyPorts, removeUnit, saveUnit, setServiceSettings } from './units';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
let floorId: Id;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
type Pt = [number, number];
const nodeAt = ([x, y]: Pt, floor = floorId) =>
  Object.values(p.routeNodes).find((n) => n.floorId === floor && n.x === x && n.y === y)!.id;
/** Potrubí; počáteční bod se napojí na existující uzel stejné polohy. */
function pipe(
  discipline: RouteDiscipline,
  medium: PipeMedium | null,
  d: number,
  z: number,
  points: Pt[],
  bore: number | null = null,
) {
  const known = new Set(Object.keys(p.routes));
  const nodes = Object.values(p.routeNodes);
  run(
    addRoutePath({
      floorId,
      points: points.map(([x, y]) => {
        const old = nodes.find((n) => n.x === x && n.y === y && n.zMm === z);
        return old ? { nodeId: old.id } : { x, y };
      }),
      laying: 'trunking',
      zMm: z,
    }),
  );
  const id = Object.keys(p.routes).find((x) => !known.has(x)) as Id;
  run(setRouteDiscipline({ id, discipline, medium, diameterMm: d, boreMm: bore }));
  return id;
}
function unit(kind: UnitKind, [x, y]: Pt, ports: Partial<Record<PipeMedium, Pt>> = {}, name = '') {
  const known = new Set(Object.keys(p.units));
  run(
    saveUnit({
      floorId,
      x,
      y,
      kind,
      name,
      ports: emptyPorts(kind).map((q) => {
        const v = ports[q.medium];
        return v ? { medium: q.medium, flow: v[0] || null, zMm: v[1] } : q;
      }),
    }),
  );
  return Object.keys(p.units).find((x) => !known.has(x)) as Id;
}
const codes = () =>
  serviceReport(p)
    .issues.map((x) => x.code)
    .sort();

beforeEach(() => {
  ids = createSeededIdGenerator(9);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: '1.NP', elevationMm: 0, clearHeightMm: 2600 }));
  floorId = p.floorOrder[0]!;
});

describe('vzduchotechnika', () => {
  /** Dvě místnosti 4 × 4 m, přívod do první, odvod z druhé. */
  function house() {
    for (const x of [0, 4000])
      run(
        addWalls({
          floorId,
          points: [
            { x, y: 0 },
            { x: x + 4000, y: 0 },
            { x: x + 4000, y: 4000 },
            { x, y: 4000 },
          ],
          closed: true,
          thicknessMm: 100,
        }),
      );
    for (const [x, number] of [
      [2000, '101'],
      [6000, '102'],
    ] as const)
      run(
        addRoom({
          floorId,
          number,
          name: number,
          type: 'room',
          boundary: { kind: 'auto', seed: { x, y: 2000 } },
        }),
      );
    pipe(
      'ventilation',
      'supplyAir',
      125,
      2400,
      [
        [0, 2000],
        [1000, 2000],
        [3000, 2000],
      ],
      125,
    );
    pipe(
      'ventilation',
      'supplyAir',
      100,
      2400,
      [
        [1000, 2000],
        [1000, 3000],
      ],
      100,
    );
    pipe(
      'ventilation',
      'extractAir',
      125,
      2200,
      [
        [0, 1000],
        [6000, 1000],
      ],
      125,
    );
    const ahu = unit('ahu', [0, 2000], { supplyAir: [100, 2400] });
    unit('supplyVent', [3000, 2000], { supplyAir: [60, 2600] });
    unit('supplyVent', [1000, 3000], { supplyAir: [30, 2400] });
    unit('extractVent', [6000, 1000], { extractAir: [75, 2200] });
    return ahu;
  }

  it('průtok větví, rychlost a bilance přívodu a odvodu po místnostech', () => {
    house();
    const { edges } = serviceReport(p);
    const supply = edges.filter((e) => e.medium === 'supplyAir');
    expect(supply.map((e) => [e.lengthMm, e.flow]).sort()).toEqual([
      [1000, 30],
      [1000, 90],
      [2000, 60],
    ]);
    // 90 m³/h v DN 125: 0,025 / 0,012272 m² = 2,037 m/s
    expect(supply.find((e) => e.flow === 90)!.velocity).toBeCloseTo(2.0372, 3);
    const balance = airBalance(p);
    expect(balance).toMatchObject({ supply: 90, extract: 75, difference: 15, missing: 0 });
    expect(balance.rooms.map((r) => [p.rooms[r.roomId!]!.number, r.supply, r.extract])).toEqual([
      ['101', 90, 0],
      ['102', 0, 75],
    ]);
  });

  it('chybějící napojení, malý výkon jednotky a neznámý průtok se ohlásí', () => {
    const ahu = house();
    // odvod je od jednotky dál než 300 mm, venkovní vzduch a odpadní vzduch chybí
    expect(codes()).toEqual(['deadEnd', 'noSource', 'portOpen', 'portOpen', 'portOpen']);
    const { x, y, kind, name, ports } = p.units[ahu]!;
    run(
      saveUnit({
        id: ahu,
        floorId,
        x,
        y,
        kind,
        name,
        ports: ports.map((q) => (q.medium === 'supplyAir' ? { ...q, flow: 80 } : q)),
      }),
    );
    expect(serviceReport(p).issues.find((x) => x.code === 'unitFlow')).toMatchObject({
      value: 90,
      limit: 80,
    });
    unit('supplyVent', [2000, 9000]);
    expect(codes()).toContain('noFlow');
  });

  it('smyčka průtok neurčí', () => {
    house();
    pipe('ventilation', 'supplyAir', 100, 2400, [
      [1000, 3000],
      [3000, 2000],
    ]);
    const r = serviceReport(p);
    expect(r.issues.map((x) => x.code)).toContain('loop');
    expect(r.edges.filter((e) => e.medium === 'supplyAir').every((e) => e.flow === null)).toBe(
      true,
    );
  });

  it('soupis potrubí a tvarovek souhlasí s ručním výčtem', () => {
    house();
    const rows = serviceQuantities(p).map((q) => [
      q.item,
      q.medium,
      q.kind,
      q.sizes.join('/'),
      q.angle,
      Math.round(q.qty * 1000) / 1000,
    ]);
    expect(rows).toEqual(
      expect.arrayContaining([
        // 1 + 2 m a 0,2 m svislé přípojky k vyústce
        ['pipe', 'supplyAir', 'pipe', '125', null, 3.2],
        ['pipe', 'supplyAir', 'pipe', '100', null, 1],
        ['pipe', 'extractAir', 'pipe', '125', null, 6],
        ['fitting', 'supplyAir', 'tee', '125/125/100', null, 1],
        ['fitting', 'supplyAir', 'elbow', '125', 90, 1],
        ['fitting', 'extractAir', 'cap', '125', null, 1],
        ['unit', null, 'supplyVent', '', null, 2],
      ]),
    );
    expect(rows).toHaveLength(9);
  });
});

describe('voda a kanalizace', () => {
  it('studená, teplá i cirkulace: ohřívač převezme potřebu teplé vody', () => {
    pipe(
      'water',
      'cold',
      25,
      100,
      [
        [0, 0],
        [1000, 0],
        [5000, 0],
      ],
      20,
    );
    pipe(
      'water',
      'hot',
      20,
      300,
      [
        [1000, 100],
        [5000, 100],
      ],
      16,
    );
    pipe('water', 'circulation', 16, 300, [
      [5000, 100],
      [1000, 200],
    ]);
    unit('waterInlet', [0, 0]);
    const heater = unit('waterHeater', [1000, 100]);
    unit('washbasin', [5000, 100], { cold: [6, 500], hot: [6, 500], sewage: [30, 450] });
    const r = serviceReport(p);
    expect(r.issues.map((x) => x.code)).toEqual(['portOpen']);
    expect(r.issues[0]!.medium).toBe('sewage');
    // přípojka domu: studená umyvadla 6 a ohřívač 6 l/min
    expect(
      r.edges
        .filter((e) => e.medium === 'cold')
        .map((e) => e.flow)
        .sort(),
    ).toEqual([12, 6]);
    expect(r.ports.find((x) => x.unitId === heater && x.medium === 'cold')!.flow).toBe(6);
    // 12 l/min v ⌀ 20: 0,0002 / 0,000314 = 0,6366 m/s
    expect(r.edges.find((e) => e.flow === 12)!.velocity).toBeCloseTo(0.6366, 3);
  });

  it('spád kanalizace k napojení, protispád, mez uživatele a výška odpadu', () => {
    pipe('waste', null, 110, 0, [
      [0, 0],
      [2000, 0],
      [5000, 0],
    ]);
    const z = (at: Pt, zMm: number) =>
      (p = {
        ...p,
        routeNodes: { ...p.routeNodes, [nodeAt(at)]: { ...p.routeNodes[nodeAt(at)]!, zMm } },
      });
    z([2000, 0], 40);
    z([5000, 0], 100);
    unit('sewerOutlet', [0, 0]);
    unit('wc', [5000, 0], { cold: [0, 200], sewage: [100, 180] });
    const slopes = () =>
      serviceReport(p)
        .edges.map((e) => Math.round(e.slopePct! * 100) / 100)
        .sort();
    expect(slopes()).toEqual([2, 2]);
    const sewage = () =>
      serviceReport(p)
        .issues.filter((x) => x.medium === 'sewage')
        .map((x) => x.code);
    expect(sewage()).toEqual([]);
    run(setServiceSettings({ minSlopePct: 3 }));
    expect(sewage()).toEqual(['lowSlope', 'lowSlope']);
    run(setServiceSettings({ minSlopePct: null }));
    z([2000, 0], 120);
    expect(sewage()).toEqual(['backfall']);
    z([5000, 0], 200);
    expect(sewage()).toEqual(['portBelow']);
  });

  it('stoupačka drží médium i průměr a počítá se do délky', () => {
    run(addFloor({ name: '2.NP', elevationMm: 3000, clearHeightMm: 2600 }));
    pipe('water', 'cold', 25, 100, [
      [0, 0],
      [1000, 0],
    ]);
    run(addRiser({ nodeId: nodeAt([1000, 0]), toFloorId: p.floorOrder[1]!, zMm: 100 }));
    unit('waterInlet', [0, 0]);
    const pipes = serviceQuantities(p).filter((x) => x.item === 'pipe');
    expect(pipes).toMatchObject([
      { item: 'pipe', medium: 'cold', kind: 'pipe', sizes: [25], angle: null, qty: 4 },
    ]);
  });

  it('trasa bez média a změna profese', () => {
    const id = pipe('water', null, 25, 100, [
      [0, 0],
      [1000, 0],
    ]);
    expect(codes()).toEqual(['noMedium']);
    run(setRouteDiscipline({ id, medium: 'cold' }));
    expect(() => run(setRouteDiscipline({ id, medium: 'supplyAir' }))).toThrow('Médium');
    run(setRouteDiscipline({ id, discipline: 'ventilation' }));
    expect(p.routes[id]!.medium).toBeUndefined();
  });
});

describe('závlaha', () => {
  it('dvě zóny: průtok, dostupnost a výkaz materiálu', () => {
    pipe('water', 'cold', 32, 0, [
      [0, 0],
      [1000, 0],
      [2000, 0],
    ]);
    pipe('water', 'irrigation', 25, -300, [
      [1000, 100],
      [1000, 5000],
      [4000, 5000],
    ]);
    pipe('water', 'irrigation', 25, -300, [
      [2000, 100],
      [2000, 3000],
    ]);
    unit('waterInlet', [0, 0], { cold: [30, 0] });
    const a = unit('irrigationValve', [1000, 50], {}, 'Trávník');
    unit('irrigationValve', [2000, 50], {}, 'Záhony');
    unit('sprinkler', [1000, 5000], { irrigation: [12, 0] });
    unit('sprinkler', [4000, 5000], { irrigation: [12, 0] });
    unit('dripLine', [2000, 3000], { irrigation: [5, 0] });
    expect(irrigationZones(p).map((z) => [z.name, z.emitters, z.flow, z.available])).toEqual([
      ['Trávník', 2, 24, 30],
      ['Záhony', 1, 5, 30],
    ]);
    expect(codes()).toEqual([]);
    const irrigation = serviceQuantities(p).filter((x) => x.medium === 'irrigation');
    // 4,9 + 3 + 2,9 m, přípojky 2 × 50 mm k ventilům a 3 × 300 mm k postřikovačům
    expect(irrigation.find((x) => x.item === 'pipe')!.qty).toBeCloseTo(11.8, 6);

    const inlet = Object.values(p.units).find((u) => u.kind === 'waterInlet')!;
    run(
      saveUnit({
        id: inlet.id,
        floorId,
        x: 0,
        y: 0,
        kind: 'waterInlet',
        name: '',
        ports: [{ medium: 'cold', flow: 20, zMm: 0 }],
      }),
    );
    expect(serviceReport(p).issues).toMatchObject([
      { code: 'zoneFlow', unitId: a, value: 24, limit: 20 },
    ]);
  });
});

it('ventil drží vazbu na ovládající prvek, dokud prvek a podlaží existují', () => {
  run(
    placeDevice({
      floorId,
      catalogCode: 'KNX-SA',
      mounting: 'ceiling',
      heightMm: null,
      placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
    }),
  );
  const [deviceId] = Object.keys(p.devices) as [Id];
  const id = unit('irrigationValve', [0, 0]);
  const valve = { id, floorId, x: 0, y: 0, kind: 'irrigationValve' as const, name: 'Trávník' };
  run(saveUnit({ ...valve, controlDeviceId: deviceId }));
  // běžná úprava vazbu nezruší
  run(saveUnit({ ...valve, x: 100 }));
  expect(irrigationZones(p)[0]!.controlDeviceId).toBe(deviceId);
  run(removeDevice({ id: deviceId }));
  expect(irrigationZones(p)[0]!.controlDeviceId).toBeNull();
  run(removeFloor({ id: floorId }));
  expect(p.units).toEqual({});
});

it('zařízení: špatné přípojky, zámek a odebrání', () => {
  const id = unit('wc', [0, 0]);
  const data = { id, floorId, x: 0, y: 0, kind: 'wc' as const, name: '' };
  expect(() => run(saveUnit({ ...data, ports: [] }))).toThrow('Přípojky');
  expect(() => run(saveUnit({ ...data, controlDeviceId: id }))).toThrow('ventilu');
  const locked = { ...p, units: { [id]: { ...p.units[id]!, locked: true } } };
  expect(() => execute(locked, saveUnit(data), { ids, actor: 'user' })).toThrow('zamčené');
  run(removeUnit({ id }));
  expect(p.units).toEqual({});
});
