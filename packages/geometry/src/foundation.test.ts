import {
  type Command,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  removeFoundationStrip,
  saveFoundationStrip,
  setConduitLayers,
  setFoundation,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildingModel, placedBuildingModel, buildingSection } from './building-model';
import { foundationLevels, foundationPlan, foundationProbe } from './foundation-plan';
import { addWalls, setFloorPlacement } from './commands';
import { clippedAreaM2, foundationTakeoff, offsetPolygon } from './foundation';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const strip = { name: 'Pas', widthMm: 500, heightMm: 800, wallIds: [] as Id[] };
const walls = (type: string) =>
  Object.values(p.walls)
    .filter((w) => w.type === type)
    .map((w) => w.id);
const wall = (
  type: 'exterior' | 'loadBearing',
  points: { x: number; y: number }[],
  closed = false,
) =>
  run(
    addWalls({
      floorId: p.floorOrder[0]!,
      points,
      closed,
      thicknessMm: 300,
      heightMm: 2700,
      type,
    }),
  );

beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  run(
    setConduitLayers({
      id: p.floorOrder[0]!,
      floor: { thicknessMm: 150, depthMm: 60 },
      ceiling: { thicknessMm: 0, depthMm: 0 },
    }),
  );
  wall(
    'exterior',
    [
      { x: 0, y: 0 },
      { x: 10_000, y: 0 },
      { x: 10_000, y: 8000 },
      { x: 0, y: 8000 },
    ],
    true,
  );
});

describe('základové pasy', () => {
  it('obvod počítá rohy jednou', () => {
    run(saveFoundationStrip({ ...strip, wallIds: walls('exterior') }));
    const [s] = foundationTakeoff(p).strips;
    // osa obvodu 36 m
    expect(s!.lengthM).toBeCloseTo(36, 6);
    expect(s!.concreteM3).toBeCloseTo(36 * 0.5 * 0.8, 6);
    expect(s!.walls).toHaveLength(4);
  });
  it.each([
    ['ve společném uzlu', true],
    ['bez společného uzlu', false],
  ])('vnitřní pas končí u líce obvodového %s', (_, shared) => {
    if (shared) {
      p = createProject({ name: 'Dům' }, ids);
      run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
      const at = [
        [5000, 0],
        [10_000, 0],
        [10_000, 8000],
        [5000, 8000],
        [0, 8000],
        [0, 0],
      ].map(([x, y]) => ({ x: x!, y: y! }));
      wall('exterior', at, true);
    }
    wall('loadBearing', [
      { x: 5000, y: 0 },
      { x: 5000, y: 8000 },
    ]);
    run(saveFoundationStrip({ ...strip, wallIds: walls('exterior') }));
    run(
      saveFoundationStrip({
        ...strip,
        name: 'Vnitřní',
        widthMm: 400,
        wallIds: walls('loadBearing'),
      }),
    );
    const { strips, pieces } = foundationTakeoff(p);
    const total = strips[0]!.areaM2 + strips[1]!.areaM2;
    expect(total).toBeCloseTo(36 * 0.5 + 7.5 * 0.4, 6);
    expect(pieces.reduce((s, x) => s + x.areaM2, 0)).toBeCloseTo(total, 6);
  });
  it('ztracené bednění počítá kusy, řady a výplň', () => {
    run(
      saveFoundationStrip({
        ...strip,
        heightMm: 750,
        wallIds: walls('exterior'),
        rebarKgPerM: 2,
        blocks: { name: 'Tvarovka', lengthMm: 500, heightMm: 250, concreteM3: 0.03 },
      }),
    );
    const t = foundationTakeoff(p);
    expect(t.strips[0]).toMatchObject({ rows: 3, blocks: 216 });
    expect(t.strips[0]!.concreteM3).toBeCloseTo(6.48, 6);
    expect(t.strips[0]!.rebarKg).toBeCloseTo(72, 6);
    expect(t.issues).toEqual([]);
    run(saveFoundationStrip({ id: t.strips[0]!.strip.id, heightMm: 800 }));
    expect(foundationTakeoff(p).strips[0]!.rows).toBe(4);
    expect(foundationTakeoff(p).issues).toEqual([
      { code: 'blockHeight', stripId: t.strips[0]!.strip.id },
    ]);
  });
  it('hlásí nosné stěny bez pasu, pas bez stěn a dvojí pas', () => {
    const [a, ...rest] = walls('exterior');
    run(saveFoundationStrip({ ...strip, wallIds: rest }));
    run(saveFoundationStrip({ ...strip, wallIds: [rest[0]!] }));
    run(saveFoundationStrip(strip));
    expect(foundationTakeoff(p).issues).toMatchObject([
      { code: 'duplicate', wallIds: [rest[0]] },
      { code: 'noWalls' },
      { code: 'uncovered', wallIds: [a] },
    ]);
  });
});

