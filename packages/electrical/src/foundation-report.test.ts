import {
  type Command,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveBarType,
  saveBars,
  saveEarthStock,
  saveFoundationOrder,
  saveFoundationStrip,
  setFoundation,
  setGroupWaste,
  setMaterialPrice,
  updateCostItem,
} from '@ed/core';
import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import { addRoutePath, foundationOrders } from '@ed/geometry';
import { beforeEach, describe, expect, it } from 'vitest';
import { lineCost, projectCost } from './cost';
import { foundationReport, netOf } from './foundation-report';
import { filterBom, projectBom } from './project-bom';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
let floorId: Id;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const report = () => foundationReport(p);
const row = (part: string) => report().rows.find((x) => x.line.key.includes(part))!;
/** Pas průřezu 1 × 1 m, délka je objem. */
const strip = (name: string, m3: number, stage: number | null = null) => {
  const y = (p.foundation?.strips.length ?? 0) * 5000;
  run(
    saveFoundationStrip({
      ...{ name, widthMm: 1000, heightMm: 1000, topMm: 0, concrete: 'C25/30', stage },
      axes: [{ floorId, a: { x: 0, y }, b: { x: m3 * 1000, y } }],
    }),
  );
};

beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  floorId = p.floorOrder[0]!;
});

describe('výkaz základů', () => {
  it('role 15 m na běhy 9 a 6 m je jedna role a dva zdroje, cena stejná všude', () => {
    const material = 'FeZn 30 × 4';
    for (const [y, mm] of [
      [0, 9000],
      [3000, 6000],
    ] as const)
      run(
        addRoutePath({
          floorId,
          points: [
            { x: 0, y },
            { x: mm, y },
          ],
          laying: 'floorConduit',
          zMm: -600,
          pipe: { discipline: 'earthing', medium: 'electrode', material },
        }),
      );
    run(setGroupWaste({ group: 'pipe', pct: 10 }));
    expect(row('conductor')).toMatchObject({
      gaps: ['rolls', 'price'],
      cost: { buyFrom: 'group', buyQty: 16.5 },
    });
    run(
      saveEarthStock({
        material,
        items: [{ name: 'Role', kind: 'pack', mm: 15_000, count: null, priceCzk: null, on: true }],
      }),
    );
    run(setMaterialPrice({ key: row('conductor').line.key, price: 40 }));
    const x = row('conductor');
    expect(x.line.sources).toHaveLength(2);
    expect(x).toMatchObject({
      gaps: [],
      line: { qty: 15 },
      cost: { buyQty: 15, buyFrom: 'plan', wastePct: null, costCents: 60_000 },
      facts: [{ key: 'rolls', values: { name: 'Role', n: 1, mm: 15_000 } }],
    });
    // celý rozpočet stavby počítá z téhož řádku
    const { lines } = projectBom(p, DEFAULT_CATALOG_CZ, { rows: [] } as never);
    expect(projectCost(p, lines).total.costCents).toBe(60_000);
    expect(report()).toMatchObject({ materialCents: 60_000, unpriced: 0, open: 0 });
    // část řádku nákup podle plánu nemá
    const [half] = filterBom([x.line], (s) => s.qty > 7);
    expect(lineCost(p, half!)).toMatchObject({ buyFrom: 'group', buyQty: 9.9 });
  });

  it('10 m³ s rezervou objednávky 5 % a skupiny 10 % je 10,5 m³', () => {
    strip('A', 10);
    run(setGroupWaste({ group: 'foundation', pct: 10 }));
    expect(row('concrete').cost).toMatchObject({ buyQty: 11, buyFrom: 'group' });
    const parts = foundationOrders(p).parts.map((x) => x.key);
    run(saveFoundationOrder({ name: 'Pasy', parts, reservePct: 5 }));
    expect(row('concrete')).toMatchObject({
      cost: { buyQty: 10.5, buyFrom: 'order', wastePct: null },
      facts: [{ key: 'order', values: { net: 10, pct: 5, needed: 10.5, m3: 10.5 } }],
    });
    // vlastní prořez by rezervu objednávky zdvojil
    run(updateCostItem({ key: row('concrete').line.key, wastePct: 20 }));
    expect(row('concrete').cost.buyQty).toBe(10.5);
    run(updateCostItem({ key: row('concrete').line.key, wastePct: null }));
    // část mimo objednávku má dál skupinový prořez
    strip('B', 2, 2);
    expect(row('concrete').cost).toMatchObject({ qty: 12, buyQty: 12.7 });
    expect(report().stages).toEqual([2]);
    expect(netOf(row('concrete').line, (s) => s.part?.stage === 2)).toBe(2);
  });

  it('pruty se kupují po tyčích a plošný prořez se nepřidá, vlastní rezerva ano', () => {
    strip('A', 9);
    run(saveBarType({ name: 'B500B', diameterMm: 10, kgPerM: 0.5, lengthsMm: [10_000] }));
    run(
      saveBars({
        mark: '1',
        typeId: p.foundation!.barTypes[0]!.id,
        targets: [{ kind: 'strip', stripId: p.foundation!.strips[0]!.id, runId: null }],
        placing: {
          ...{ kind: 'along', levels: [{ fromBottomMm: 50, count: 4 }], rows: [] },
          ...{ startAddMm: 0, endAddMm: 0, lapZones: null, staggerMm: null },
        },
      }),
    );
    run(setGroupWaste({ group: 'foundation', pct: 10 }));
    const bars = () => row('B500B');
    expect(bars()).toMatchObject({
      line: { qty: 18, unit: 'kg' },
      cost: { buyQty: 20, buyFrom: 'plan' },
      gaps: ['price'],
    });
    expect(bars().facts).toEqual([
      { key: 'metres', values: { m: 36 } },
      { key: 'bars', values: { n: 4, mm: 10_000 } },
    ]);
    run(updateCostItem({ key: bars().line.key, wastePct: 5 }));
    expect(bars().cost).toMatchObject({ buyQty: 21, wastePct: 5 });
  });

  it('chybějící údaje jsou u řádku a součet je jen z oceněných', () => {
    strip('A', 10);
    run(
      setFoundation({
        slab: { thicknessMm: 100, overhangMm: 0, concrete: '', mesh: 'KARI', meshLayers: 1 },
        outline: {
          kind: 'own',
          polygons: [
            [
              { x: 0, y: 20_000 },
              { x: 10_000, y: 20_000 },
              { x: 10_000, y: 30_000 },
              { x: 0, y: 30_000 },
            ],
          ],
        },
      }),
    );
    run(setMaterialPrice({ key: row('C25/30').line.key, price: 100 }));
    expect(row('["concrete",""]').gaps).toEqual(['mix', 'price']);
    expect(row('"mesh"').gaps).toEqual(['meshPlan', 'price']);
    expect(report()).toMatchObject({ materialCents: 100_000, open: 2 });
  });
});
