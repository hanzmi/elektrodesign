import { expect, it } from 'vitest';
import { formatNumber, outOf, parseNumber, splitUnit } from './number';

const value = (text: string, unit?: string) => {
  const r = parseNumber(text, unit);
  return r.ok ? r.value : 'bad';
};

it('čte čárku, tečku, mezery, minus i vloženou jednotku', () => {
  expect(value('362,5')).toBe(362.5);
  expect(value('362.5')).toBe(362.5);
  expect(value(' 1 234,50 Kč', 'Kč')).toBe(1234.5);
  expect(value('1\u00a0200 mm', 'mm')).toBe(1200);
  expect(value('\u221212,5')).toBe(-12.5);
  expect(value('0')).toBe(0);
  expect(value('2,')).toBe(2);
  expect(value(',5')).toBe(0.5);
  expect(value('  ')).toBeNull();
});

it('nejednoznačný nebo cizí text odmítne', () => {
  for (const bad of ['1.234,5', '1,2,3', '-', 'abc', '10 cm', '1e3', '--5', 'NaN'])
    expect(value(bad, 'mm')).toBe('bad');
});

it('zobrazí celou přesnost česky a bez zbytků počítání', () => {
  expect(formatNumber(362.5)).toBe('362,5');
  expect(formatNumber(0.1 + 0.2)).toBe('0,3');
  expect(formatNumber(12500)).toBe('12500');
  expect(formatNumber(0)).toBe('0');
  expect(formatNumber(null)).toBe('');
  expect(formatNumber(NaN)).toBe('');
  expect(formatNumber(1e-8)).not.toBe('0');
});

it('jednotku oddělí jen od popisku, který ji opravdu má', () => {
  expect(splitUnit('Výška (mm)')).toEqual({ name: 'Výška', unit: 'mm' });
  expect(splitUnit('Azimut (0 jih, 90 západ)')).toEqual({ name: 'Azimut (0 jih, 90 západ)' });
});

it('řekne, kterou mez hodnota porušila', () => {
  expect(outOf(0, { above: 0 })).toEqual({ key: 'above', limit: 0 });
  expect(outOf(-1, { min: 0 })).toEqual({ key: 'min', limit: 0 });
  expect(outOf(101, { max: 100 })).toEqual({ key: 'max', limit: 100 });
  expect(outOf(100, { below: 100 })).toEqual({ key: 'below', limit: 100 });
  expect(outOf(0, { min: 0, max: 1 })).toBeNull();
});
