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
import { addWalls, foundationTakeoff } from '@ed/geometry';
import { expect, it } from 'vitest';
import { migrateProject } from './migrations';
import { projectSchema } from './schema';

it('verze 66: pasy ze staršího souboru dají stejný výkaz', () => {
  const ids = createSeededIdGenerator(1);
  let p: Project = createProject({ name: 'Dům' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  const points = [
    [0, 0],
    [10_000, 0],
    [10_000, 8000],
    [0, 8000],
  ].map(([x, y]) => ({ x: x!, y: y! }));
  run(
    addWalls({
      floorId: p.floorOrder[0]!,
      points,
      closed: true,
      thicknessMm: 300,
      heightMm: 2700,
      type: 'exterior',
    }),
  );
  const wallIds = Object.values(p.walls).map((w) => w.id);
  run(saveFoundationStrip({ name: 'Pas', widthMm: 500, heightMm: 800, wallIds }));
  run(setFoundation({ layers: [{ name: 'Štěrk', thicknessMm: 200 }], groundMm: 0 }));

  // tak pas ukládala verze 66
  const old = JSON.parse(JSON.stringify(p));
  old.schemaVersion = 66;
  for (const k of [
    'skippedWallIds',
    'outline',
    'features',
    'orders',
    'sheets',
    'meshes',
    'blockTypes',
    'blockWalls',
    'barTypes',
    'bars',
  ])
    delete old.foundation[k];
  for (const s of old.foundation.strips) {
    delete s.segments;
    delete s.formwork;
    delete s.stage;
  }
  const next = projectSchema.parse(migrateProject(old)) as Project;
  expect(next.foundation).toEqual(p.foundation);
  const t = foundationTakeoff(next);
  expect(t.strips[0]).toMatchObject({
    lengthM: expect.closeTo(36, 6),
    concreteM3: expect.closeTo(14.4, 6),
    formworkM2: null,
  });
  expect(t.issues).toEqual([]);
  // projekt bez základů zůstane bez nich
  delete old.foundation;
  expect(migrateProject(old)['foundation']).toBeUndefined();
});