describe('deska, vrstvy a výkop', () => {
  beforeEach(() => {
    run(
      setFoundation({
        slab: { thicknessMm: 200, overhangMm: 0, concrete: 'C20/25', mesh: 'KARI', meshLayers: 2 },
        layers: [{ name: 'Štěrk', thicknessMm: 150 }],
      }),
    );
  });
  it('deska leží pod skladbou podlahy a vrstva se počítá jen mezi pasy', () => {
    expect(foundationTakeoff(p).slab).toMatchObject({ z0: -350, z1: -150 });
    expect(foundationTakeoff(p).slab!.areaM2).toBeCloseTo(10.3 * 8.3, 6);
    expect(foundationTakeoff(p).layers[0]!.areaM2).toBeCloseTo(10.3 * 8.3, 6);
    run(saveFoundationStrip({ ...strip, wallIds: walls('exterior') }));
    const t = foundationTakeoff(p);
    expect(t.pieces[0]).toMatchObject({ z1: -350, z0: -1150 });
    expect(t.layers[0]!.areaM2).toBeCloseTo(9.5 * 7.5, 6);
    expect(t.excavationM3).toBeNull();
  });
  it('odečte jen část výšky vrstvy a rozdělí odběr na styku dvou vrstev', () => {
    run(
      setFoundation({
        layers: [
          { name: 'A', thicknessMm: 150 },
          { name: 'B', thicknessMm: 100 },
        ],
      }),
    );
    run(saveFoundationStrip({ ...strip, wallIds: walls('exterior'), topMm: -450, heightMm: 100 }));
    const [a, b] = foundationTakeoff(p).layers;
    const gross = 10.3 * 8.3,
      loss = (gross - 9.5 * 7.5) * 0.05;
    expect(a!.grossM3).toBeCloseTo(gross * 0.15, 6);
    expect(a!.displacedM3).toBeCloseTo(loss, 6);
    expect(b!.volumeM3).toBeCloseTo(gross * 0.1 - loss, 6);
    expect(a!.areaM2 * 0.15).toBeCloseTo(a!.volumeM3, 6);
  });
  it('dva pasy na stejné ose nepřičtou druhý odpočet ve společném pásmu', () => {
    for (const topMm of [-350, -400])
      run(saveFoundationStrip({ ...strip, wallIds: walls('exterior'), topMm, heightMm: 100 }));
    expect(foundationTakeoff(p).layers[0]!.volumeM3).toBeCloseTo(9.5 * 7.5 * 0.15, 6);
  });
  it('výkop počítá rýhy do spodku nejnižších pasů a plochu mezi nimi', () => {
    run(saveFoundationStrip({ ...strip, wallIds: walls('exterior') }));
    run(saveFoundationStrip({ ...strip, topMm: -1150, heightMm: 200, wallIds: walls('exterior') }));
    run(setFoundation({ groundMm: -300 }));
    expect(foundationTakeoff(p).excavationM3).toBeCloseTo(
      18 * (1.35 - 0.3) + 9.5 * 7.5 * (0.5 - 0.3),
      6,
    );
  });
  it('výkop pro širší horní stupeň započte jednou i mimo desku', () => {
    run(saveFoundationStrip({ ...strip, wallIds: walls('exterior') }));
    run(
      saveFoundationStrip({
        ...strip,
        widthMm: 300,
        topMm: -1150,
        heightMm: 200,
        wallIds: walls('exterior'),
      }),
    );
    run(setFoundation({ groundMm: -300 }));
    expect(foundationTakeoff(p).excavationM3).toBeCloseTo(
      36 * (0.5 * 0.85 + 0.3 * 0.2) + 9.5 * 7.5 * 0.2,
      6,
    );
  });
  it('přesah desky posouvá obrys ven i dovnitř', () => {
    const slab = p.foundation!.slab!;
    run(setFoundation({ slab: { ...slab, overhangMm: 100 } }));
    expect(foundationTakeoff(p).slab!.areaM2).toBeCloseTo(10.5 * 8.5, 6);
    run(setFoundation({ slab: { ...slab, overhangMm: -100 } }));
    expect(foundationTakeoff(p).slab!.areaM2).toBeCloseTo(10.1 * 8.1, 6);
  });
  it('tělesa jsou ve společném modelu', () => {
    run(saveFoundationStrip({ ...strip, wallIds: walls('exterior') }));
    const kinds = buildingModel(p).solids.map((s) => s.kind);
    expect(kinds.filter((k) => k === 'footing')).toHaveLength(4);
    expect(kinds).toContain('baseSlab');
    expect(kinds).toContain('baseLayer');
  });
  it('po smazání všeho pole z projektu zmizí', () => {
    run(saveFoundationStrip({ ...strip, wallIds: walls('exterior') }));
    run(setFoundation({ slab: null, layers: [] }));
    run(removeFoundationStrip({ id: p.foundation!.strips[0]!.id }));
    expect(p.foundation).toBeUndefined();
  });
});

