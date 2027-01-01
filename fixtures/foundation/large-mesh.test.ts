import {
  createProject,
  createSeededIdGenerator,
  execute,
  addFloor,
  setFoundation,
  saveMeshLayer,
  saveMeshSheet,
  type Command,
} from '../../packages/core/src/index';
import { proposeLayer } from '../../packages/geometry/src/index';
import * as mesh from '../../packages/geometry/src/foundation-mesh';
import { expect, it, vi } from 'vitest';

it('velká deska: stejný návrh a počet úplných kontrol při opakovaném výpočtu', () => {
  const ids = createSeededIdGenerator(2981);
  let p = createProject({ name: 'Zkušební deska' }, ids);
  const run = (c: Command) => {
    p = execute(p, c, { ids, actor: 'user' }).state;
  };
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  const extent = [
    { x: 0, y: 0 },
    { x: 24000, y: 0 },
    { x: 24000, y: 18000 },
    { x: 0, y: 18000 },
  ];
  run(
    setFoundation({
      outline: { kind: 'own', polygons: [extent] },
      slab: { thicknessMm: 150, overhangMm: 0, concrete: '', mesh: '', meshLayers: 1 },
    }),
  );
  run(
    saveMeshSheet({
      name: 'Zkušební',
      lengthMm: 3000,
      widthMm: 2000,
      pitchLMm: 150,
      pitchWMm: 150,
    }),
  );
  run(
    saveMeshLayer({
      name: 'Pole',
      sheetId: p.foundation!.sheets[0]!.id,
      position: 'bottom',
      edgeCoverMm: 0,
      extent,
      overlap: { unit: 'mesh', rule: 'edges', l: 2, w: 2 },
    }),
  );
  const id = p.foundation!.meshes[0]!.id;
  const check = vi.spyOn(mesh, 'checkMesh');
  try {
    const measure = () => {
      const input = structuredClone(p);
      const before = JSON.stringify(input);
      check.mockClear();
      const start = performance.now();
      const plan = proposeLayer(input, id);
      const elapsedMs = Math.round(performance.now() - start);
      const checks = check.mock.calls.length;
      console.info({
        elapsedMs,
        checks,
        sheets: plan.variants[0]?.check.sheets,
        issues: plan.variants[0]?.check.issues.length,
      });
      expect(JSON.stringify(input)).toBe(before);
      expect(checks).toBeGreaterThan(0);
      expect(plan.variants[0]!.check.issues).toEqual([]);
      return { plan, checks };
    };
    const first = measure();
    expect(measure()).toEqual(first);
  } finally {
    check.mockRestore();
  }
}, 30000);
