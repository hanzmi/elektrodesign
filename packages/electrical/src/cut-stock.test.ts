import { describe, expect, it } from 'vitest';
import { cutStock } from './cut-stock';

const pieces = (...mm: number[]) => mm.map((v, id) => ({ id, mm: v }));

describe('dělení rolí a tyčí', () => {
  it('najde nejmenší počet i tam, kde prosté skládání podle velikosti nestačí', () => {
    const tight = cutStock(pieces(6, 5, 5, 4, 3, 3, 2, 2), 10);
    expect(tight.units).toBe(3);
    expect(tight.optimal).toBe(true);
    for (const b of tight.bins)
      expect(b.pieces.reduce((s, p) => s + p.mm, 0) + b.leftMm).toBeCloseTo(b.mm);
  });

  it('každý kus je v plánu právě jednou', () => {
    const plan = cutStock(pieces(3200, 1800, 2500, 2400, 900), 5000);
    expect(plan.bins.flatMap((b) => b.pieces.map((p) => p.id)).sort()).toEqual([0, 1, 2, 3, 4]);
    expect(plan.units).toBe(3);
  });

  it('nejdřív využije zbytky ze skladu', () => {
    const plan = cutStock(pieces(3000, 1900), 5000, [2000]);
    expect(plan.units).toBe(1);
    expect(plan.bins.find((b) => b.stock === 'offcut')).toMatchObject({ mm: 2000, leftMm: 100 });
    expect(cutStock(pieces(1900), 5000, [2000]).units).toBe(0);
  });

  it('kus delší než role se složí a spočítá spoje', () => {
    const plan = cutStock(pieces(12000, 3000), 5000);
    expect(plan.units).toBe(3);
    expect(plan.splices.get(0)).toBe(2);
    expect(plan.splices.has(1)).toBe(false);
  });

  it('velký počet kusů skončí včas a neztratí žádný', () => {
    const many = pieces(...Array.from({ length: 80 }, (_, i) => 700 + ((i * 377) % 2900)));
    const plan = cutStock(many, 5000);
    expect(plan.bins.flatMap((b) => b.pieces)).toHaveLength(80);
    expect(plan.units * 5000).toBeGreaterThanOrEqual(many.reduce((s, p) => s + p.mm, 0));
  });

  it('tisíce kusů spočítá odhadem a řekne, že nejmenší počet není ověřený', () => {
    const many = Array.from({ length: 10_000 }, (_, i) => ({
      id: i,
      mm: [1400, 1250, 2300][i % 3]!,
    }));
    const plan = cutStock(many, 6000);
    expect(plan.bins.reduce((n, b) => n + b.pieces.length, 0)).toBe(10_000);
    expect(plan.optimal).toBe(false);
  });
});
