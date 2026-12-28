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
import { floorHeating, pipeDropKpa, proposeFloorHeating, waterDensity } from './floor-heating';
import { heatLoss, setHeat, setRoomHeat } from './heat-loss';
import { saveUnit } from './units';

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
