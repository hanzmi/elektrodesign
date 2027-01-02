import {
  type AssignConstruction,
  type Command,
  type ConstructionInput,
  type Id,
  type Project,
  addFloor,
  assignConstruction,
  createProject,
  createSeededIdGenerator,
  execute,
  outdatedWalls,
  removeConstruction,
  saveConstruction,
  saveRoof,
  setConduitLayers,
} from '@ed/core';
import { beforeEach, expect, it } from 'vitest';
import { buildingModel } from './building-model';
import { addWalls, updateWall } from './commands';
import { roofBands, roofSites, roofTakeoff } from './roof';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
let floorId: Id;
const run = (c: Command, actor: 'user' | 'automation' = 'user') =>
  (p = execute(p, c, { ids, actor }).state);
const walls = () => Object.values(p.walls);
const facade = (mm: number): ConstructionInput => ({
  id: 'fasada',
  name: 'Zateplení',
  kind: 'wall',
  source: { name: 'Zkušební list' },
  layers: [
    { name: 'Lepidlo', thicknessMm: 10, look: 'plaster', lambda: 0.8 },
    { name: 'Izolant A', thicknessMm: mm, look: 'insulation', lambda: 0.04 },
    { name: 'Kotva', thicknessMm: 0 },
  ],
});
const assignFacade = (extra = {}) =>
  assignConstruction({
    constructionId: 'fasada',
    target: { kind: 'walls', ids: walls().map((w) => w.id), role: 'outside' },
    ...extra,
  });

beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  floorId = p.floorOrder[0]!;
  run(
    addWalls({
      floorId,
      points: [
        { x: 0, y: 0 },
        { x: 5000, y: 0 },
        { x: 5000, y: 4000 },
        { x: 0, y: 4000 },
      ],
      closed: true,
      thicknessMm: 300,
      heightMm: 2700,
      type: 'exterior',
    }),
  );
});

it('přidané vrstvy drží jádro, tloušťku mění jen s povolením a odebrání vrátí původní stěnu', () => {
  run(saveConstruction(facade(150)));
  expect(() => run(assignFacade())).toThrow('460 mm, stěna na výkresu 300 mm');
  run(assignFacade({ resize: true }));
  // opakované přiřazení vrstvy nezdvojí
  run(assignFacade({ resize: true }));
  expect(walls()[0]).toMatchObject({
    thicknessMm: 460,
    layers: [
      { material: 'Zdivo', thicknessMm: 300 },
      { material: 'Lepidlo', thicknessMm: 10 },
      { material: 'Izolant A', thicknessMm: 150 },
    ],
  });
  expect(p.heat?.materials).toEqual({
    Lepidlo: { lambda: 0.8, source: 'Zkušební list, Zateplení' },
    'Izolant A': { lambda: 0.04, source: 'Zkušební list, Zateplení' },
  });
  const solids = buildingModel(p).solids.filter((s) => s.sourceId === walls()[0]!.id);
  expect(solids.map((s) => [s.name, s.look])).toEqual([
    ['Zdivo', 'masonry'],
    ['Lepidlo', 'plaster'],
    ['Izolant A', 'insulation'],
  ]);
  expect(() => run(removeConstruction({ id: 'fasada' }))).toThrow('použitá');
  run(assignFacade({ constructionId: null }));
  expect(walls()[0]).toMatchObject({ thicknessMm: 300, layers: [] });
  expect(walls()[0]).not.toHaveProperty('buildUp');
  run(removeConstruction({ id: 'fasada' }));
  expect(p).not.toHaveProperty('constructions');
});

