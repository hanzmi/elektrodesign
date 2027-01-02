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
import { bendZeta, changeZeta, teeZeta } from './pipe-fittings';
import { frictionFactor, lossPerMetre, pipeSizing, velocityIn } from './sizing';
import { emptyPorts, removeUnit, saveUnit, setServiceSettings } from './units';
import { waterDensity } from './water';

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

describe('tření v potrubí', () => {
  it('součinitel tření souhlasí s Moodyho diagramem', () => {
    expect(frictionFactor(1000, 0)).toBeCloseTo(0.064, 6);
    expect(frictionFactor(1e5, 0)).toBeCloseTo(0.018, 4);
    expect(frictionFactor(1e5, 0.001)).toBeCloseTo(0.0222, 4);
    expect(frictionFactor(1e6, 0.01)).toBeCloseTo(0.038, 3);
  });
  it('ztráta v plastové trubce 0,5 l/s je blízko tabulce ČVUT', () => {
    // vnitřní průměr → kPa/m
    for (const [bore, kPa] of [
      [16.6, 4.13],
      [21.2, 1.26],
      [26.6, 0.43],
      [33.2, 0.15],
    ] as const)
      expect(Math.abs(lossPerMetre('cold', 30, bore, 0.01) / 1000 / kPa - 1)).toBeLessThan(0.12);
  });
});

