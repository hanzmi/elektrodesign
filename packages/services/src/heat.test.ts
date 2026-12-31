import {
  type Command,
  type HeatSettings,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { addOpening, addRoom, addWalls } from '@ed/geometry';
import { beforeEach, describe, expect, it } from 'vitest';
import { floorHeating, pipeDropKpa, proposeFloorHeating } from './floor-heating';
import { heatLoss, setHeat, setRoomHeat } from './heat-loss';
import { heatSource, sourceCapacity } from './heat-source';
import { serviceQuantities } from './network';
import { proposeRadiators, radiatorOutput, radiatorReport } from './radiators';
import { saveUnit } from './units';
import { waterDensity } from './water';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
let floorId: Id;
let left: Id;
let right: Id;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const settings: HeatSettings = {
  outdoorC: -12,
  surfaces: {
    'wall:exterior:200': { u: 0.2, source: 'projekt' },
    'wall:partition:200': { u: 2, source: 'projekt' },
    'opening:window': { u: 1, source: 'výrobce' },
  },
  floor: {
    supplyC: 35,
    returnC: 30,
    outerMm: 16,
    boreMm: 12,
    maxLoopM: 80,
    output: [
      { spacingMm: 100, wPerM2: 60 },
      { spacingMm: 200, wPerM2: 42 },
    ],
    source: 'tabulka výrobce',
  },
};
const wall = (points: [number, number][], type: 'exterior' | 'partition', closed = false) =>
  run(
    addWalls({
      floorId,
      points: points.map(([x, y]) => ({ x, y })),
      closed,
      thicknessMm: 200,
      type,
    }),
  );
const room = (x: number, number: string) => {
  const known = new Set(Object.keys(p.rooms));
  run(
    addRoom({
      floorId,
      number,
      name: number,
      type: 'room',
      boundary: { kind: 'auto', seed: { x, y: 2000 } },
    }),
  );
  return Object.keys(p.rooms).find((x) => !known.has(x)) as Id;
};
const of = (id: Id) => heatLoss(p).rooms.find((r) => r.roomId === id)!;
const codes = () =>
  heatLoss(p)
    .issues.map((x) => x.code + (x.key ? ' ' + x.key : ''))
    .sort();

/** Dvě místnosti 3,8 × 3,8 m, výška 2,6 m, okno 1,5 × 1,2 m v levé. */
beforeEach(() => {
  ids = createSeededIdGenerator(11);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: '1.NP', elevationMm: 0, clearHeightMm: 2600 }));
  floorId = p.floorOrder[0]!;
  wall(
    [
      [0, 0],
      [8000, 0],
      [8000, 4000],
      [0, 4000],
    ],
    'exterior',
    true,
  );
  wall(
    [
      [4000, 0],
      [4000, 4000],
    ],
    'partition',
  );
  const side = Object.values(p.walls).find((w) => {
    const [a, b] = [p.wallNodes[w.startNode]!, p.wallNodes[w.endNode]!];
    return a.x === 0 && b.x === 0;
  })!;
  run(
    addOpening({
      wallId: side.id,
      kind: 'window',
      offsetMm: 2000,
      widthMm: 1500,
      heightMm: 1200,
      sillMm: 900,
    }),
  );
  left = room(2000, '101');
  right = room(6000, '102');
  run(
    setHeat({
      heat: {
        ...settings,
        surfaces: {
          ...settings.surfaces,
          [`floor:${floorId}`]: { u: 0.25, otherC: 10, source: 'projekt' },
          [`ceiling:${floorId}`]: { u: 0.15, source: 'projekt' },
        },
      },
    }),
  );
  run(setRoomHeat({ id: left, heat: { tempC: 20, airM3h: 30 } }));
  run(setRoomHeat({ id: right, heat: { tempC: 24, airM3h: 0 } }));
});

