import {
  applyPatches,
  type Actor,
  type Command,
  type Id,
  type RoomFinish,
  type WallType,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  setRoomFinish,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { placeDevice } from './device-commands';
import { openingViews, buildingScene } from './twin';
import {
  updateOpening,
  removeOpening,
  addOpening,
  addRoom,
  addWalls,
  updateRoom,
  updateWall,
} from './commands';
import { finishQuantities } from './finishes';

let p: ReturnType<typeof createProject>;
let ids: ReturnType<typeof createSeededIdGenerator>;
let floorId: Id;
const run = (c: Command, actor: Actor = 'user') => (p = execute(p, c, { ids, actor }).state);
const wall = (points: [number, number][], type: WallType, closed = false, heightMm = 2600) => {
  const known = new Set(Object.keys(p.walls));
  run(
    addWalls({
      floorId,
      points: points.map(([x, y]) => ({ x, y })),
      closed,
      thicknessMm: 200,
      heightMm,
      type,
    }),
  );
  return Object.keys(p.walls).filter((id) => !known.has(id)) as Id[];
};
const room = (x: number, y = 2000) => {
  const known = new Set(Object.keys(p.rooms));
  run(addRoom({ floorId, boundary: { kind: 'auto', seed: { x, y } } }));
  return Object.keys(p.rooms).find((id) => !known.has(id)) as Id;
};
const finish = (id: Id, value: Parameters<typeof setRoomFinish>[0]['finish']) =>
  run(setRoomFinish({ ids: [id], finish: value }));
const of = (id: Id) => finishQuantities(p).rooms.find((r) => r.roomId === id)!;
const qty = (id: Id) =>
  Object.fromEntries(
    finishQuantities(p)
      .quantities.filter((q) => q.roomId === id)
      .map((q) => [q.slot, Math.round(q.qty * 1000) / 1000]),
  );
const codes = () => finishQuantities(p).issues.map((x) => x.code);

const FULL: RoomFinish = {
  floor: 'Dlažba',
  skirting: 'Sokl',
  wallBase: 'Omítka',
  wallPaint: 'Malba',
  ceilingBase: 'Podhled',
  ceilingPaint: 'Malba',
};

/** Místnost 3,8 × 3,8 m a výšky 2,6 m, zdi 200 mm. Hrubá plocha stěn 4 × 3,8 × 2,6 = 39,52 m². */
let outer: Id[];
let id: Id;
beforeEach(() => {
  ids = createSeededIdGenerator(5);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: '1.NP', elevationMm: 0, clearHeightMm: 2600 }));
  floorId = p.floorOrder[0]!;
  outer = wall(
    [
      [0, 0],
      [4000, 0],
      [4000, 4000],
      [0, 4000],
    ],
    'exterior',
    true,
  );
  id = room(2000);
});
const window = () =>
  run(
    addOpening({
      wallId: outer[0]!,
      kind: 'window',
      offsetMm: 2000,
      widthMm: 1500,
      heightMm: 1200,
      sillMm: 900,
    }),
  );
const door = () =>
  run(
    addOpening({
      wallId: outer[1]!,
      kind: 'door',
      offsetMm: 2000,
      widthMm: 900,
      heightMm: 2000,
      sillMm: 0,
    }),
  );

