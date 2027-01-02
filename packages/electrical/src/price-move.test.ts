import { createProject, createSeededIdGenerator, execute, movePrice, setPrices } from '@ed/core';
import { describe, expect, it } from 'vitest';
import { lineCost } from './cost';
import { orphanPrices } from './price-move';
import { type BomLine, filterBom } from './project-bom';

const ids = createSeededIdGenerator(1);
const ctx = { ids, actor: 'user' as const };
const key = (...v: unknown[]) => 'foundation:' + JSON.stringify(v);

describe('převod ceny při změně výrobku', () => {
  const old = key('concrete', 'C20/25');
  const next = key('concrete', 'C25/30');
  const lines = [{ key: next }, { key: key('mesh', 'KARI') }, { key: key('rebar', 'B500', 'm') }];
  const p = execute(
    createProject({ name: 'Dům' }, ids),
    setPrices({
      rows: [
        { key: old, price: 2500 },
        { key: key('rebar', 'B500'), price: 30 },
      ],
      date: '2027-01-01',
      source: 'betonárna',
    }),
    ctx,
  ).state;
  it('nabídne jen řádky stejného druhu a jednotky', () => {
    expect(orphanPrices(p, lines)).toEqual([
      { key: old, name: 'C20/25', priceCzk: 2500, to: [next] },
      { key: key('rebar', 'B500'), name: 'B500', priceCzk: 30, to: [] },
    ]);
  });
  it('přenese cenu i s původem a cizí ručně zadanou nepřepíše', () => {
    const moved = execute(p, movePrice({ from: old, to: next }), ctx).state;
    expect(moved.materialPricesCzk).toMatchObject({ [next]: 2500 });
    expect(moved.materialPricesCzk![old]).toBeUndefined();
    expect(moved.priceInfo![next]).toEqual({ date: '2027-01-01', source: 'betonárna' });
    expect(orphanPrices(moved, lines)).toHaveLength(1);
    expect(() => execute(moved, movePrice({ from: key('rebar', 'B500'), to: next }), ctx)).toThrow(
      'už vlastní cenu',
    );
  });
});

describe('cena rolí z nářezu', () => {
  const source = (id: string, qty: number) => ({
    ...{ id, at: { kind: 'floor', id }, roomId: null, qty, missing: 0 },
  });
  const row = {
    ...{ key: 'pipe:["electrode","conductor","FeZn 30 × 4"]', trade: 'electrical', unit: 'm' },
    ...{ qty: 15, missing: 0, priceCzk: null, sources: [source('a', 9), source('b', 6)] },
    spec: { group: 'pipe', medium: 'electrode', kind: 'conductor', sizes: [], angle: null },
    buy: { net: 15, qty: 20, basis: 'plan', czk: 1999 },
  } as unknown as BomLine;
  it('počítá celé role přesně a ruční cena má přednost', () => {
    const plain = createProject({ name: 'Dům' }, ids);
    expect(lineCost(plain, row)).toMatchObject({ source: 'plan', price: 99.95, costCents: 199900 });
    expect(lineCost({ ...plain, materialPricesCzk: { [row.key]: 50 } }, row)).toMatchObject({
      source: 'own',
      costCents: 100000,
    });
  });
  it('části podle zdrojů dají dohromady cenu celku', () => {
    const sum = ['a', 'b']
      .map(
        (id) =>
          lineCost(createProject({ name: 'Dům' }, ids), filterBom([row], (s) => s.id === id)[0]!)
            .costCents!,
      )
      .reduce((a, b) => a + b, 0);
    expect(Math.abs(sum - 199900)).toBeLessThanOrEqual(10);
  });
});
