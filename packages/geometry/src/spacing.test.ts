import { expect, it } from 'vitest';
import { equalSpacing, rowSpacing } from './spacing';

it('mezery mezi hranami různě velkých kusů, včetně obou konců řady', () => {
  const row: [number, number][] = [
    [900, 1400],
    [100, 500],
  ];
  expect(equalSpacing(610, 200, row, 15)?.target).toBe(600);
  expect(equalSpacing(-490, 200, row, 15)?.target).toBe(-500);
  expect(equalSpacing(1790, 200, row, 15)?.target).toBe(1800);
  expect(equalSpacing(1790, 200, row, 5)).toBeUndefined();
  expect(equalSpacing(610, 500, row, 100)).toBeUndefined();
});
it('svislá řada používá nejbližší sousedy a ignoruje vedlejší sloupec', () => {
  const dot = (y: number, x = 100) => ({ x, y, widthMm: 0, heightMm: 0 });
  expect(rowSpacing(dot(715), [dot(100), dot(400), dot(800, 200)], 'y', 20)).toMatchObject({
    target: 700,
    gaps: [
      [
        { x: 100, y: 100 },
        { x: 100, y: 400 },
      ],
      [
        { x: 100, y: 400 },
        { x: 100, y: 700 },
      ],
    ],
  });
});
