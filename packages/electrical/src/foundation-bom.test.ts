import {
  type Command,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveFoundationStrip,
  setFoundation,
} from '@ed/core';
import { addWalls } from '@ed/geometry';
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