describe('tepelné ztráty', () => {
  it('souhlasí s ručním výpočtem po plochách', () => {
    const r = of(left);
    expect(r.areaM2).toBeCloseTo(14.44, 6);
    const rows = Object.fromEntries(r.surfaces.map((s) => [s.key.split(':', 2).join(':'), s]));
    expect(rows['wall:exterior']!.areaM2).toBeCloseTo(3 * 3.8 * 2.6 - 1.8, 6);
    expect(rows['wall:exterior']!.watts).toBeCloseTo(178.176, 6);
    expect(rows['opening:window']!.watts).toBeCloseTo(57.6, 6);
    // teplejší soused místnost ohřívá
    expect(rows['wall:partition']!).toMatchObject({ toRoomId: right, otherC: 24 });
    expect(rows['wall:partition']!.watts).toBeCloseTo(-79.04, 6);
    expect(rows[`floor:${floorId}`]!.watts).toBeCloseTo(36.1, 6);
    expect(rows[`ceiling:${floorId}`]!.watts).toBeCloseTo(69.312, 6);
    expect(r.transmissionW).toBeCloseTo(262.148, 6);
    // 0,335 Wh/m³K × 30 m³/h × 32 K
    expect(r.ventilationW).toBeCloseTo(321.6, 6);
    expect(r.totalW).toBeCloseTo(583.748, 6);
    expect(codes()).toEqual([]);
    // co jedna místnost ztratí příčkou, druhá získá
    const back = of(right).surfaces.find((s) => s.toRoomId === left)!;
    expect(back.watts).toBeCloseTo(79.04, 6);
  });

  it('přirážka na tepelné mosty jen na obálku a rekuperace jen na přívod z jednotky', () => {
    run(setHeat({ heat: { ...p.heat!, bridgeU: 0.05, recoveryPct: 80 } }));
    const r = of(left);
    const envelope = r.surfaces.filter((s) => !s.toRoomId);
    const extra = envelope.reduce((s, x) => s + x.areaM2 * 0.05 * (20 - x.otherC!), 0);
    expect(r.transmissionW).toBeCloseTo(262.148 + extra, 6);
    run(
      saveUnit({
        floorId,
        x: 2000,
        y: 2000,
        kind: 'supplyVent',
        name: '',
        ports: [{ medium: 'supplyAir', flow: 50, zMm: null }],
      }),
    );
    expect(of(left).ventilationW).toBeCloseTo(0.335 * (30 + 50 * 0.2) * 32, 6);
  });

  it('chybějící vstupy se ohlásí a výsledek zůstane neznámý', () => {
    run(setHeat({ heat: null }));
    expect(of(left).totalW).toBeNull();
    expect(codes()).toEqual([
      `noOutdoor`,
      `noU ceiling:${floorId}`,
      `noU floor:${floorId}`,
      'noU opening:window',
      'noU wall:exterior:200',
      'noU wall:partition:200',
    ]);
    run(setRoomHeat({ id: left, heat: null }));
    expect(codes()).toEqual(expect.arrayContaining(['noAir', 'noTemp']));
  });

  it('obrys bez stěny a neplatné vstupy', () => {
    const boundary = {
      kind: 'manual' as const,
      polygon: [
        { x: 20000, y: 0 },
        { x: 21000, y: 0 },
        { x: 21000, y: 1000 },
      ],
    };
    run(addRoom({ floorId, number: 'X', name: 'X', type: 'room', boundary }));
    expect(codes()).toContain('noWall');
    expect(() => run(setHeat({ heat: { floor: { supplyC: 30, returnC: 35 } } }))).toThrow('Přívod');
    expect(() => run(setHeat({ heat: { outdoorC: 100 } }))).toThrow('vstupy');
    const floor = { manifoldId: left, spacingMm: 100 };
    expect(() => run(setRoomHeat({ id: left, heat: { floor } }))).toThrow('Rozdělovač');
  });
});