describe('výměry povrchů', () => {
  it('bez zadané skladby se nic nepočítá ani nehlásí', () => {
    expect(finishQuantities(p)).toMatchObject({ quantities: [], issues: [] });
    expect(of(id).wallM2).toBeCloseTo(39.52, 3);
  });

  it('odečte okno i dveře; sokl jen dveře', () => {
    window();
    door();
    finish(id, FULL);
    expect(qty(id)).toEqual({
      floor: 14.44,
      skirting: 14.3,
      // 39,52 − 1,8 − 1,8
      wallBase: 35.92,
      wallPaint: 35.92,
      ceilingBase: 14.44,
      ceilingPaint: 14.44,
    });
  });

  it('obklad do výšky odečte jen část otvoru v pásu a zmenší malbu', () => {
    window();
    door();
    finish(id, { ...FULL, tile: 'Obklad', tileHeightMm: 1500 });
    // 15,2 × 1,5 − okno 1,5 × 0,6 − dveře 0,9 × 1,5
    expect(qty(id)).toMatchObject({ tile: 20.55, wallBase: 35.92, wallPaint: 15.37 });
  });

  it('obklad bez výšky je přes celou stěnu a malba nezbude', () => {
    finish(id, { ...FULL, tile: 'Obklad' });
    expect(qty(id)).toMatchObject({ tile: 39.52 });
    expect(qty(id)).not.toHaveProperty('wallPaint');
  });

  it('obklad se zadanou délkou je délka × výška bez odečtu otvorů', () => {
    window();
    finish(id, { ...FULL, tile: 'Obklad', tileHeightMm: 600, tileLengthMm: 3000 });
    expect(qty(id)).toMatchObject({ tile: 1.8, wallPaint: 35.92 });
  });

  it('ostění přičte boky a nadpraží otvorů v obvodové stěně, v pásu obkladu k obkladu', () => {
    window();
    finish(id, { ...FULL, revealMm: 200 });
    // (2 × 1,2 + 1,5) × 0,2 = 0,78
    expect(of(id).revealM2).toBeCloseTo(0.78, 6);
    expect(qty(id)).toMatchObject({ wallBase: 38.5, wallPaint: 38.5 });
    finish(id, { tile: 'Obklad', tileHeightMm: 1500 });
    // pás 22,8 − 0,9 + boky 2 × 0,6 × 0,2
    expect(qty(id)).toMatchObject({ tile: 22.14, wallPaint: 16.36 });
  });

  it('změna světlé výšky místnosti změní stěny', () => {
    finish(id, FULL);
    run(updateRoom({ id, clearHeightMm: 2500 }));
    expect(qty(id)).toMatchObject({ wallBase: 38 });
  });
});

describe('sádrokarton a dělené místnosti', () => {
  it('příčka se neomítá, ale maluje, a do výkazu jde jednou bez otvorů', () => {
    const [split] = wall(
      [
        [2000, 0],
        [2000, 4000],
      ],
      'drywall',
    );
    run(
      addOpening({
        wallId: split!,
        kind: 'door',
        offsetMm: 2000,
        widthMm: 900,
        heightMm: 2000,
        sillMm: 0,
      }),
    );
    finish(id, FULL);
    const sizes = qty(id);
    // pravá nebo levá polovina: 1,8 × 3,8 m, příčka 3,8 m s dveřmi
    expect(sizes['wallPaint']).toBeCloseTo(11.2 * 2.6 - 1.8, 3);
    expect(sizes['wallBase']).toBeCloseTo((1.8 + 1.8 + 3.8) * 2.6, 3);
    const walls = finishQuantities(p).drywall;
    expect(walls).toEqual([
      { wallId: split, material: null, thickness: 200, qty: expect.closeTo(4 * 2.6 - 1.8, 6) },
    ]);
  });

  it('příčka s vrstvami dá místo sebe své vrstvy', () => {
    const [split] = wall(
      [
        [2000, 0],
        [2000, 4000],
      ],
      'drywall',
    );
    run(
      updateWall({
        id: split!,
        layers: [
          { material: 'SDK deska', thicknessMm: 12.5 },
          { material: 'Vata', thicknessMm: 175 },
          { material: 'SDK deska', thicknessMm: 12.5 },
        ],
      }),
    );
    expect(finishQuantities(p).drywall.map((w) => [w.material, w.thickness])).toEqual([
      ['SDK deska', 12.5],
      ['Vata', 175],
      ['SDK deska', 12.5],
    ]);
  });

  it('volně stojící stěna uvnitř místnosti se počítá z obou stran do své výšky', () => {
    wall(
      [
        [1500, 2500],
        [2500, 2500],
      ],
      'partition',
      false,
      1000,
    );
    expect(of(id).wallM2).toBeCloseTo(39.52 + 2 * 1 * 1, 3);
    expect(of(id).skirtingM).toBeCloseTo(17.2, 3);
  });
});

