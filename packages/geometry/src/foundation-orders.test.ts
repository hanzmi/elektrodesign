import {
  type Command,
  type FoundationSupply,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  removeFoundationOrder,
  removeFoundationStrip,
  saveFoundationOrder,
  saveFoundationStrip,
  setFoundation,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { foundationTakeoff } from './foundation';
import { foundationOrders, supplyOf } from './foundation-orders';

const supply = (c: Partial<FoundationSupply>): FoundationSupply => ({
  basis: 'factor',
  value: 1.2,
  densityTm3: 1.6,
  note: '',
  reservePct: 0,
  stepT: null,
  truckM3: 10,
  truckT: 14,
  ...c,
});

describe('dovoz štěrku', () => {
  it('15,6 m³ × 1,2 × 1,6 t/m³ = 29,952 t na 3 jízdy, poslední 1,952 t', () => {
    expect(supplyOf(15.6, supply({}))).toMatchObject({
      looseM3: expect.closeTo(18.72, 9),
      tons: expect.closeTo(29.952, 9),
      missing: [],
      trips: { count: 3, fullT: 14, fullM3: 8.75, lastT: expect.closeTo(1.952, 9) },
    });
  });
  it('sednutí a přirážka nejsou totéž', () => {
    expect(supplyOf(8, supply({ basis: 'settlement', value: 20 })).looseM3).toBeCloseTo(10, 9);
    expect(supplyOf(8, supply({ basis: 'surcharge', value: 20 })).looseM3).toBeCloseTo(9.6, 9);
  });
  it('bez hustoty nebo nosnosti neurčí tuny ani jízdy a řekne proč', () => {
    const x = supplyOf(8, supply({ densityTm3: null, truckT: null }));
    expect(x).toMatchObject({ tons: null, orderT: null, trips: null });
    expect(x.orderM3).toBeCloseTo(9.6, 9);
    expect(x.missing).toEqual(['density', 'truck']);
  });
  it('bez přepočtu od dodavatele nic nepočítá', () => {
    expect(supplyOf(8, supply({ value: null }))).toMatchObject({
      looseM3: null,
      orderT: null,
      missing: ['value'],
    });
  });
  it('přímá spotřeba, rezerva a zaokrouhlení dodavatele jednou', () => {
    const x = supplyOf(10, supply({ basis: 'direct', value: 2, reservePct: 5, stepT: 0.5 }));
    expect(x).toMatchObject({ looseM3: null, tons: 20, orderT: 21 });
    expect(x.trips).toMatchObject({ count: 2, lastT: expect.closeTo(7, 9) });
  });
});

describe('objednávky betonu', () => {
  let p: Project;
  let ids: ReturnType<typeof createSeededIdGenerator>;
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  /** Pas průřezu 1 × 1 m, délka je objem. */
  const strip = (name: string, m3: number, c: { concrete?: string; stage?: number } = {}) =>
    run(
      saveFoundationStrip({
        name,
        widthMm: 1000,
        heightMm: 1000,
        topMm: 0,
        concrete: 'C25/30',
        ...c,
        axes: [
          {
            floorId: p.floorOrder[0]!,
            a: { x: 0, y: p.foundation ? p.foundation.strips.length * 5000 : 0 },
            b: { x: m3 * 1000, y: p.foundation ? p.foundation.strips.length * 5000 : 0 },
          },
        ],
      }),
    );
  const keys = () => foundationOrders(p).parts.map((x) => x.key);
  beforeEach(() => {
    ids = createSeededIdGenerator(1);
    p = createProject({ name: 'Dům' }, ids);
    run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  });

  it('12,05 m³ s rezervou 5 % a krokem 0,5 m³ = 13 m³ na 8 + 5', () => {
    strip('Pas', 12.05);
    run(
      saveFoundationOrder({
        name: 'Pasy',
        parts: keys(),
        reservePct: 5,
        stepM3: 0.5,
        truckM3: 8,
      }),
    );
    const [x] = foundationOrders(p).orders;
    expect(x).toMatchObject({
      neededM3: expect.closeTo(12.6525, 9),
      orderM3: 13,
      trips: { count: 2, full: 8, last: 5 },
      issues: [],
    });
    // ruční oprava potřebuje důvod a výkaz nemění
    const { id } = x!.order;
    expect(() => run(saveFoundationOrder({ id, overrideM3: 14 }))).toThrow('důvod');
    run(saveFoundationOrder({ id, overrideM3: 14, reason: 'zkušenost z minula' }));
    expect(foundationOrders(p).orders[0]).toMatchObject({ orderM3: 14, roundedM3: 13 });
    expect(foundationTakeoff(p).strips[0]!.concreteM3).toBeCloseTo(12.05, 9);
  });
  it('2,1 + 1,1 m³ společně 3,5 m³, zvlášť 2,5 a 1,5 m³', () => {
    strip('A', 2.1);
    strip('B', 1.1);
    const [a, b] = keys();
    run(saveFoundationOrder({ name: '1', parts: [a!, b!], stepM3: 0.5 }));
    expect(foundationOrders(p).orders.map((x) => x.orderM3)).toEqual([3.5]);
    // část se přesune, nikdy není ve dvou objednávkách
    run(saveFoundationOrder({ name: '2', parts: [b!], stepM3: 0.5 }));
    expect(foundationOrders(p).orders.map((x) => x.orderM3)).toEqual([2.5, 1.5]);
    expect(foundationOrders(p).free).toEqual([]);
  });
  it('etapy zůstanou oddělené, různé směsi a zmizelá část se ohlásí', () => {
    strip('A', 2, { stage: 1 });
    strip('B', 3, { concrete: 'C16/20' });
    run(
      setFoundation({
        outline: {
          kind: 'own',
          polygons: [
            [
              { x: 0, y: 20_000 },
              { x: 10_000, y: 20_000 },
              { x: 10_000, y: 30_000 },
            ],
          ],
        },
        slab: { thicknessMm: 100, overhangMm: 0, concrete: '', mesh: '', meshLayers: 1 },
      }),
    );
    expect(foundationOrders(p).parts).toMatchObject([
      { stage: 1, concrete: 'C25/30' },
      { stage: null, concrete: 'C16/20' },
      { key: 'slab', volumeM3: expect.closeTo(5, 9) },
    ]);
    run(saveFoundationOrder({ name: 'Vše', parts: keys() }));
    expect(foundationOrders(p).orders[0]!.issues).toEqual(['mixed', 'noMix']);
    run(removeFoundationStrip({ id: p.foundation!.strips[1]!.id }));
    expect(foundationOrders(p).orders[0]).toMatchObject({
      issues: ['mixed', 'noMix', 'lost'],
      baseM3: expect.closeTo(7, 9),
    });
    run(removeFoundationOrder({ id: p.foundation!.orders[0]!.id }));
    expect(foundationOrders(p).free).toHaveLength(2);
  });
  it('výplň tvarovek bez spotřeby na kus objednávku neúplní', () => {
    strip('A', 2);
    const { id } = p.foundation!.strips[0]!;
    run(
      saveFoundationStrip({
        id,
        blocks: { name: 'T', lengthMm: 500, heightMm: 250, concreteM3: null },
      }),
    );
    run(saveFoundationOrder({ name: 'Výplň', parts: keys() }));
    expect(foundationOrders(p)).toMatchObject({
      parts: [{ kind: 'fill', volumeM3: null }],
      orders: [{ issues: ['unknown'] }],
    });
  });
  it('vrstva s vlastním přesahem má vlastní plochu i výkop', () => {
    run(
      setFoundation({
        outline: {
          kind: 'own',
          polygons: [
            [
              { x: 0, y: 0 },
              { x: 10_000, y: 0 },
              { x: 10_000, y: 8000 },
              { x: 0, y: 8000 },
            ],
          ],
        },
        layers: [
          { name: 'Štěrk 8/16', thicknessMm: 100 },
          { name: 'Štěrk 16/32', thicknessMm: 100, overhangMm: 500 },
        ],
        groundMm: 0,
      }),
    );
    const t = foundationTakeoff(p);
    expect(t.layers.map((l) => l.volumeM3)).toEqual([expect.closeTo(8, 9), expect.closeTo(9.9, 9)]);
    // jáma je v celé hloubce široká jako nejspodnější vrstva
    expect(t.excavationM3).toBeCloseTo(99 * 0.2, 9);
  });
});