describe('podlahové vytápění', () => {
  const manifold = () => {
    run(saveUnit({ floorId, x: 100, y: 2000, kind: 'manifold', name: 'R1' }));
    return Object.keys(p.units)[0] as Id;
  };

  it('tlaková ztráta: laminární proudění podle Hagen-Poiseuille', () => {
    // 32 μ L Q / … = 128 μ L Q / (π d⁴)
    const t = 32.5;
    const mu = 2.414e-5 * 10 ** (247.8 / (t + 273.15 - 140));
    const q = 0.5 / 60000;
    expect(pipeDropKpa(80, 12, 0.5, t)).toBeCloseTo(
      (128 * mu * 80 * q) / (Math.PI * 0.012 ** 4) / 1000,
      6,
    );
    expect(waterDensity(4)).toBeCloseTo(1000, 1);
    // tabulková hustota vody při 40 °C je 992,2 kg/m³
    expect(waterDensity(40)).toBeCloseTo(992.2, 0);
    expect(pipeDropKpa(80, 12, 0, t)).toBe(0);
  });

  it('okruhy: délka, počet, průtok a vyvážení rozdělovače', () => {
    const manifoldId = manifold();
    const floor = { manifoldId, spacingMm: 100, leadM: 5 };
    run(setRoomHeat({ id: left, heat: { tempC: 20, airM3h: 30, floor } }));
    run(
      setRoomHeat({
        id: right,
        heat: { tempC: 24, airM3h: 0, floor: { manifoldId, spacingMm: 200, leadM: 12 } },
      }),
    );
    const { loops, manifolds, rooms } = floorHeating(p);
    // 14,44 m² po 100 mm = 144,4 m → dva okruhy po 72,2 + 5 m
    const a = loops.filter((l) => l.roomId === left);
    expect(a.map((l) => l.lengthM)).toEqual([expect.closeTo(77.2, 6), expect.closeTo(77.2, 6)]);
    // 291,874 W / (4186 × 5 K) = 0,013945 kg/s
    expect(a[0]!.flowLMin).toBeCloseTo((0.0139453 * 60000) / waterDensity(32.5), 3);
    // 72,2 + 12 m by se do 80 m nevešlo → dva okruhy po 36,1 + 12 m
    const b = loops.filter((l) => l.roomId === right);
    expect(b.map((l) => l.lengthM)).toEqual([expect.closeTo(48.1, 6), expect.closeTo(48.1, 6)]);
    expect(rooms.flatMap((r) => r.issues)).toEqual([]);
    expect(manifolds).toMatchObject([{ unitId: manifoldId, loops: loops.length }]);
    for (const l of loops) expect(l.dropKpa + l.throttleKpa).toBeCloseTo(manifolds[0]!.dropKpa, 9);
    expect(Math.min(...loops.map((l) => l.throttleKpa))).toBe(0);
  });

  it('nedostatečný výkon, neznámá rozteč a dlouhý přívod', () => {
    const manifoldId = manifold();
    const set = (floor: object, airM3h = 60) => {
      run(
        setRoomHeat({
          id: left,
          heat: { tempC: 20, airM3h, floor: { manifoldId, spacingMm: 200, ...floor } },
        }),
      );
      return floorHeating(p).rooms[0]!.issues;
    };
    expect(set({})).toEqual(['lowOutput']);
    expect(set({ spacingMm: 150 })).toEqual(['noOutput']);
    expect(set({ spacingMm: 100, leadM: 90 }, 0)).toContain('leadTooLong');
  });

  it('návrh vezme nejřidší dostatečnou rozteč a ruční zadání nemění', () => {
    expect(proposeFloorHeating(p)).toEqual([]);
    const manifoldId = manifold();
    // vlevo 583,7 / 14,44 = 40,4 W/m² → 200 mm
    expect(proposeFloorHeating(p, [left])).toEqual([
      { id: left, heat: { tempC: 20, airM3h: 30, floor: { manifoldId, spacingMm: 200 } } },
    ]);
    run(setRoomHeat({ id: left, heat: { tempC: 20, airM3h: 40 } }));
    expect(proposeFloorHeating(p, [left])[0]!.heat.floor!.spacingMm).toBe(100);
    const floor = { manifoldId, spacingMm: 100 };
    run(setRoomHeat({ id: left, heat: { tempC: 20, airM3h: 30, floor } }));
    expect(proposeFloorHeating(p).map((x) => x.id)).toEqual([right]);
    p = { ...p, rooms: { ...p.rooms, [right]: { ...p.rooms[right]!, locked: true } } };
    expect(proposeFloorHeating(p)).toEqual([]);
  });
});

