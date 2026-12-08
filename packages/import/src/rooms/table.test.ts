import { describe, expect, it } from 'vitest';
import type { PdfText } from '../pdf/types';
import { parseRoomTable } from './table';

const tx = (str: string, x: number, y: number, sizePt = 12): PdfText => ({
  str,
  at: { x, y },
  angleDeg: 0,
  sizePt,
});

/**
 * Syntetická tabulka místností se strukturou jako v Allplanu (dum-01, smyšlené hodnoty):
 * hlavička ve dvou řádcích, jednotka „m“ s horním indexem „2“ zvlášť, dva sloupce m²
 * (podlaha, strop) a pod nimi plocha stěn a obvod „… m“ o řádek níž.
 */
function table(): PdfText[] {
  const t: PdfText[] = [
    tx('LEGENDA MÍSTNOSTÍ', 600, 200, 18),
    tx('OZN.', 400, 247),
    tx('NÁZEV MÍSTNOSTI', 455, 247),
    tx('SV.V.', 578, 241),
    tx('(m)', 584, 253),
    tx('PODLAHA', 644, 237),
    tx('m', 750, 237),
    tx('2', 760, 231, 8),
    tx('POVRCHY', 643, 258),
    tx('m', 750, 258),
    tx('2', 760, 252, 8),
    tx('STROP', 819, 237),
    tx('m', 917, 237),
    tx('2', 927, 231, 8),
  ];
  const rows: [string, string, string, string, string][] = [
    ['1', 'ZÁDVEŘÍ', '2,60', '8,20', '21,00'],
    ['2', 'OBÝVACÍ POKOJ S KK', '2,60', '35,50', '50,10'],
    ['3', 'KOUPELNA S WC', '2,50', '6,40', '25,30'],
  ];
  rows.forEach(([num, name, h, area, walls], i) => {
    const y = 291 + i * 42.5;
    t.push(
      tx(num, 401, y, 18),
      tx(name, 450, y - 1, 14),
      tx(h, 584, y),
      tx('DLAŽBA', 631, y - 13, 10),
      tx(area, 746, y - 12, 10),
      tx(area, 914, y - 14, 10),
      tx(walls, 914, y + 8, 10),
      tx('12,50 m', 741, y + 9, 10),
      tx('2', 767, y + 5, 6),
    );
  });
  // jiné texty na listu: kóty v půdorysu, razítko
  t.push(tx('3750', 100, 400), tx('1', 120, 420), tx('M 1:50', 900, 900));
  return t;
}

describe('tabulka místností', () => {
  it('řádky podle sloupce čísla: číslo, název, světlá výška, plocha podlahy', () => {
    const rows = parseRoomTable(table());
    expect(rows.map((r) => [r.number, r.name, r.clearHeightMm, r.areaM2])).toEqual([
      ['1', 'ZÁDVEŘÍ', 2600, 8.2],
      ['2', 'OBÝVACÍ POKOJ S KK', 2600, 35.5],
      ['3', 'KOUPELNA S WC', 2500, 6.4],
    ]);
  });

  it('vrátí i ostatní hodnoty v m² (plocha stěn) jako náhradní kandidáty, první je horní', () => {
    const rows = parseRoomTable(table());
    expect(rows[0]!.areaCandidatesM2).toEqual([8.2, 21]);
    expect(rows[2]!.areaCandidatesM2).toEqual([6.4, 25.3]);
  });

  it('hlavička „PLOCHA“ a „Č.“, výška v mm, název přes dva texty', () => {
    const rows = parseRoomTable([
      tx('Č.', 100, 100),
      tx('NÁZEV', 140, 100),
      tx('SVĚTLÁ VÝŠKA', 300, 100),
      tx('PLOCHA', 400, 100),
      tx('1.01', 100, 130),
      tx('Pokoj', 140, 130),
      tx('pro hosty', 175, 130),
      tx('2600', 300, 130),
      tx('14,2', 400, 130),
      tx('1.02', 100, 150),
      tx('Šatna', 140, 150),
      tx('2600', 300, 150),
      tx('4.5', 400, 150),
    ]);
    expect(rows.map((r) => [r.number, r.name, r.clearHeightMm, r.areaM2])).toEqual([
      ['1.01', 'Pokoj pro hosty', 2600, 14.2],
      ['1.02', 'Šatna', 2600, 4.5],
    ]);
  });

  it('bez hlavičky tabulky nic', () => {
    expect(parseRoomTable([tx('101', 10, 10), tx('12,60', 50, 10)])).toEqual([]);
  });

  it('vlastní slovník hlaviček (jiný CAD program)', () => {
    const texts = [
      tx('ROOM', 100, 100),
      tx('NAME', 140, 100),
      tx('AREA', 300, 100),
      tx('7', 100, 130),
      tx('Hall', 140, 130),
      tx('9.5', 300, 130),
    ];
    expect(parseRoomTable(texts)).toEqual([]);
    const rows = parseRoomTable(texts, {
      number: ['ROOM'],
      name: ['NAME'],
      height: ['HEIGHT'],
      area: ['AREA'],
    });
    expect(rows.map((r) => [r.number, r.name, r.clearHeightMm, r.areaM2])).toEqual([
      ['7', 'Hall', null, 9.5],
    ]);
  });
});
