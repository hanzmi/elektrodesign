import {
  type Command,
  type Project,
  type Stair,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  removeStair,
  saveStair,
} from '@ed/core';
import { beforeEach, expect, it } from 'vitest';
import { buildingModel } from './building-model';
import { addWalls } from './commands';
import { areaM2 } from './polygon';
import { stairBox, stairIntoRoom, stairTakeoff, stairTurned } from './stairs';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  for (const [name, elevationMm] of [
    ['Přízemí', 0],
    ['Patro', 3000],
  ] as const) {
    run(addFloor({ name, elevationMm, clearHeightMm: 2600 }));
    run(
      addWalls({
        floorId: p.floorOrder.at(-1)!,
        points: [
          { x: 0, y: 0 },
          { x: 8000, y: 0 },
          { x: 8000, y: 6000 },
          { x: 0, y: 6000 },
        ],
        closed: true,
        thicknessMm: 200,
        heightMm: 2600,
        type: 'exterior',
      }),
    );
  }
});
const add = (s: Partial<Stair>) => {
  run(
    saveStair({
      name: 'Schody',
      floorId: p.floorOrder[0]!,
      x: 1000,
      y: 2000,
      flights: [15],
      widthMm: 1000,
      treadMm: 250,
      ...s,
    }),
  );
  return stairTakeoff(p, p.stairs!.at(-1)!);
};

it('přímé: výška stupně z podlaží, beton, povrchy a zábradlí', () => {
  const t = add({ slab: { thicknessMm: 150, concrete: 'C25/30' }, railingSides: 2 });
  expect(t).toMatchObject({ riseMm: 3000, risers: 15, riserMm: 200, ruleMm: 650 });
  expect(t.steps).toHaveLength(14);
  expect(t.steps.at(-1)!.topMm).toBe(2800);
  expect(t.treadM2).toBeCloseTo(3.5, 6);
  expect(t.riserM2).toBeCloseTo(3, 6);
  const slope = Math.hypot(0.25, 0.2);
  expect(t.railingM).toBeCloseTo(14 * slope * 2, 6);
  expect(t.concreteM3).toBeCloseTo(14 * (0.025 + slope * 0.15), 6);
  expect(areaM2(t.outline)).toBeCloseTo(3.5, 6);
});
it.each([
  ['right', 1],
  ['left', -1],
] as const)('lomené se otočí %s a obrys odpovídá stupňům', (turn, sign) => {
  const t = add({ shape: 'quarter', turn, flights: [8, 7] });
  expect(t.steps).toHaveLength(7 + 1 + 6);
  // osa y míří dolů, vpravo ve směru výstupu doprava je dolů
  expect(Math.sign(t.line.at(-1)!.y - 2000)).toBe(sign);
  expect(t.line.at(-1)!.x).toBeCloseTo(1000 + 7 * 250 + 500, 6);
  expect(areaM2(t.outline)).toBeCloseTo(t.treadM2, 6);
  expect(t.treadM2).toBeCloseTo(13 * 0.25 + 1, 6);
  expect(t.steps.map((s) => Math.round(s.topMm / 200))).toEqual(
    Array.from({ length: 14 }, (_, i) => i + 1),
  );
});
it('dvouramenné se vrací vedle prvního ramene', () => {
  const t = add({ shape: 'half', flights: [8, 8], gapMm: 100, landingMm: 1200 });
  expect(t.line.at(-1)!.x).toBeCloseTo(1000, 6);
  expect(t.line.at(-1)!.y).toBeCloseTo(3100, 6);
  expect(stairBox(t.outline)).toMatchObject({ widthMm: 7 * 250 + 1200, heightMm: 2100 });
  expect(() => run(saveStair({ id: t.stair.id, flights: [16] }))).toThrow(/dvě ramena/);
});
it('bez vyššího podlaží chybí výšky, zadaná výška je doplní', () => {
  const t = add({ floorId: p.floorOrder[1]! });
  expect(t).toMatchObject({ riseMm: null, riserMm: null, concreteM3: null, railingM: null });
  run(saveStair({ id: t.stair.id, riseMm: 2700 }));
  expect(stairTakeoff(p, p.stairs![0]!).riserMm).toBe(180);
  run(removeStair({ id: t.stair.id }));
  expect(p.stairs).toBeUndefined();
});
it('v modelu jsou stupně a otvor ve stropní desce', () => {
  const before = buildingModel(p).solids.find((s) => s.kind === 'slab')!;
  expect(before.holes).toEqual([]);
  const t = add({ slab: { thicknessMm: 150, concrete: '' } });
  const { solids } = buildingModel(p);
  const steps = solids.filter((s) => s.kind === 'stair');
  expect(steps).toHaveLength(14);
  expect(steps[0]).toMatchObject({ z0: 0, z1: 200 });
  expect(steps[13]!.z1).toBe(2800);
  expect(solids.find((s) => s.kind === 'slab')!.holes).toEqual([t.outline]);
});
it('otočení nechá střed na místě', () => {
  const t = add({ shape: 'quarter', flights: [8, 7] });
  const center = (s: Stair) => {
    const b = stairBox(stairTakeoff(p, s).outline);
    return [b.x + b.widthMm / 2, b.y + b.heightMm / 2].map(Math.round);
  };
  run(saveStair({ id: t.stair.id, ...stairTurned(p, t.stair) }));
  expect(p.stairs![0]!.rotationDeg).toBe(90);
  expect(center(p.stairs![0]!)).toEqual(center(t.stair));
});
it('vložení do místnosti přisadí schodiště do rohu', () => {
  const t = add({ x: 0, y: 0, rotationDeg: 90 });
  const room = [
    { x: 100, y: 100 },
    { x: 7900, y: 100 },
    { x: 7900, y: 5900 },
    { x: 100, y: 5900 },
  ];
  run(saveStair({ id: t.stair.id, ...stairIntoRoom(p, t.stair, room) }));
  expect(stairBox(stairTakeoff(p, p.stairs![0]!).outline)).toMatchObject({
    x: expect.closeTo(100, 6),
    y: expect.closeTo(100, 6),
  });
});