describe('radiátory', () => {
  const rated = { ratedSupplyC: 75, ratedReturnC: 65, ratedRoomC: 20 };
  const types = [
    { name: '22/600/1000', watts: 1600, exponent: 1.3 },
    { name: '11/600/600', watts: 600, exponent: 1.3 },
    { name: '21/600/800', watts: 1100, exponent: 1.3 },
  ];
  const set = (c: object = {}) =>
    run(
      setHeat({
        heat: { ...p.heat, radiators: { supplyC: 55, returnC: 45, ...rated, types, ...c } },
      }),
    );
  const radiator = (x: number, type?: string) => {
    const known = new Set(Object.keys(p.units));
    run(saveUnit({ floorId, x, y: 300, kind: 'radiator', name: '', radiator: type }));
    return Object.keys(p.units).find((k) => !known.has(k)) as Id;
  };
  const at = (id: Id) => radiatorReport(p).rows.find((r) => r.unitId === id)!;

  it('přepočet výkonu: aritmetický a při velkém ochlazení logaritmický rozdíl', () => {
    const type = { watts: 1000, exponent: 1.3 };
    expect(radiatorOutput(type, { ...rated, supplyC: 75, returnC: 65 }, 20)).toBeCloseTo(1000, 9);
    // 30 K proti 50 K
    expect(radiatorOutput(type, { ...rated, supplyC: 55, returnC: 45 }, 20)).toBeCloseTo(514.8, 1);
    // 45/35/20: podíl 0,6 → 19,576 K proti 49,833 K
    expect(radiatorOutput(type, { ...rated, supplyC: 45, returnC: 35 }, 20)).toBeCloseTo(296.8, 1);
    expect(radiatorOutput(type, { ...rated, supplyC: 30, returnC: 20 }, 20)).toBe(0);
    expect(radiatorOutput(type, { supplyC: 55, returnC: 45 }, 20)).toBeNull();
  });

  it('pokrytí ztráty místnosti a průtok radiátorem', () => {
    set();
    const id = radiator(1000, '22/600/1000');
    const { rows, rooms } = radiatorReport(p);
    const need = of(left).totalW!;
    const out = 1600 * 0.6 ** 1.3;
    expect(rows).toMatchObject([{ unitId: id, roomId: left, issue: null }]);
    expect(rows[0]!.outputW).toBeCloseTo(out, 6);
    expect(rows[0]!.loadW).toBeCloseTo(need, 6);
    expect(rows[0]!.flowLMin).toBeCloseTo((need / 41860 / waterDensity(50)) * 60000, 6);
    expect(rooms.find((r) => r.roomId === left)!.spareW).toBeCloseTo(out - need, 6);
    expect(serviceQuantities(p)).toMatchObject([{ kind: 'radiator', material: '22/600/1000' }]);
  });

  it('chybějící typ, teploty a místnost se pojmenují', () => {
    set({ ratedRoomC: undefined });
    expect(at(radiator(1000)).issue).toBe('noType');
    expect(at(radiator(1000, 'neznámý')).issue).toBe('noType');
    expect(at(radiator(1000, '11/600/600')).issue).toBe('noInput');
    expect(at(radiator(20000, '11/600/600')).issue).toBe('noRoom');
    expect(radiatorReport(p).rooms.find((r) => r.roomId === left)!.spareW).toBeNull();
  });

  it('návrh vybere nejmenší dostačující typ a zadané ani zamčené nemění', () => {
    set();
    // ztráta 583,7 W: jeden radiátor potřebuje 21/600/800 × 0,515 = 566 W nestačí → 22
    const a = radiator(1000);
    expect(proposeRadiators(p)).toEqual([{ id: a, radiator: '22/600/1000' }]);
    // na dva připadne po 291,9 W, 600 × 0,515 = 308,9 W
    const b = radiator(3000);
    expect(proposeRadiators(p).map((x) => x.radiator)).toEqual(['11/600/600', '11/600/600']);
    const { x, y, kind, name } = p.units[b]!;
    run(saveUnit({ id: b, floorId, x, y, kind, name, radiator: '11/600/600' }));
    // běžná úprava typ nezruší
    run(saveUnit({ id: b, floorId, x: x + 10, y, kind, name }));
    expect(p.units[b]!.radiator).toBe('11/600/600');
    expect(proposeRadiators(p)).toEqual([{ id: a, radiator: '11/600/600' }]);
    p = { ...p, units: { ...p.units, [a]: { ...p.units[a]!, locked: true } } };
    expect(proposeRadiators(p)).toEqual([]);
  });

  it('podlahu do místnosti s radiátorem návrh nepřidá', () => {
    run(saveUnit({ floorId, x: 100, y: 2000, kind: 'manifold', name: 'R1' }));
    expect(proposeFloorHeating(p).map((x) => x.id)).toEqual([left, right]);
    radiator(1000);
    expect(proposeFloorHeating(p).map((x) => x.id)).toEqual([right]);
  });

  it('podlaha s radiátorem jede nejvýš na svůj výkon', () => {
    set();
    run(saveUnit({ floorId, x: 100, y: 2000, kind: 'manifold', name: 'R1' }));
    const manifoldId = Object.keys(p.units)[0] as Id;
    const floor = { manifoldId, spacingMm: 200, areaM2: 10, leadM: 5 };
    run(setRoomHeat({ id: left, heat: { tempC: 20, airM3h: 30, floor } }));
    const watts = () =>
      floorHeating(p)
        .loops.filter((l) => l.roomId === left)
        .reduce((s, l) => s + l.watts, 0);
    const need = of(left).totalW!;
    expect(watts()).toBeCloseTo(need, 6);
    expect(floorHeating(p).rooms[0]!.issues).toEqual(['lowOutput']);
    const id = radiator(1000, '11/600/600');
    // podlaha dá 10 m² × 42 W, zbytek radiátor
    expect(watts()).toBeCloseTo(420, 6);
    expect(floorHeating(p).rooms[0]!.issues).toEqual([]);
    expect(at(id).loadW).toBeCloseTo(need - 420, 6);
  });
});

