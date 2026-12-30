import { expect, it } from 'vitest';
import {
  checkPriceUnit,
  convertVat,
  guessPriceColumns,
  matchPrices,
  parsePrice,
  parsePriceUnit,
  priceVat,
  readPriceRows,
  searchPrices,
} from './price-list';

const target = (key: string, name: string, unit = 'ks', codes: string[] = []) => ({
  key,
  names: [name],
  unit,
  codes,
});

it('hlavička se najde i pod nadpisem a cena za jednotku má přednost před celkem', () => {
  const rows = [
    ['Velkoobchod s.r.o.'],
    [],
    ['Obj. kód', 'Název zboží', 'MJ', 'Cena celkem', 'Cena za MJ bez DPH'],
    ['A1', 'x', 'ks', 200, 100],
  ];
  expect(guessPriceColumns(rows)).toEqual({
    header: 2,
    columns: { key: null, code: 0, name: 1, unit: 2, price: 4 },
  });
  expect(guessPriceColumns([['a', 1]]).header).toBe(-1);
});

it('částky česky, anglicky i s měnou; cizí měna a text cenou nejsou', () => {
  expect(
    ['1 234,50 Kč', '1.234,50', '1,234.50', '12.5', '99,-', 7].map((v) => parsePrice(v)),
  ).toEqual([1234.5, 1234.5, 1234.5, 12.5, 99, 7]);
  expect(['12 €', 'na dotaz', '', null, -5, '1.250'].map((v) => parsePrice(v))).toEqual(
    Array(6).fill(null),
  );
});

it('cena za sto metrů se přepočte na metr, cizí jednotka se pozná', () => {
  expect(parsePriceUnit('100 m')).toEqual({ unit: 'm', per: 100 });
  expect(parsePriceUnit('KS')).toEqual({ unit: 'ks', per: 1 });
  expect(parsePriceUnit('m2')).toEqual({ unit: 'm²', per: 1 });
  expect(parsePriceUnit('bal.')).toBeNull();
  const { rows, skipped } = readPriceRows(
    [
      ['Název', 'MJ', 'Cena'],
      ['CYKY-J 3x1,5', '100 m', '1 850,00'],
      ['Krabice', 'bal', 90],
      ['Oddíl elektro', null, null],
      [],
    ],
    0,
    { key: null, code: null, name: 0, unit: 1, price: 2 },
  );
  expect(skipped).toBe(1);
  expect(rows.map((r) => [r.line, r.price])).toEqual([
    [2, 18.5],
    [3, 90],
  ]);
  expect(checkPriceUnit(rows[0]!, 'm')).toBe('same');
  expect(checkPriceUnit(rows[0]!, 'ks')).toBe('other');
  expect(checkPriceUnit(rows[1]!, 'ks')).toBe('other');
  expect(checkPriceUnit({ ...rows[1]!, unit: '' }, 'ks')).toBe('missing');
});

it('přiřadí podle klíče, kódu a názvu; podobný název jen navrhne a jiný průřez ne', () => {
  const row = (name: string, code = '', key = '') => ({
    line: 1,
    key,
    code,
    name,
    unit: '',
    price: 1,
  });
  const rows = [
    row('něco jiného', '', 'device:A'),
    row('Zásuvka bílá', '5519A-A02357 B'),
    row('KABEL CYKY-J 3x1,5'),
    row('Kabel CYKY-J 3x2,5 kruh'),
    row('Jistič 3P B 16 A Eaton'),
  ];
  expect(
    matchPrices(
      [
        target('device:A', 'Vypínač'),
        target('device:B', 'Zásuvka', 'ks', ['5519a-a02357 b']),
        target('cable:1', 'Kabel CYKY-J 3×1,5', 'm'),
        target('cable:2', 'Kabel CYKY-J 3×2,5', 'm'),
        target('cable:3', 'Kabel CYKY-J 5×2,5', 'm'),
        target('box:x', 'Krabice'),
      ],
      rows,
    ).map((m) => [m.row, m.by]),
  ).toEqual([
    [0, 'key'],
    [1, 'code'],
    [2, 'name'],
    [3, 'similar'],
    [null, null],
    [null, null],
  ]);
});

it('DPH se přepočte jen mezi různými základy', () => {
  expect(convertVat(100, 'excl', 'incl', 21)).toBe(121);
  expect(convertVat(121, 'incl', 'excl', 21)).toBe(100);
  expect(convertVat(99.99, 'incl', 'incl', 21)).toBe(99.99);
});

it('zápisy stejného kabelu se sejdou a kratší název položky stačí', () => {
  const row = (name: string) => ({ line: 1, key: '', code: '', name, unit: 'm', price: 1 });
  const own = {
    key: 'cable:1',
    names: ['Kabel CYKY-J 3×1,5', 'CYKY-J 3×1,5'],
    codes: [],
    unit: 'm',
  };
  for (const name of ['CYKY-J 3 x 1,5 mm2', 'CYKY-J 3x1.5'])
    expect(matchPrices([own], [row(name)])[0]!.by).toBe('name');
  expect(matchPrices([own], [row('CYKY 3Jx1,5')])[0]!.by).toBe('similar');
});

it('základ DPH z hlavičky', () => {
  expect(
    ['Cena bez DPH', 'Cena s DPH', 'Cena vč. DPH', 'cena včetně DPH', 'Cena'].map(priceVat),
  ).toEqual(['excl', 'incl', 'incl', 'incl', null]);
});

it('ruční hledání v ceníku podle názvu i kódu', () => {
  const rows = ['Zásuvka bílá', 'Zásuvka IP44', 'Kabel 3x1,5'].map((name, i) => ({
    line: i,
    key: '',
    code: 'K' + i,
    name,
    unit: '',
    price: 1,
  }));
  expect(searchPrices(rows, 'zasuvky')).toEqual([0, 1]);
  expect(searchPrices(rows, 'zásuvka', 1)).toEqual([0]);
  expect(searchPrices(rows, 'k2 3×1,5')).toEqual([2]);
  expect(searchPrices(rows, ' ')).toEqual([]);
});

it('cena výrobku se nenabídne k jeho montáži ani naopak', () => {
  const row = (name: string) => ({ line: 1, key: '', code: '', name, unit: 'ks', price: 1 });
  const by = (own: string, file: string) => matchPrices([target('x', own)], [row(file)])[0]!.by;
  expect(by('Montáž – Zásuvka 230 V', 'Zásuvka 230 V')).toBeNull();
  expect(by('Zásuvka 230 V', 'Montáž zásuvka 230 V')).toBeNull();
  expect(by('Montáž – Zásuvka 230 V', 'Montáž zásuvka 230 V bílá')).toBe('similar');
});