describe('neúplné zadání', () => {
  it('hlásí místnost bez obrysu, obrys bez stěny a omítku zadanou dvakrát', () => {
    finish(id, FULL);
    run(
      updateRoom({
        id,
        boundary: {
          kind: 'manual',
          polygon: [
            { x: 100, y: 100 },
            { x: 3900, y: 100 },
            { x: 3900, y: 2000 },
            { x: 100, y: 2000 },
          ],
        },
      }),
    );
    expect(finishQuantities(p).issues).toEqual([
      { code: 'openEdge', roomId: id, lengthMm: expect.closeTo(3800, 0) },
    ]);
    expect(qty(id)['skirting']).toBeCloseTo(3.8 + 1.9 * 2, 3);
    run(
      updateWall({
        id: outer[0]!,
        layers: [
          { material: 'Omítka vápenná', thicknessMm: 15 },
          { material: 'Cihla', thicknessMm: 185 },
        ],
      }),
    );
    expect(codes()).toEqual(['openEdge', 'plasterLayer']);
    run(updateRoom({ id, boundary: { kind: 'auto', seed: { x: 9000, y: 9000 } } }));
    expect(codes()).toEqual(['noOutline']);
    expect(qty(id)).toEqual({});
  });
});

describe('finish.set', () => {
  it('mění jen poslaná pole, null smaže a prázdná skladba zmizí', () => {
    finish(id, { floor: ' Vinyl ', tileHeightMm: 2000 });
    finish(id, { skirting: 'Lišta', tileHeightMm: null });
    expect(p.rooms[id]!.finish).toEqual({ floor: 'Vinyl', skirting: 'Lišta' });
    finish(id, { floor: null, skirting: null });
    expect(p.rooms[id]).not.toHaveProperty('finish');
  });

  it('zamčenou místnost automatika nezmění, ani když je mezi více místnostmi', () => {
    p = structuredClone(p);
    p.rooms[id]!.locked = true;
    expect(() => run(setRoomFinish({ ids: [id], finish: { floor: 'X' } }), 'automation')).toThrow(
      'zamčená',
    );
    run(setRoomFinish({ ids: [id], finish: { floor: 'X' } }));
    expect(p.rooms[id]!.finish).toEqual({ floor: 'X' });
  });

  it('odmítne neplatný rozměr, prázdný název a neznámou místnost', () => {
    expect(() => finish(id, { tileHeightMm: -1 })).toThrow();
    expect(() => finish(id, { floor: '  ' })).toThrow();
    expect(() => finish('nic' as Id, { floor: 'X' })).toThrow();
  });
});
it('A3 – posun okna zachová odpočet a vazby i po vrácení smazání', () => {
  const wallId = outer[0]!;
  run(
    addOpening({
      wallId,
      kind: 'window',
      offsetMm: 1500,
      widthMm: 1200,
      heightMm: 1500,
      sillMm: 900,
    }),
  );
  const win = Object.values(p.openings)[0]!;
  expect(of(id).wallM2).toBeCloseTo(37.72);
  for (const catalogCode of ['GEN-OKNO-KONTAKT', 'GEN-ZAL-MOTOR'])
    run(
      placeDevice({
        floorId,
        catalogCode,
        placement: { kind: 'opening', openingId: win.id, alongMm: 0, side: 'right' },
        mounting: 'wall',
        heightMm: 2000,
      }),
    );
  run(updateOpening({ id: win.id, offsetMm: 1800, sillMm: 800 }));
  expect(of(id).wallM2).toBeCloseTo(37.72);
  expect(openingViews(p)(win.id)).toMatchObject({
    z0: 800,
    z1: 2300,
    deviceIds: Object.keys(p.devices),
  });
  expect(() => run(addOpening({ wallId, kind: 'door', offsetMm: 2100 }))).toThrow(/překrývá/);
  const deleted = execute(p, removeOpening({ id: win.id }), { ids, actor: 'user' });
  expect(Object.values(deleted.state.devices).map((d) => d.placement.kind)).toEqual([
    'wall',
    'wall',
  ]);
  expect(buildingScene(applyPatches(deleted.state, deleted.inversePatches))).toEqual(
    buildingScene(p),
  );
});
it('A3 – opačná stěna a portál až k podlaze', () => {
  run(
    addOpening({ wallId: outer[2]!, kind: 'liftSlide', offsetMm: 2000, widthMm: 3000, sillMm: 0 }),
  );
  const view = openingViews(p)(Object.values(p.openings)[0]!.id)!;
  expect(view.axis.x).toBe(-1);
  expect(view.z0).toBe(0);
  expect(view.parts.some((b) => b.role === 'sill')).toBe(false);
  expect(new Set(view.parts.filter((b) => b.role === 'glass').map((b) => b.v)).size).toBe(2);
  expect(view.parts.every((b) => Math.min(b.width, b.height, b.depth) > 0)).toBe(true);
});