describe('zdroj tepla', () => {
  const set = (source: object) => run(setHeat({ heat: { ...p.heat, source } }));
  const points = [
    { outdoorC: 7, kw: 1.2 },
    { outdoorC: -15, kw: 0.6 },
  ];
  const load = () => heatLoss(p).rooms.reduce((s, r) => s + r.totalW!, 0) / 1000;

  it('výkon mezi body, stálý výkon kotle a nic mimo rozsah', () => {
    expect(sourceCapacity(points, -4)).toBeCloseTo(0.9, 9);
    expect(sourceCapacity(points, -16)).toBeNull();
    expect(sourceCapacity([{ outdoorC: 0, kw: 5 }], -30)).toBe(5);
    expect(sourceCapacity([], 0)).toBeNull();
  });

  it('bivalence leží na průsečíku výkonu a potřeby', () => {
    set({ points, backupKw: 1 });
    const r = heatSource(p);
    // obě místnosti mají stejný objem, střední teplota je 22 °C
    expect(r.indoorC).toBeCloseTo(22, 9);
    expect(r.loadKw).toBeCloseTo(load(), 9);
    expect(r.capacityKw).toBeCloseTo(0.6 + (3 * 0.6) / 22, 9);
    expect(r.shortKw).toBeCloseTo(load() - r.capacityKw!, 9);
    expect(r.shortKw!).toBeGreaterThan(0);
    expect(r.backupOk).toBe(true);
    const t = r.bivalenceC!;
    expect(sourceCapacity(points, t)).toBeCloseTo((load() * (22 - t)) / 34, 9);
    set({ points: [{ outdoorC: 0, kw: 5 }], backupKw: 1 });
    expect(heatSource(p)).toMatchObject({ shortKw: 0, backupOk: null, bivalenceC: null });
    set({ points: [points[0], { outdoorC: 0, kw: 1 }] });
    expect(heatSource(p)).toMatchObject({ capacityKw: null, shortKw: null });
    expect(heatSource(p).missing).toContain('range');
  });

  it('roční potřeba, spotřeba zdroje, zásobník a akumulace', () => {
    set({
      points: [{ outdoorC: 0, kw: 5 }],
      seasonDays: 220,
      seasonMeanC: 4,
      correction: 0.9,
      seasonFactor: 4,
      waterLitres: 200,
      hotC: 55,
      coldC: 10,
      tankL: 300,
      bufferL: 100,
      bufferK: 5,
    });
    const r = heatSource(p);
    expect(r.missing).toEqual([]);
    const heating = (24 * 220 * load() * 18 * 0.9) / 34;
    // 200 l × 4186 × 45 K = 10,465 kWh za den
    expect(r.heatingKwh).toBeCloseTo(heating, 6);
    expect(r.waterKwh).toBeCloseTo(10.465 * 365, 6);
    expect(r.inputKwh).toBeCloseTo((heating + 10.465 * 365) / 4, 6);
    expect(r.tankHours).toBeCloseTo(15.6975 / 5, 6);
    expect(r.bufferHours).toBeCloseTo(0.581389 / load(), 4);
  });

  it('bez podkladů nic nevymyslí a neplatné zadání odmítne', () => {
    expect(heatSource(p)).toMatchObject({
      capacityKw: null,
      heatingKwh: null,
      inputKwh: null,
      missing: ['points', 'season', 'water', 'factor'],
    });
    expect(() => set({ points: [points[0], points[0]] })).toThrow('jediný výkon');
    expect(() => set({ hotC: 10, coldC: 10 })).toThrow('teplejší');
    run(setRoomHeat({ id: left, heat: null }));
    expect(heatSource(p)).toMatchObject({ loadKw: null });
  });
});
