import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { applyPatches, execute, createSeededIdGenerator } from '../../packages/core/src/index';
import {
  buildingScene,
  changedSceneKeys,
  sceneModel,
  sceneRoof,
  buildingSection,
  updateOpening,
  localIfc,
  planeZ,
  roofTakeoff,
} from '../../packages/geometry/src/index';
import { loadEdc, saveEdc } from '../../packages/io/src/index';
import { buildTwin } from './house';
it('A1 – poloha okna a řezu po otočení, změně a návratu', () => {
  const p = buildTwin(),
    before = buildingScene(p);
  expect(
    buildingScene(loadEdc(readFileSync(new URL('./house.edc', import.meta.url))).project),
  ).toEqual(before);
  const top = p.floorOrder[1]!;
  expect(
    localIfc({ xMm: 2000, yMm: 1500, zMm: 3000, rotationDeg: 90 }, p.floors[top]!),
  ).toMatchObject({ xMm: 1500, yMm: expect.closeTo(0, 5), rotationDeg: 0, zMm: 3000 });
  const window = before.nodes.find((n) => n.floorId === top && n.role === 'window')!;
  expect(window.opening).toMatchObject({ center: { x: 2000, y: 1500 }, z0: 3900, z1: 5400 });
  for (const frame of [undefined, p.floorOrder[0]]) {
    const cut = buildingSection(
      sceneModel(p, frame),
      { x: 1000, y: 1500 },
      { x: 3000, y: 1500 },
    ).filter((r) => r.solid.floorId === top);
    expect(cut.some((r) => r.solid.z1 === 3900)).toBe(true);
    expect(cut.some((r) => r.solid.z0 === 5400)).toBe(true);
    const face = sceneRoof(p, frame).faces[0]!,
      original = roofTakeoff(p).faces[0]!;
    face.polygon.forEach((v, i) =>
      expect(planeZ(face.plane, v)).toBeCloseTo(planeZ(original.plane, original.polygon[i]!), 4),
    );
  }
  const edit = execute(p, updateOpening({ id: window.sourceId, offsetMm: 1800 }), {
    actor: 'user',
    ids: createSeededIdGenerator(344),
  });
  const after = buildingScene(loadEdc(saveEdc(edit.state)).project);
  expect(after.nodes.find((n) => n.key === window.key)?.opening?.center.y).toBe(1800);
  const changes = changedSceneKeys(before, after);
  expect(changes).toContain(window.key);
  expect(changes.some((k) => k.includes(p.floorOrder[0]!))).toBe(false);
  expect(buildingScene(applyPatches(edit.state, edit.inversePatches))).toEqual(before);
});