it('úprava skladby se propíše jen při stejné tloušťce, zadaná vodivost zůstane', () => {
  run(saveConstruction(facade(150)));
  run(assignFacade({ resize: true }));
  const same = facade(150);
  same.layers[1] = { ...same.layers[1]!, name: 'Izolant B' };
  same.layers[0]!.lambda = 0.5;
  run(saveConstruction(same));
  expect(walls()[0]!.layers[2]!.material).toBe('Izolant B');
  expect(p.heat!.materials!['Lepidlo']!.lambda).toBe(0.8);
  run(saveConstruction(facade(200)));
  expect(outdatedWalls(p)).toHaveLength(4);
  expect(walls()[0]!.thicknessMm).toBe(460);
  // ruční úprava vrstev vazbu zruší
  run(updateWall({ id: walls()[0]!.id, thicknessMm: 300, layers: [] }));
  expect(outdatedWalls(p)).toHaveLength(3);
});

it('automatika nezmění zamčenou ani ruční stěnu a skladba jiného druhu se odmítne', () => {
  run(saveConstruction(facade(150)));
  expect(() => run(assignFacade({ resize: true }), 'automation')).toThrow();
  const target = {
    kind: 'floors',
    ids: [floorId],
    surface: 'floor',
  } satisfies AssignConstruction['target'];
  expect(() => run(assignConstruction({ constructionId: 'fasada', target }))).toThrow(
    'jiný druh konstrukce',
  );
});

it('podlaha je v řezu po vrstvách od nášlapu, chybějící výška se neuřízne mlčky', () => {
  run(
    saveConstruction({
      id: 'podlaha',
      name: 'Podlaha',
      kind: 'floor',
      layers: [
        { name: 'Dlažba', thicknessMm: 10 },
        { name: 'Potěr', thicknessMm: 50 },
      ],
    }),
  );
  const none = { thicknessMm: 0, depthMm: 0 };
  run(setConduitLayers({ id: floorId, floor: { thicknessMm: 100, depthMm: 60 }, ceiling: none }));
  const target = {
    kind: 'floors',
    ids: [floorId],
    surface: 'floor',
  } satisfies AssignConstruction['target'];
  run(assignConstruction({ constructionId: 'podlaha', target }));
  const layers = () =>
    buildingModel(p)
      .solids.filter((s) => s.kind === 'floorLayer')
      .map((s) => [s.name, s.look, s.z0, s.z1]);
  expect(layers()).toEqual([
    ['Dlažba', 'tile', -10, 0],
    ['Potěr', 'screed', -60, -10],
    ['', undefined, -100, -60],
  ]);
  run(assignConstruction({ constructionId: 'podlaha', target, resize: true }));
  expect(p.floors[floorId]!.conduitLayers!.floor).toEqual({ thicknessMm: 60, depthMm: 60 });
  expect(layers()).toHaveLength(2);
});

it('vrstva mezi krokvemi se ke střeše nepřičte', () => {
  const [site] = roofSites(p, floorId);
  const shape = { floorId, outline: site!.outline, kind: 'flat' } as const;
  const rafters = { widthMm: 100, heightMm: 180, spacingMm: 1000 };
  run(saveRoof({ name: 'Hlavní', ...shape, rafters }));
  const roof = () => p.roofs![0]!;
  run(
    saveConstruction({
      id: 'strecha',
      name: 'Střecha',
      kind: 'roof',
      layers: [
        { name: 'Sádrokarton', thicknessMm: 12.5 },
        { name: 'Vata', thicknessMm: 160, between: true },
        { name: 'Nadkrokevní izolace', thicknessMm: 120 },
        { name: 'Plech', thicknessMm: 0.5 },
      ],
    }),
  );
  const target = { kind: 'roofs', ids: [roof().id] } satisfies AssignConstruction['target'];
  run(assignConstruction({ constructionId: 'strecha', target }));
  expect(roof().layers[0]!.name).toBe('Plech');
  expect(roofBands(roof()).map((b) => [b.name, b.mm])).toEqual([
    ['Sádrokarton', 12.5],
    ['Vata', 160],
    ['', 20],
    ['Nadkrokevní izolace', 120],
    ['Plech', 0.5],
  ]);
  expect(roofTakeoff(p).faces[0]!.thickMm).toBeCloseTo(313);
  // ruční změna skladby střechy vazbu zruší
  run(saveRoof({ id: roof().id, layers: [] }));
  expect(roof()).not.toHaveProperty('constructionId');
});