describe('dimenzování', () => {
  const sizes = [
    { outerMm: 25, boreMm: 20 },
    { outerMm: 16, boreMm: 12 },
    { outerMm: 20, boreMm: 16 },
  ];
  const water = { maxMs: 1.5, roughnessMm: 0.01, localFactor: 1.5, sizes };
  function taps() {
    const main = pipe('water', 'cold', 25, 100, [
      [0, 0],
      [1000, 0],
    ]);
    const a = pipe('water', 'cold', 20, 100, [
      [1000, 0],
      [5000, 0],
    ]);
    const b = pipe('water', 'cold', 20, 100, [
      [1000, 0],
      [1000, 3000],
    ]);
    const inlet = unit('waterInlet', [0, 0], { cold: [0, 100] });
    const far = unit('tap', [5000, 0], { cold: [12, 1100] });
    unit('tap', [1000, 3000], { cold: [9, 100] });
    return { main, a, b, inlet, far };
  }

  it('souběh vody zmenší výpočtový průtok, součet zůstane', () => {
    const { main } = taps();
    const edge = () => serviceReport(p).edges.find((e) => e.routeId === main)!;
    expect(edge()).toMatchObject({ flow: 21, design: 21 });
    run(setServiceSettings({ waterDemand: 'root' }));
    // √(12² + 9²) = 15
    expect(edge()).toMatchObject({ flow: 21, design: 15 });
  });

  it('závlaha se souběhem nezmenší a přičte se celá', () => {
    pipe('water', 'cold', 32, 0, [
      [0, 0],
      [1000, 0],
      [2000, 0],
    ]);
    pipe('water', 'irrigation', 25, -300, [
      [1000, 100],
      [1000, 5000],
    ]);
    unit('waterInlet', [0, 0]);
    unit('irrigationValve', [1000, 50]);
    unit('sprinkler', [1000, 5000], { irrigation: [10, 0] });
    unit('tap', [2000, 0], { cold: [12, 0] });
    run(setServiceSettings({ waterDemand: 'root' }));
    const { edges } = serviceReport(p);
    expect(edges.find((e) => e.medium === 'irrigation')!.design).toBe(10);
    expect(Math.max(...edges.map((e) => e.design!))).toBe(22);
  });

  it('kanalizace se souběhem ani rychlostí vody neřídí', () => {
    pipe(
      'waste',
      null,
      110,
      0,
      [
        [0, 0],
        [2000, 0],
        [5000, 0],
      ],
      20,
    );
    unit('sewerOutlet', [0, 0]);
    unit('floorDrain', [2000, 0], { sewage: [30, 0] });
    unit('floorDrain', [5000, 0], { sewage: [40, 0] });
    run(setServiceSettings({ waterDemand: 'root', sizing: { water } }));
    const r = serviceReport(p);
    expect(Math.max(...r.edges.map((e) => e.design!))).toBe(70);
    expect(r.issues.map((x) => x.code)).not.toContain('highVelocity');
    expect(pipeSizing(p, r).routes).toEqual([]);
  });

  it('bez podkladů nic nenavrhne a řekne, co chybí', () => {
    taps();
    const r = pipeSizing(p);
    expect(r.routes.map((x) => x.state)).toEqual(['noInput', 'noInput', 'noInput']);
    expect(r.routes.every((x) => x.proposed === null)).toBe(true);
    expect(r.paths[0]!.pipePa).toBeNull();
    expect([...r.paths[0]!.missing].sort()).toEqual(
      ['bore', 'localFactor', 'outlet', 'roughnessMm', 'supply'].sort(),
    );
  });

  it('navrhne nejmenší trubku pod zadanou rychlostí a porovná ji se současnou', () => {
    const { main, a, b } = taps();
    run(setServiceSettings({ sizing: { water } }));
    const at = (id: Id) => pipeSizing(p).routes.find((x) => x.routeId === id)!;
    // 21 l/min: ⌀ 16 → 1,74 m/s, ⌀ 20 → 1,11 m/s; 12 l/min: ⌀ 12 → 1,77, ⌀ 16 → 0,99
    expect(at(main)).toMatchObject({ design: 21, state: 'missing', proposed: { outerMm: 25 } });
    expect(at(a).proposed).toEqual({ outerMm: 20, boreMm: 16 });
    expect(at(b).proposed).toEqual({ outerMm: 16, boreMm: 12 });
    run(setRouteDiscipline({ id: a, boreMm: 12 }));
    expect(at(a).state).toBe('small');
    expect(serviceReport(p).issues.map((x) => x.code)).toContain('highVelocity');
    run(setRouteDiscipline({ id: a, boreMm: 20 }));
    expect(at(a).state).toBe('larger');
    run(setRouteDiscipline({ id: a, boreMm: 16 }));
    expect(at(a).state).toBe('ok');
    run(setServiceSettings({ sizing: { water: { ...water, maxMs: 0.1 } } }));
    expect(at(a)).toMatchObject({ state: 'tooBig', proposed: null });
  });

  it('přebytek tlaku vody odečte výtok, výšku a ztrátu celé cesty', () => {
    const { main, a, inlet, far } = taps();
    run(setServiceSettings({ sizing: { water: { ...water, supply: 300, outlet: 100 } } }));
    run(setRouteDiscipline({ id: main, boreMm: 20 }));
    run(setRouteDiscipline({ id: a, boreMm: 16 }));
    const path = pipeSizing(p).paths.find((x) => x.unitId === far)!;
    // 1 m hlavní, 4 m větev a 1 m stoupání k baterii
    const pa = 1.5 * (lossPerMetre('cold', 21, 20, 0.01) + 5 * lossPerMetre('cold', 12, 16, 0.01));
    expect(path).toMatchObject({ rootId: inlet, lengthMm: 6000, missing: [] });
    expect(path.pipePa).toBeCloseTo(pa, 6);
    expect(path.heightPa).toBeCloseTo(9807, -1);
    expect(path.sparePa).toBeCloseTo(200_000 - path.heightPa - pa, 6);
  });

  it('teplá voda počítá i studenou cestu k ohřívači a jeho ztrátu', () => {
    pipe(
      'water',
      'cold',
      25,
      0,
      [
        [0, 0],
        [2000, 0],
      ],
      20,
    );
    pipe(
      'water',
      'hot',
      20,
      0,
      [
        [2000, 100],
        [2000, 3100],
      ],
      16,
    );
    const inlet = unit('waterInlet', [0, 0]);
    unit('waterHeater', [2000, 50]);
    const basin = unit('washbasin', [2000, 3100], { hot: [6, 0] });
    const at = () => pipeSizing(p).paths.find((x) => x.unitId === basin && x.medium === 'hot')!;
    run(setServiceSettings({ sizing: { water: { ...water, supply: 300, outlet: 100 } } }));
    expect(at()).toMatchObject({ rootId: inlet, sparePa: null, missing: ['device'] });
    run(
      setServiceSettings({ sizing: { water: { ...water, supply: 300, outlet: 100, device: 20 } } }),
    );
    const pa =
      1.5 * (2.05 * lossPerMetre('cold', 6, 20, 0.01) + 3.05 * lossPerMetre('hot', 6, 16, 0.01));
    expect(at().lengthMm).toBeCloseTo(5100, 6);
    expect(at().pipePa).toBeCloseTo(pa, 6);
    expect(at().sparePa).toBeCloseTo(180_000 - pa, 6);
  });

  it('vzduch: škrcení kratší větve, ztráta ventilátoru a mřížka s průtokem jednotky', () => {
    const v = (medium: PipeMedium, points: Pt[], bore: number) =>
      pipe('ventilation', medium, bore, 2400, points, bore);
    v(
      'supplyAir',
      [
        [0, 0],
        [1000, 0],
        [9000, 0],
      ],
      125,
    );
    v(
      'supplyAir',
      [
        [1000, 0],
        [1000, 2000],
      ],
      100,
    );
    const outside = v(
      'outdoorAir',
      [
        [0, 0],
        [0, -5000],
      ],
      160,
    );
    const ahu = unit('ahu', [0, 0], { supplyAir: [150, 2400] });
    const far = unit('supplyVent', [9000, 0], { supplyAir: [60, 2400] });
    const near = unit('supplyVent', [1000, 2000], { supplyAir: [30, 2400] });
    unit('outdoorGrille', [0, -5000]);
    run(
      setServiceSettings({
        sizing: { air: { maxMs: 3, roughnessMm: 0.1, localFactor: 2, supply: 100, outlet: 30 } },
      }),
    );
    const report = serviceReport(p);
    expect(report.edges.find((e) => e.routeId === outside)!.flow).toBe(90);
    const { paths, fans } = pipeSizing(p, report);
    const r = (q: number, d: number) => lossPerMetre('supplyAir', q, d, 0.1) * 2;
    const long = r(90, 125) + 8 * r(60, 125);
    const short = r(90, 125) + 2 * r(30, 100);
    expect(paths.find((x) => x.unitId === far)!.throttlePa).toBeCloseTo(0, 9);
    expect(paths.find((x) => x.unitId === near)!.throttlePa).toBeCloseTo(long - short, 9);
    const loss = long + 5 * r(90, 160) + 30;
    expect(fans).toHaveLength(1);
    expect(fans[0]).toMatchObject({ unitId: ahu, side: 'supply', noOutside: false });
    expect(fans[0]!.lossPa).toBeCloseTo(loss, 9);
    expect(fans[0]!.sparePa).toBeCloseTo(100 - loss, 9);
  });

  describe('místní odpory z tvarovek', () => {
    const fittings = {
      ...water,
      local: 'fittings',
      bendRatio: 1,
      supply: 300,
      outlet: 100,
    } as const;
    const dyn = (q: number, bore: number) =>
      (waterDensity(10) * velocityIn('cold', q, bore) ** 2) / 2;
    /** Součinitel tření zpět ze ztráty na metr. */
    const f = (q: number, bore: number) =>
      (lossPerMetre('cold', q, bore, 0.01) * bore) / 1000 / dyn(q, bore);
    function sized() {
      const t = taps();
      for (const [id, boreMm] of [
        [t.main, 20],
        [t.a, 16],
        [t.b, 12],
      ] as const)
        run(setRouteDiscipline({ id, boreMm }));
      return t;
    }
    const at = (id: Id) => pipeSizing(p).paths.find((x) => x.unitId === id)!;

    it('přímý směr, zúžení a koleno k baterii; násobek se nepoužije', () => {
      const { far } = sized();
      run(setServiceSettings({ sizing: { water: fittings } }));
      const own = {
        run: Math.max(0, teeZeta('split', 'run', 9 / 21, 12 / 20, 90)) * dyn(21, 20),
        reducer: changeZeta(20, 16) * dyn(12, 16),
        elbow: bendZeta(90, 1, f(12, 16)) * dyn(12, 16),
      };
      const friction = lossPerMetre('cold', 21, 20, 0.01) + 5 * lossPerMetre('cold', 12, 16, 0.01);
      const path = at(far);
      expect(path.missing).toEqual([]);
      expect(path.local.map((x) => [x.kind, x.count]).sort()).toEqual([
        ['elbow', 1],
        ['reducer', 1],
        ['run', 1],
      ]);
      for (const x of path.local) expect(x.pa).toBeCloseTo(own[x.kind as keyof typeof own], 6);
      const local = own.run + own.reducer + own.elbow;
      expect(path.localPa).toBeCloseTo(local, 6);
      expect(path.pipePa).toBeCloseTo(friction + local, 6);
      expect(path.sparePa).toBeCloseTo(200_000 - path.heightPa - friction - local, 6);
    });

    it('odbočka se počítá k rychlosti před rozdělením', () => {
      const { far } = sized();
      run(setServiceSettings({ sizing: { water: fittings } }));
      const near = Object.values(p.units).find((u) => u.kind === 'tap' && u.id !== far)!.id;
      const { local } = at(near);
      expect(local).toHaveLength(1);
      expect(local[0]).toMatchObject({ kind: 'branch', count: 1 });
      expect(local[0]!.pa).toBeCloseTo(
        teeZeta('split', 'branch', 9 / 21, 12 / 20, 90) * dyn(21, 20),
        6,
      );
    });

    it('bez poloměru kolena ztrátu neukáže a řekne to, násobek rozepíše souhrnně', () => {
      const { far } = sized();
      run(setServiceSettings({ sizing: { water: { ...fittings, bendRatio: undefined } } }));
      expect(at(far)).toMatchObject({ pipePa: null, localPa: null, local: [], sparePa: null });
      expect(at(far).missing).toEqual(['bendRatio']);
      run(setServiceSettings({ sizing: { water } }));
      expect(at(far).localPa).toBeCloseTo(at(far).pipePa! / 3, 6);
      expect(at(far).local).toEqual([]);
    });

    it('odtah proudy spojuje, přívod rozděluje', () => {
      const layout = (medium: PipeMedium, x: number, y: number) => {
        pipe(
          'ventilation',
          medium,
          125,
          2400,
          [
            [x, y],
            [x + 1000, y],
            [x + 5000, y],
          ],
          125,
        );
        pipe(
          'ventilation',
          medium,
          100,
          2400,
          [
            [x + 1000, y],
            [x + 1000, y + 2000],
          ],
          100,
        );
      };
      layout('extractAir', 0, 0);
      layout('supplyAir', 0, 9000);
      unit('ahu', [0, 0], { extractAir: [150, 2400] });
      unit('ahu', [0, 9000], { supplyAir: [150, 2400] });
      unit('extractVent', [5000, 0], { extractAir: [60, 2400] });
      const out = unit('extractVent', [1000, 2000], { extractAir: [30, 2400] });
      unit('supplyVent', [5000, 9000], { supplyAir: [60, 2400] });
      const into = unit('supplyVent', [1000, 11000], { supplyAir: [30, 2400] });
      run(
        setServiceSettings({
          sizing: { air: { roughnessMm: 0.1, local: 'fittings', bendRatio: 1, outlet: 0 } },
        }),
      );
      const pa = (1.2 * velocityIn('supplyAir', 90, 125) ** 2) / 2;
      for (const [id, way] of [
        [out, 'merge'],
        [into, 'split'],
      ] as const) {
        const { local } = at(id);
        expect(local.map((x) => x.kind)).toEqual(['branch']);
        expect(local[0]!.pa).toBeCloseTo(
          Math.max(0, teeZeta(way, 'branch', 1 / 3, 0.8, 90)) * pa,
          6,
        );
      }
    });

    it('úhel kolena a souběh odběrů vstoupí do výpočtu', () => {
      pipe(
        'water',
        'cold',
        20,
        0,
        [
          [0, 0],
          [1000, 0],
          [2000, 1000],
        ],
        16,
      );
      unit('waterInlet', [0, 0]);
      const end = unit('tap', [2000, 1000], { cold: [12, 0] });
      run(setServiceSettings({ waterDemand: 'root', sizing: { water: fittings } }));
      expect(at(end).local[0]!.pa).toBeCloseTo(bendZeta(45, 1, f(12, 16)) * dyn(12, 16), 6);
    });
  });

  it('nastavení mění jen poslané položky a odmítne nesmysl', () => {
    run(setServiceSettings({ minSlopePct: 2 }));
    run(setServiceSettings({ sizing: { water, air: { maxMs: 3 } } }));
    run(setServiceSettings({ sizing: { air: null }, waterDemand: 'root' }));
    expect(p.serviceSettings).toEqual({ minSlopePct: 2, waterDemand: 'root', sizing: { water } });
    run(setServiceSettings({ sizing: { water: null }, waterDemand: null, minSlopePct: null }));
    expect(p.serviceSettings).toEqual({});
    expect(() =>
      run(setServiceSettings({ sizing: { water: { sizes: [{ outerMm: 10, boreMm: 12 }] } } })),
    ).toThrow('Vnitřní');
    expect(() => run(setServiceSettings({ sizing: { air: { localFactor: 0.5 } } }))).toThrow();
  });

  it('trasa se zamčeným úsekem je označená', () => {
    const { a } = taps();
    const edge = Object.values(p.routeEdges).find((e) => e.routeId === a)!;
    p = { ...p, routeEdges: { ...p.routeEdges, [edge.id]: { ...edge, locked: true } } };
    expect(
      pipeSizing(p)
        .routes.filter((x) => x.locked)
        .map((x) => x.routeId),
    ).toEqual([a]);
  });
});
