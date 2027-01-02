import {
  type Plot,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  emptyPlot,
  execute,
  savePlotRow,
  setPlotBoundary,
} from '@ed/core';
import { expect, test } from 'vitest';
import { addWalls } from './commands';
import { plotReport, profileSegments, terrainAt, terrainMesh } from './plot';
import { visualScene } from './visual-scene';

const ctx = { ids: createSeededIdGenerator(5), actor: 'user' } as const;
const run = (p: Project, c: Parameters<typeof execute>[1]) => execute(p, c, ctx).state;
const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];
const base = () => run(createProject({ name: 'T' }, ctx.ids), addFloor({ name: '1' }));
const withPlot = (plot: Partial<Plot>, p = base()): Project => ({
  ...p,
  plot: { ...emptyPlot(), ...plot },
});
const area = (id: string, polygon: Plot['boundary'], extra: object = {}) => ({
  ...{ id, name: id, kind: 'lawn' as const, polygon, cut: false, layers: [], ...extra },
});
/** Svah stoupající po ose x o 5 %. */
const slope = (state: 'existing' | 'designed', dz = 0) =>
  rect(-10_000, -10_000, 40_000, 40_000).map((q, i) => ({
    ...{ id: state + i, state, ...q, zMm: q.x * 0.05 + dz },
  }));

test('sklon 0,5 m na 10 m je 5 %, opačně −5 %, nulová délka sklon nemá', () => {
  const up = [
    { x: 0, y: 0, zMm: 0 },
    { x: 10_000, y: 0, zMm: 500 },
  ];
  expect(profileSegments(up)[0]).toMatchObject({ lengthMm: 10_000, riseMm: 500, pct: 5 });
  expect(profileSegments([...up].reverse())[0]).toMatchObject({ riseMm: -500, pct: -5 });
  expect(profileSegments([up[0]!, { ...up[0]!, zMm: 150 }])[0]).toMatchObject({
    ...{ lengthMm: 0, riseMm: 150, pct: null, slopedMm: 150 },
  });
});

test('plocha 10 × 8 m s výřezem 2 × 3 m má 74 m² v průmětu, šikmá se uvádí zvlášť', () => {
  const areas = [
    area('zahrada', rect(0, 0, 10_000, 8000)),
    area('bazén', rect(2000, 2000, 2000, 3000), { kind: 'pool', cut: true }),
  ];
  expect(plotReport(withPlot({ areas }))!.areas[0]).toMatchObject({
    ...{ projectedM2: 74, minusM2: 6, slopedM2: null, coveredPct: 0 },
  });
  const r = plotReport(withPlot({ areas, points: slope('existing') }))!;
  expect(r.areas[0]!.projectedM2).toBe(74);
  expect(r.areas[0]!.slopedM2).toBeCloseTo(74 * Math.hypot(1, 0.05), 3);
  const m2 = r.surface.reduce((s, [a, b, c]) => {
    return s + Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2e6;
  }, 0);
  expect(m2).toBeCloseTo(1600 - 6, 3);
});

test('terén se mimo zadané body nevymýšlí a lomová hrana v něm leží celá', () => {
  const r = plotReport(withPlot({ points: slope('existing').slice(0, 2) }))!;
  expect(r.surface).toEqual([]);
  expect(r.issues).toEqual([{ code: 'fewPoints', state: 'existing', n: 2 }]);
  const corners = rect(0, 0, 10_000, 10_000).map((q) => ({ ...q, zMm: 0 }));
  // hřeben, který by Delaunay jinak proťal
  const ridge = [
    { x: 500, y: 5000, zMm: 1000 },
    { x: 9500, y: 5000, zMm: 1000 },
  ];
  const near = [4800, 5200].map((y) => ({ x: 5000, y, zMm: 0 }));
  const { triangles } = terrainMesh([...corners, ...near], [ridge]);
  for (let x = 600; x < 9500; x += 300)
    expect(terrainAt(triangles, { x, y: 5000 })).toBeCloseTo(1000, 3);
  expect(terrainAt(triangles, { x: 11_000, y: 0 })).toBeNull();
});

test('objem výkopu a násypu mezi stávajícím a navrženým terénem', () => {
  const points = [...slope('existing'), ...slope('designed', 200)];
  expect(plotReport(withPlot({ points }))!.earth).toEqual({
    ...{ cutM3: 0, fillM3: 320, areaM2: 1600 },
  });
  // vodorovná rovina proti svahu: výkop i násyp jako klíny
  const flat = slope('designed').map((q) => ({ ...q, zMm: 500 }));
  const { earth } = plotReport(withPlot({ points: [...slope('existing'), ...flat] }))!;
  expect(earth!.cutM3).toBeCloseTo((20 * 1 * 40) / 2, 2);
  expect(earth!.fillM3).toBeCloseTo((20 * 1 * 40) / 2, 2);
});

test('dům se z terénu vyřízne a okolní stavba nemění jeho výměry', () => {
  let p = base();
  const floorId = p.floorOrder[0]!;
  const q = rect(0, 0, 10_000, 8000);
  p = run(
    p,
    addWalls({
      ...{ floorId, type: 'exterior', thicknessMm: 400 },
      points: q,
      closed: true,
    }),
  );
  const before = visualScene(p);
  p = { ...withPlot({ points: slope('existing') }, p) };
  const report = plotReport(p)!;
  const m2 = report.surface.reduce(
    (s, [a, b, c]) => s + Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2e6,
    0,
  );
  expect(m2).toBeCloseTo(1600 - 10.4 * 8.4, 2);
  const neighbour = {
    ...{ id: 'soused', name: 'Soused', kind: 'building' as const, widthMm: 1, heightMm: 7000 },
    ...{ points: rect(0, 14_000, 10_000, 5000), baseMm: null, shadow: true },
  };
  const next = run(p, savePlotRow({ list: 'objects', row: neighbour }));
  const scene = visualScene(next);
  const house = (s: typeof scene) =>
    s.patches.filter((x) => !['terrain'].includes(x.key) && !x.key.startsWith('object:'));
  expect(house(scene)).toEqual(house(before));
  // pata souseda z terénu v jeho středu
  expect(plotReport(next)!.objects).toEqual([{ id: 'soused', baseMm: 250 }]);
  expect(scene.patches.some((x) => x.key === 'object:soused')).toBe(true);
  // kamera se řídí domem
  expect(scene.max).toEqual(before.max);
});

test('neúplné tvary příkaz odmítne', () => {
  expect(() => run(base(), setPlotBoundary({ boundary: rect(0, 0, 1, 1).slice(2) }))).toThrow();
  const row = {
    ...{ id: 'p', name: 'Plot', kind: 'fence' as const, points: [{ x: 0, y: 0 }] },
    ...{ widthMm: 50, heightMm: 1500, baseMm: null, shadow: true },
  };
  expect(() => run(base(), savePlotRow({ list: 'objects', row }))).toThrow('dost bodů');
});
