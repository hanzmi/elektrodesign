import { largeMeshProject } from './large-mesh';
import { proposeLayer } from '../../packages/geometry/src/index';
import * as mesh from '../../packages/geometry/src/foundation-mesh';
import { expect, it, vi } from 'vitest';

it('velká deska: stejný návrh a počet úplných kontrol při opakovaném výpočtu', () => {
  const p = largeMeshProject();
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
        ...plan.search,
        sheets: plan.variants[0]?.check.sheets,
        issues: plan.variants[0]?.check.issues.length,
      });
      expect(JSON.stringify(input)).toBe(before);
      expect(plan.search.checks).toBe(checks);
      expect(plan.search).toMatchObject({ patterns: 64, layouts: 24, packings: 72 });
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
