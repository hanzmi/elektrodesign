import {
  isBomKey,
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
import { setEnergy } from '@ed/services';
import { expect, it } from 'vitest';
import { pvLines, roofLines, stairLines } from './project-bom';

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
  // cena, prořez i nabídka se ukládají podle klíče řádku
  expect(lines.filter((l) => !isBomKey(l.key))).toEqual([]);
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
  expect(stairLines(p).every((l) => isBomKey(l.key))).toBe(true);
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

it('panely rozložené na střeše jsou v rozpočtu na kusy, pole zadané výkonem ne', () => {
  const ids = createSeededIdGenerator(1);
  let p: Project = createProject({ name: 'Dům' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  const floorId = p.floorOrder[0]!;
  const outline = [
    { x: 0, y: 0 },
    { x: 10000, y: 0 },
    { x: 10000, y: 8000 },
    { x: 0, y: 8000 },
  ];
  run(saveRoof({ name: 'Hlavní', floorId, outline, kind: 'gable', pitchDeg: 45 }));
  const roofId = p.roofs![0]!.id;
  const field = { kwp: 1, tiltDeg: 35, azimuthDeg: 0, lossPct: 0 };
  const mount = { roofId, portrait: true, marginMm: 0, gapMm: 0, without: ['0:0:0'] };
  run(
    setEnergy({
      energy: {
        panel: { name: 'Zkušební', wp: 400, widthMm: 1000, heightMm: 2000 },
        pv: [
          { ...field, id: 'rucne', name: 'Garáž' },
          { ...field, id: 'a', name: 'Jih', mount: { ...mount, side: 0 } },
          { ...field, id: 'b', name: 'Sever', mount: { ...mount, side: 2 } },
        ],
      },
    }),
  );
  const [line, ...rest] = pvLines(p);
  expect(rest).toEqual([]);
  expect(line).toMatchObject({
    key: 'pv:["Zkušební",400]',
    qty: 38,
    unit: 'ks',
    trade: 'electrical',
  });
  expect(line!.sources.map((s) => [s.label, s.qty])).toEqual([
    ['Jih', 19],
    ['Sever', 19],
  ]);
});
