import { describe, expect, it } from 'vitest';
import { bendZeta, changeZeta, teeZeta } from './pipe-fittings';
import { frictionFactor } from './sizing';

/** Průtoky příkladů 7-35 a 7-36 z Crane TP-410, jak je uvádí dokumentace knihovny fluids. */
const MERGE = 0.00633 / (0.00633 + 0.018917);
const SPLIT = 0.01583 / (0.01583 + 0.02525);

describe('součinitele místních odporů', () => {
  it('odbočky dají výsledky příkladů Crane', () => {
    expect(teeZeta('merge', 'branch', MERGE, 1, 90)).toBeCloseTo(-0.04044, 5);
    expect(teeZeta('merge', 'run', MERGE, 1, 90)).toBeCloseTo(0.32576, 5);
    expect(teeZeta('split', 'branch', SPLIT, 1, 45)).toBeCloseTo(0.46399, 5);
    expect(teeZeta('split', 'run', SPLIT, 1, 45)).toBeCloseTo(-0.0681, 5);
  });

  it('koleno s třením oblouku dá výsledek příkladu Rennelse', () => {
    const f = frictionFactor(1e5, 0);
    const ratio = 20 / 4.02;
    expect(bendZeta(30, ratio, f) + f * (Math.PI / 6) * ratio).toBeCloseTo(0.11519, 4);
  });

  it('ostřejší a větší ohyb má větší odpor', () => {
    const at = (angle: number, ratio: number) => bendZeta(angle, ratio, 0.025);
    expect(at(0, 1)).toBe(0);
    expect(at(90, 0.5)).toBeGreaterThan(at(90, 1));
    expect(at(90, 1)).toBeGreaterThan(at(90, 3));
    expect(at(90, 1)).toBeGreaterThan(at(45, 1));
    // ostré koleno je blízko lomenému spoji podle téže knihy: 0,42 s + 2,56 s³
    const s = Math.SQRT1_2;
    expect(Math.abs(at(90, 0.5) / (0.42 * s + 2.56 * s ** 3) - 1)).toBeLessThan(0.1);
  });

  it('změna průřezu platí pro menší trubku', () => {
    expect(changeZeta(20, 20)).toBe(0);
    expect(changeZeta(20, 10)).toBeCloseTo(0.375, 9);
    expect(changeZeta(10, 20)).toBeCloseTo(0.5625, 9);
  });
});
