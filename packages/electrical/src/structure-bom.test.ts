import {
  type Command,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveRoof,
  saveStair,
} from '@ed/core';
import { addWalls, roofSites } from '@ed/geometry';
import { expect, it } from 'vitest';
import { roofLines, stairLines } from './project-bom';

it('střecha dá do výkazu jen zadané: skladbu bez oken, dřevo v m³ a pojmenované hrany', () => {
  const ids = createSeededIdGenerator(1);
  let p: Project = createProject({ name: 'Dům' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  const floorId = p.floorOrder[0]!;
  run(
    addWalls({
      floorId,
      points: [
        { x: 150, y: 150 },
        { x: 9850, y: 150 },
        { x: 9850, y: 7850 },
        { x: 150, y: 7850 },
      ],
      closed: true,
      thicknessMm: 300,
      heightMm: 2700,
      type: 'exterior',
    }),
  );
  const [site] = roofSites(p, floorId);
  run(saveRoof({ name: 'Hlavní', floorId, outline: site!.outline, kind: 'hip', pitchDeg: 60 }));
  expect(roofLines(p)).toEqual([]);
  run(
    saveRoof({
      id: p.roofs![0]!.id,
      layers: [{ name: 'Taška', thicknessMm: 40 }],
      windows: [{ name: 'Okno', widthMm: 1000, heightMm: 2000, count: 2 }],
      timbers: [{ name: 'Pozednice', widthMm: 200, heightMm: 100, lengthMm: 5000, count: 4 }],
      edges: { ridge: 'Hřebenáč' },
    }),
  );
  const lines = roofLines(p);
  const qty = Object.fromEntries(lines.map((l) => [l.key, l.qty]));
  expect(qty).toEqual({
    'roof:["timber","Pozednice",200,100]': 0.4,
    'roof:["layer","Taška",40]': expect.closeTo(160 - 4, 2),
    'roof:["window","Okno",1000,2000]': 2,
    'roof:["ridge","Hřebenáč"]': expect.closeTo(2, 2),
    'work:carpentry': 20,
    'work:roofing': expect.closeTo(156, 2),
  });
  expect(lines[0]!.sources[0]).toMatchObject({ at: { kind: 'floor', id: floorId } });
});

it('schody dají do výkazu beton a jen pojmenované povrchy, ke každému práci', () => {
  const ids = createSeededIdGenerator(1);
  let p: Project = createProject({ name: 'Dům' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  run(
    saveStair({
      name: 'Schody',
      floorId: p.floorOrder[0]!,
      x: 0,
      y: 0,
      flights: [11],
      widthMm: 1000,
      treadMm: 300,
      riseMm: 1650,
      slab: { thicknessMm: 100, concrete: 'C25/30' },
      railing: 'Nerez',
    }),
  );
  const slope = Math.hypot(0.3, 0.15);
  const qty = Object.fromEntries(stairLines(p).map((l) => [l.key, l.qty]));
  const concrete = expect.closeTo(10 * (0.0225 + slope * 0.1), 2);
  const railing = expect.closeTo(10 * slope, 2);
  expect(qty).toEqual({
    'stairs:["concrete","C25/30"]': concrete,
    'stairs:["railing","Nerez"]': railing,
    'work:stairs:concrete': concrete,
    'work:stairs:railing': railing,
  });
});
