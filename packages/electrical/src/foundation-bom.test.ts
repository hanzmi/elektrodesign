import {
  type Command,
  type Project,
  addBlockWalls,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveBarType,
  saveBars,
  saveBlockType,
  saveFoundationStrip,
  saveMeshLayer,
  saveMeshSheet,
  setFoundation,
} from '@ed/core';
import { addWalls, foundationGaps, proposeLayer } from '@ed/geometry';
import { expect, it } from 'vitest';
import { foundationLines } from './project-bom';

it('základy dají materiál a práce, stejný beton pasu a desky je jeden řádek', () => {
  const ids = createSeededIdGenerator(1);
  let p: Project = createProject({ name: 'Dům' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  run(
    addWalls({
      floorId: p.floorOrder[0]!,
      points: [
        { x: 0, y: 0 },
        { x: 10_000, y: 0 },
        { x: 10_000, y: 7100 },
        { x: 0, y: 7100 },
      ],
      closed: true,
      thicknessMm: 300,
      heightMm: 2700,
      type: 'exterior',
    }),
  );
  expect(foundationLines(p)).toEqual([]);
  const wallIds = Object.values(p.walls).map((w) => w.id);
  run(
    saveFoundationStrip({
      name: 'Pas',
      widthMm: 500,
      heightMm: 500,
      wallIds,
      concrete: 'C20/25',
      rebarKgPerM: 3,
    }),
  );
  run(
    saveFoundationStrip({
      name: 'Bednění',
      widthMm: 300,
      heightMm: 500,
      topMm: 300,
      wallIds,
      blocks: { name: 'Tvarovka 30', lengthMm: 500, heightMm: 250, concreteM3: null },
    }),
  );
  run(
    setFoundation({
      slab: { thicknessMm: 100, overhangMm: 0, concrete: 'C20/25', mesh: 'KARI', meshLayers: 2 },
      groundMm: 0,
    }),
  );
  const lines = foundationLines(p);
  const qty = Object.fromEntries(lines.map((l) => [l.key, l.qty]));
  const slab = 10.3 * 7.4;
  expect(qty['foundation:["concrete","C20/25"]']).toBeCloseTo(34.2 * 0.25 + slab * 0.1, 2);
  // 68,4 tvarovky na řadu se zaokrouhlí jednou za pas, po stěnách zůstanou celé kusy
  expect(qty['foundation:["blocks","Tvarovka 30"]']).toBe(138);
  const blocks = lines.find((l) => l.key.includes('blocks'))!;
  expect(blocks.sources.every((s) => Number.isInteger(s.qty))).toBe(true);
  expect(qty['foundation:["rebar",""]']).toBeCloseTo(102.6, 2);
  expect(qty['foundation:["mesh","KARI"]']).toBeCloseTo(slab * 2, 2);
  expect(qty['work:blockwork']).toBe(138);
  expect(qty['work:concreting']).toBeCloseTo(qty['foundation:["concrete","C20/25"]']!, 6);
  expect(qty['work:excavation']).toBeGreaterThan(0);
  expect(lines.every((l) => l.trade === 'construction')).toBe(true);
});

it('bednění a pas mimo stěny jdou do výkazu', () => {
  const ids = createSeededIdGenerator(1);
  let p: Project = createProject({ name: 'Dům' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  const floorId = p.floorOrder[0]!;
  run(
    saveFoundationStrip({
      name: 'Pas',
      widthMm: 600,
      heightMm: 500,
      concrete: 'C20/25',
      formwork: { left: true, right: true, start: true, end: true },
      axes: [
        { floorId, a: { x: 0, y: 0 }, b: { x: 10_000, y: 0 } },
        { floorId, a: { x: 0, y: 5000 }, b: { x: 10_000, y: 5000 } },
      ],
    }),
  );
  const lines = foundationLines(p);
  expect(lines.map((l) => [l.key, l.unit])).toEqual([
    ['foundation:["concrete","C20/25"]', 'm³'],
    ['work:formwork', 'm²'],
    ['work:concreting', 'm³'],
  ]);
  expect(lines.map((l) => l.qty)).toEqual([6, 21.2, 6].map((v) => expect.closeTo(v, 6)));
  expect(lines[1]!.sources).toMatchObject([{ id: floorId, at: { kind: 'floor', id: floorId } }]);
});

it('síť s hotovou pokládkou jde do výkazu po tabulích, jinak v m²', () => {
  const ids = createSeededIdGenerator(1);
  let p: Project = createProject({ name: 'Dům' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  const corners = [
    { x: 0, y: 0 },
    { x: 5700, y: 0 },
    { x: 5700, y: 3700 },
    { x: 0, y: 3700 },
  ];
  run(
    setFoundation({
      outline: { kind: 'own', polygons: [corners] },
      slab: { thicknessMm: 150, overhangMm: 0, concrete: '', mesh: 'KARI', meshLayers: 2 },
    }),
  );
  const rows = () => foundationLines(p).map((l) => [l.key, l.unit, l.qty]);
  // staré zadání: jen označení a počet vrstev
  expect(rows()).toContainEqual(['foundation:["mesh","KARI"]', 'm²', expect.closeTo(42.18, 6)]);

  run(saveMeshSheet({ name: 'W', lengthMm: 3000, widthMm: 2000 }));
  const layer = {
    sheetId: p.foundation!.sheets[0]!.id,
    edgeCoverMm: 0,
    overlap: { unit: 'mm', rule: 'edges', l: 300, w: 300 },
  } as const;
  run(saveMeshLayer({ ...layer, name: 'Spodní' }));
  run(saveMeshLayer({ ...layer, name: 'Horní' }));
  const [low, high] = p.foundation!.meshes;
  const { variants } = proposeLayer(p, low!.id);
  run(saveMeshLayer({ id: low!.id, pieces: variants[0]!.pieces }));
  // horní vrstva zatím položená není
  run(saveMeshLayer({ id: high!.id, pieces: variants[0]!.pieces.slice(1) }));
  const mesh = rows().filter(([key]) => /mesh|sheet/.test(String(key)));
  expect(mesh).toEqual([
    ['foundation:["mesh","W"]', 'm²', expect.closeTo(21.09, 6)],
    ['foundation:["sheet","W 3000 × 2000 mm"]', 'ks', 4],
  ]);
});

it('tvárnice nad pasem: dořezy z jednoho kusu se koupí jednou, práce je po položených dílech', () => {
  const ids = createSeededIdGenerator(1);
  let p: Project = createProject({ name: 'Dům' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  const piece = { kind: 'normal' as const, code: '', lengthMm: 500 };
  run(
    saveBlockType({
      name: 'T25',
      heightMm: 250,
      widthMm: 250,
      pieces: [{ ...piece, cavities: null, groovesL: null, fill: null, perPallet: null, stock: 0 }],
      laying: { cuts: 'marked', cutAtMm: [250], minCutMm: null, kerfMm: 0, bondMm: 250 },
    }),
  );
  run(
    addBlockWalls({
      typeId: p.foundation!.blockTypes[0]!.id,
      rows: 2,
      places: [
        {
          kind: 'own',
          floorId: p.floorOrder[0]!,
          a: { x: 0, y: 0 },
          b: { x: 10_000, y: 0 },
          baseMm: -800,
        },
      ],
    }),
  );
  const qty = Object.fromEntries(foundationLines(p).map((l) => [l.key, l.qty]));
  expect(qty).toEqual({ 'foundation:["blocks","T25"]': 40, 'work:blockwork': 41 });
  // do betonu jde jen doložená výplň: 39 celých kusů po 15 l, dořezy zatím ne
  const type = p.foundation!.blockTypes[0]!;
  run(
    saveBlockType({
      id: type.id,
      pieces: [{ ...type.pieces[0]!, fill: 15 }],
      fill: { method: 'lPerPiece', perM2: null, note: '', cuts: [], byLength: false },
    }),
  );
  const filled = Object.fromEntries(foundationLines(p).map((l) => [l.key, l.qty]));
  expect(filled['foundation:["concrete",""]']).toBeCloseTo(0.585, 9);
  expect(filled['work:concreting']).toBeCloseTo(0.585, 9);
  expect(foundationGaps(p).map((g) => g.field)).toContain('blockFill');
});

it('pas s pruty nemá odhad kg/m; bez hmotnosti na metr zůstanou metry', () => {
  const ids = createSeededIdGenerator(1);
  let p: Project = createProject({ name: 'Dům' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  const axis = (y: number) => ({
    floorId: p.floorOrder[0]!,
    a: { x: 0, y },
    b: { x: 6000, y },
  });
  for (const [i, name] of ['A', 'B'].entries())
    run(
      saveFoundationStrip({
        name,
        widthMm: 500,
        heightMm: 500,
        axes: [axis(i * 3000)],
        rebarKgPerM: 3,
      }),
    );
  run(saveBarType({ name: 'B500B', diameterMm: 12, lengthsMm: [6000] }));
  const f = () => p.foundation!;
  run(
    saveBars({
      mark: '1',
      typeId: f().barTypes[0]!.id,
      targets: [{ kind: 'strip', stripId: f().strips[0]!.id, runId: null }],
      placing: {
        ...{ kind: 'along', levels: [{ fromBottomMm: 50, count: 4 }], rows: [] },
        ...{ startAddMm: 0, endAddMm: 0, lapZones: null, staggerMm: null },
      },
    }),
  );
  const rebar = () =>
    foundationLines(p)
      .filter((l) => l.key.includes('rebar'))
      .map((l) => [l.spec.group === 'foundation' && l.spec.name, l.unit, l.qty]);
  expect(rebar()).toEqual([
    ['', 'kg', 18],
    ['B500B ⌀12', 'm', 24],
  ]);
  run(saveBarType({ id: f().barTypes[0]!.id, kgPerM: 0.5 }));
  expect(rebar()[1]).toEqual(['B500B ⌀12', 'kg', 12]);
  expect(foundationGaps(p).filter((g) => g.field === 'rebar')).toEqual([]);
});
