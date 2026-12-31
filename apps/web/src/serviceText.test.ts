import { expect, it } from 'vitest';
import { formatSizes, parseSizes } from './serviceText';

it('řada trubek se přečte a zapíše stejně', () => {
  const sizes = parseSizes('20/15,4; 16 / 12, 25/20')!;
  expect(sizes).toEqual([
    { outerMm: 16, boreMm: 12 },
    { outerMm: 20, boreMm: 15.4 },
    { outerMm: 25, boreMm: 20 },
  ]);
  expect(formatSizes(sizes)).toBe('16/12; 20/15,4; 25/20');
  expect(parseSizes(formatSizes(sizes))).toEqual(sizes);
  expect(formatSizes(parseSizes('125; 100')!)).toBe('100; 125');
  expect(parseSizes('')).toEqual([]);
});

it('nečitelný rozměr a stěna záporné tloušťky se odmítnou', () => {
  for (const text of ['16x2', '16/12,20/16', '12/16', '0', '16/'])
    expect(parseSizes(text), text).toBeNull();
});
