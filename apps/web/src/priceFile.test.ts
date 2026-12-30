import { setPrices, type Id, type Project } from '@ed/core';
import { matchPrices, priceTarget, readPriceRows, type BomLine } from '@ed/electrical';
import { writeXlsx } from '@ed/io';
import { expect, it } from 'vitest';
import { bomName, pricingSheet } from './bomView';
import i18n from './i18n';
import { columnChoices, readPriceSheets } from './priceFile';

const line = (key: string, spec: BomLine['spec'], unit: BomLine['unit'] = 'ks'): BomLine => ({
  key,
  spec,
  unit,
  trade: 'electrical',
  qty: 2,
  missing: 0,
  priceCzk: null,
  sources: [
    { id: 'x' as Id, at: { kind: 'device', id: 'x' as Id }, roomId: null, qty: 2, missing: 0 },
  ],
});
const lines = [
  line('cable:CYKY-J 3×1,5', { group: 'cable', cableType: 'CYKY-J 3×1,5' }, 'm'),
  line('work:hole', { group: 'work', job: 'hole' }),
];
const sheets = (bytes: Uint8Array) => {
  const read = readPriceSheets(bytes);
  if (typeof read === 'string') throw new Error(read);
  return read;
};

it('podklad k ocenění se načte zpět podle klíče i se základem DPH', () => {
  for (const mode of ['selfBuild', 'company'] as const) {
    const p = { costSettings: { mode } } as Project;
    const out = pricingSheet(p, lines, i18n.t);
    // dodavatel doplní ceny
    out.rows[1]![4] = 18.5;
    out.rows[2]![4] = 90;
    const [sheet] = sheets(writeXlsx([out]));
    expect(sheet!.vat).toBe(mode === 'company' ? 'excl' : 'incl');
    const { rows, skipped } = readPriceRows(sheet!.rows, sheet!.header, sheet!.columns);
    expect(skipped).toBe(0);
    expect(
      matchPrices(
        lines.map((l) => priceTarget(l, bomName(l, i18n.t))),
        rows,
      ).map((m) => [m.by, rows[m.row!]!.price]),
    ).toEqual([
      ['key', 18.5],
      ['key', 90],
    ]);
    expect(() =>
      setPrices({ rows: [{ key: rows[0]!.key, price: 1 }], date: '2026-01-01', source: '' }),
    ).not.toThrow();
  }
});

it('CSV velkoobchodu: hlavička pod nadpisem, základ z poznámky nad ní a volby sloupců', () => {
  const csv = 'Ceník bez DPH;;\nKód;Název;Cena\nA1;CYKY-J 3x1,5;18,50\n';
  const [sheet] = sheets(new TextEncoder().encode(csv));
  expect(sheet).toMatchObject({ header: 1, vat: 'excl' });
  expect(columnChoices(sheet!)).toEqual(['A · Kód', 'B · Název', 'C · Cena']);
});

it('nečitelný a prázdný soubor vrátí důvod', () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  expect(readPriceSheets(bytes('%PDF-1.7 x'))).toBe('not-xlsx');
  expect(readPriceSheets(bytes('a\0b'))).toBe('not-xlsx');
  expect(readPriceSheets(bytes('PK rozbitý'))).toBe('not-xlsx');
  expect(readPriceSheets(bytes('\n\n'))).toBe('empty');
});