it('offset a ořez zvládnou lomený obrys', () => {
  const L = [
    [0, 0],
    [4000, 0],
    [4000, 2000],
    [2000, 2000],
    [2000, 4000],
    [0, 4000],
  ].map(([x, y]) => ({ x: x!, y: y! }));
  const square = (a: number, b: number) => [
    { x: a, y: a },
    { x: b, y: a },
    { x: b, y: b },
    { x: a, y: b },
  ];
  expect(clippedAreaM2(L, square(1000, 3000))).toBeCloseTo(3, 6);
  expect(clippedAreaM2(L, square(1000, 3000).reverse())).toBeCloseTo(3, 6);
  expect(clippedAreaM2(offsetPolygon(L, 100), square(-9000, 9000))).toBeCloseTo(
    4.2 * 2.2 + 2.2 * 2,
    6,
  );
  expect(clippedAreaM2(offsetPolygon(L.reverse(), 100), square(-9000, 9000))).toBeCloseTo(
    4.2 * 2.2 + 2.2 * 2,
    6,
  );
});

it('pohledy jsou řazené výškou, suterén je základnou, data podlaží se nemění', () => {
  run(addFloor({ name: 'Půda', elevationMm: 3100 }));
  run(addFloor({ name: 'Sklep', elevationMm: -2500 }));
  const before = JSON.stringify(p);
  const levels = foundationLevels(p);
  expect(levels.map((v) => v.name)).toEqual([
    'Půda',
    'Přízemí',
    'Sklep',
    'Základová deska',
    'Pod deskou',
    'Instalace',
    'Základové pasy',
  ]);
  expect(levels.slice(-4).every((l) => l.floorId === p.floorOrder[2])).toBe(true);
  expect(JSON.stringify(p)).toEqual(before);
});

it('projekci bodu počítá až po posunu a otočení podlaží', () => {
  const floorId = p.floorOrder[0]!;
  run(saveFoundationStrip({ ...strip, wallIds: walls('exterior') }));
  run(setFoundation({ layers: [{ name: 'Podklad', thicknessMm: 200 }] }));
  run(setFloorPlacement({ floorId, rotationDeg: 90, offsetMm: { x: 20000, y: 12000 } }));
  run(addFloor({ name: 'Patro', elevationMm: 3000 }));
  const plan = foundationPlan(p);
  const on = foundationProbe(plan, { x: 20000, y: 16000 });
  expect(on.insideOutline).toBe(true);
  const cut = buildingSection(
    placedBuildingModel(p),
    { x: 19000, y: 16000 },
    { x: 21000, y: 16000 },
  );
  expect(cut.filter((x) => x.solid.kind === 'footing')).toMatchObject([{ from: 750, to: 1250 }]);
  expect(on.strips).toHaveLength(1);
  expect(on.floors.find((x) => x.floorId === floorId)?.wallIds).toHaveLength(1);
  expect(foundationProbe(plan, { x: 4000, y: 0 }).strips).toHaveLength(0);
});
