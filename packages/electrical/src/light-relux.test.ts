import { expect, it } from 'vitest';
import { type LightPoint, type LightSource, lightModel, uniformity } from './light-room';

/**
 * Porovnání s RELUX: pokoj 3,00 × 3,84 m, dva pásky po 2 m ve výšce 2,80 m, celkem 3520 lm,
 * udržovací činitel 0,8. Polohy jsou odečtené z výkresu výsledku. Odrazivost a křivku svítivosti
 * podklad neuvádí, použité jsou výchozí předpoklady aplikace. Viz docs/osvetleni.md.
 */
it('stejný pokoj jako v RELUX: průměr do 3 %, válcová osvětlenost do 10 %', () => {
  const [w, d, edge] = [3000, 3837, 450];
  const model = lightModel({
    poly: [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: d },
      { x: 0, y: d },
    ],
    heightMm: 2800,
    reflectance: { ceiling: 0.7, walls: 0.5, floor: 0.2, furniture: 0.5 },
    boxes: [],
    windows: [{ a: { x: 740, y: d }, b: { x: 2240, y: d }, sillMm: 900, headMm: 2400 }],
  });
  const strips = [1045, 3540].map((y): LightSource => ({
    a: { x: 610, y },
    b: { x: 2610, y },
    z: 2799,
    flux: 1760 * 0.8,
    beam: 120,
  }));
  const lux = (z: number, n: LightPoint['n']) => {
    const points = Array.from({ length: 12 * 16 }, (_, i) => ({
      x: edge + (((i % 12) + 0.5) * (w - 2 * edge)) / 12,
      y: edge + ((Math.floor(i / 12) + 0.5) * (d - 2 * edge)) / 16,
      z,
      n,
    }));
    const parts = strips.flatMap((s) => [model.direct(s, points), model.indirect(s, points)]);
    return points.map((_, i) => parts.reduce((sum, v) => sum + v[i]!, 0));
  };
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

  const flat = lux(750, [0, 0, 1]);
  expect(Math.abs(mean(flat) / 134 - 1)).toBeLessThan(0.03);
  expect(Math.abs(Math.min(...flat) / 115 - 1)).toBeLessThan(0.1);
  expect(Math.abs(uniformity(flat)! - 0.86)).toBeLessThan(0.08);

  // válcová osvětlenost je průměr svislých přes všechny směry
  const sides = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4).map((a) =>
    mean(lux(1200, [Math.cos(a), Math.sin(a), 0])),
  );
  expect(Math.abs(mean(sides) / 63 - 1)).toBeLessThan(0.1);
});
