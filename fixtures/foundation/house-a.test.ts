import {
  earthMaterials,
  earthLeads,
  earthingCut,
  foundationReport,
} from '../../packages/electrical/src/index';
import {
  blockFill,
  blockLayout,
  foundationMeshes,
  foundationOrders,
  foundationRebar,
  foundationTakeoff,
} from '../../packages/geometry/src/index';
import { describe, expect, it } from 'vitest';
import { CYA, FEZN, buildHouseA } from './house-a';

describe('dům A (#298)', () => {
  const p = buildHouseA(false);
  it('pas 35 m má 17,50 m² a 8,75 m³', () => {
    const [s] = foundationTakeoff(p).strips;
    expect(s!.axisM).toBeCloseTo(35, 9);
    expect(s!.areaM2).toBeCloseTo(17.5, 6);
    expect(s!.concreteM3).toBeCloseTo(8.75, 6);
  });
  it('dvě řady po 70 kusech, výplň 2,10 m³', () => {
    const l = blockLayout(p);
    expect(l.issues).toEqual([]);
    expect([1, 2].map((row) => l.pieces.filter((x) => x.row === row).length)).toEqual([70, 70]);
    expect(l.sources).toEqual([]);
    expect(blockFill(p).total).toMatchObject({ litres: 2100, missing: 0 });
  });
  it('štěrk 14,25 m³, deska 12 m³, beton 22,85 m³ ve třech částech', () => {
    const t = foundationTakeoff(p);
    expect(t.layers[0]!.volumeM3).toBeCloseTo(14.25, 6);
    expect(t.slab!.concreteM3).toBeCloseTo(12, 6);
    const { parts } = foundationOrders(p);
    expect(parts.map((x) => x.kind)).toEqual(['strip', 'blocks', 'slab']);
    expect(parts.reduce((n, x) => n + x.volumeM3!, 0)).toBeCloseTo(22.85, 6);
    const concrete = foundationReport(p).rows.filter(
      ({ line: { spec } }) => spec.group === 'foundation' && spec.kind === 'concrete',
    );
    expect(concrete.reduce((n, x) => n + x.line.qty, 0)).toBeCloseTo(22.85, 6);
    expect(t.issues).toEqual([]);
  });
  it('zemnič 35 m: 3 role, spotřeba 35,6 m a 9,4 m zbytků', () => {
    const { totals } = earthingCut(p, FEZN);
    expect(totals).toMatchObject({ joints: 3, bought: 3, boughtMm: 45_000 });
    expect(totals.usedMm).toBeCloseTo(35_600, 3);
    expect(totals.restMm + totals.wasteMm).toBeCloseTo(9400, 3);
  });
  it('KARI 5,7 × 3,7 m má 4 tabule', () => {
    const [m] = foundationMeshes(p);
    expect(m).toMatchObject({ done: true, check: { sheets: 4 } });
  });
  it('pruty mají délku i kg', () => {
    const r = foundationRebar(p);
    expect(r.issues).toEqual([]);
    const kg = r.items.reduce((n, x) => n + x.kg!, 0);
    expect(kg).toBeCloseTo(r.items.reduce((n, x) => n + x.metres, 0) * 0.888, 6);
  });
  it('holý a izolovaný vývod mají vlastní materiál', () => {
    const q = buildHouseA();
    expect(earthMaterials(q)).toEqual([CYA, FEZN]);
    expect(earthLeads(q).map((x) => [x.lead.name, x.mm, x.sections[0]!.material])).toEqual([
      ['Holý', 1500, FEZN],
      ['Izolovaný', 1500, CYA],
    ]);
    expect(earthLeads(q).flatMap((x) => x.issues)).toEqual([]);
    const rows = foundationReport(q).rows.filter((x) => x.line.key.includes('FeZn'));
    expect(rows).toHaveLength(2);
    expect(rows.flatMap((x) => x.gaps.filter((g) => g !== 'price'))).toEqual([]);
    expect(rows.reduce((n, x) => n + x.cost.buyQty, 0)).toBe(45);
    expect(earthingCut(q, CYA).totals).toMatchObject({ pieces: 1, usedMm: 1500 });
  });
});
