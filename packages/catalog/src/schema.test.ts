import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CATALOG_CZ, mergeCatalog } from './default';
import { CATALOG_CATEGORIES, catalogItemSchema, catalogSchema, framePitchMm } from './schema';
import { detectDelimiter, importCatalogCsv, parseCsv } from './csv';

describe('catalogItemSchema', () => {
  it('přijme minimální položku, doplní výchozí hodnoty a odmítne neznámou montáž', () => {
    const item = {
      code: 'X1',
      category: 'socket',
      manufacturer: 'Schneider',
      name: 'Zásuvka',
      mounting: 'wall',
    };
    const parsed = catalogItemSchema.parse(item);
    expect(parsed).toMatchObject({ ...item, orderCode: null, priceCzk: null, frameSlots: 1 });
    expect(() => catalogItemSchema.parse({ ...item, mounting: 'roof' })).toThrow();
  });

  it('katalog odmítne dvakrát stejný kód', () => {
    const item = catalogItemSchema.parse({
      code: 'X1',
      category: 'socket',
      manufacturer: 'A',
      name: 'Z',
      mounting: 'wall',
    });
    const r = catalogSchema.safeParse({
      market: 'CZ',
      version: '1',
      series: [],
      items: [item, item],
    });
    expect(r.success).toBe(false);
  });
});

describe('C1: výchozí katalog CZ', () => {
  it('projde validací a pokryje všechny kategorie Modulu 2', () => {
    expect(DEFAULT_CATALOG_CZ.market).toBe('CZ');
    const cats = new Set(DEFAULT_CATALOG_CZ.items.map((i) => i.category));
    for (const c of CATALOG_CATEGORIES) expect(cats, c).toContain(c);
    const makers = new Set(DEFAULT_CATALOG_CZ.items.map((i) => i.manufacturer));
    for (const m of ['Schneider Electric', 'Legrand', 'Jung', 'MDT']) expect(makers).toContain(m);
  });

  it('objednací kódy a ceny nevymýšlí (null, doplní CSV)', () => {
    for (const i of DEFAULT_CATALOG_CZ.items) {
      expect(i.orderCode, i.code).toBeNull();
      expect(i.priceCzk, i.code).toBeNull();
    }
  });

  it('výchozí kabely podle tabulky Modulu 2', () => {
    const cable = (code: string) =>
      DEFAULT_CATALOG_CZ.items.find((i) => i.code === code)!.defaultCable;
    expect(cable('SU-ZAS-1')).toBe('CYKY-J 3×2,5');
    expect(cable('GEN-ZAS400-32')).toBe('CYKY-J 5×6');
    expect(cable('GEN-ZAL-MOTOR')).toBe('CYKY-J 4×1,5');
    expect(cable('MDT-KNX-PIR')).toBe('J-Y(St)Y 2×2×0,8');
  });

  it('rozteč rámečku z řady, jinak 71 mm; vlastní položka nahradí položku trhu', () => {
    const unica = DEFAULT_CATALOG_CZ.items.find((i) => i.code === 'SU-ZAS-1')!;
    const legrand = DEFAULT_CATALOG_CZ.items.find((i) => i.code === 'LG-ZAS-1')!;
    expect(framePitchMm(DEFAULT_CATALOG_CZ, unica)).toBe(71);
    expect(framePitchMm({ series: [] }, legrand)).toBe(71);
    const merged = mergeCatalog(DEFAULT_CATALOG_CZ, [{ ...unica, orderCode: 'MGU3.037.18' }]);
    expect(merged.items.find((i) => i.code === 'SU-ZAS-1')!.orderCode).toBe('MGU3.037.18');
    expect(merged.items).toHaveLength(DEFAULT_CATALOG_CZ.items.length);
  });
});

describe('C2: import CSV', () => {
  const fixture = readFileSync(
    new URL('../../../fixtures/catalog/vlastni-polozky.csv', import.meta.url),
    'utf8',
  );

  it('rozdělí pole s uvozovkami a pozná oddělovač', () => {
    expect(detectDelimiter('a;b;c')).toBe(';');
    expect(detectDelimiter('a,b,c')).toBe(',');
    expect(parseCsv('a;"b;""c"""\r\n\r\n1;2\n', ';')).toEqual([
      { line: 1, cells: ['a', 'b;"c"'] },
      { line: 3, cells: ['1', '2'] },
    ]);
  });

  it('české hlavičky, BOM, desetinná čárka; chybné řádky nahlásí s číslem řádku', () => {
    const r = importCatalogCsv(fixture);
    expect(r.items.map((i) => i.code)).toEqual(['X-ZAS-1', 'X-SPOR', 'X-SV']);
    expect(r.items[0]).toMatchObject({
      category: 'socket',
      name: 'Zásuvka; s víčkem',
      orderCode: 'ABC-123',
      priceCzk: 1234.5,
      mounting: 'wall',
      series: 'Řada 1',
      electrical: { phases: 1, circuitKind: 'socket', ownCircuit: false, powerW: null },
      defaultCable: 'CYKY-J 3×2,5',
    });
    expect(r.items[1]!.electrical).toMatchObject({ powerW: 7500, phases: 3, ownCircuit: true });
    expect(r.items[2]).toMatchObject({ category: 'luminaire', mounting: 'ceiling' });
    expect(r.items[2]!.electrical!.powerW).toBe(12.5);
    expect(r.errors).toEqual([
      { line: 4, column: 'category', message: '„letadlo“ není povolená hodnota.' },
      { line: 6, column: 'code', message: 'Kód X-ZAS-1 je v souboru dvakrát.' },
      { line: 7, column: 'phases', message: 'Fáze jsou 1 nebo 3.' },
    ]);
  });

  it('chybějící povinný sloupec a prázdný soubor', () => {
    expect(importCatalogCsv('code,name\nA,B').errors).toEqual([
      { line: 1, column: 'category', message: 'Chybí povinný sloupec.' },
      { line: 1, column: 'manufacturer', message: 'Chybí povinný sloupec.' },
      { line: 1, column: 'mounting', message: 'Chybí povinný sloupec.' },
    ]);
    expect(importCatalogCsv('').errors).toHaveLength(1);
  });

  it('anglické hlavičky s čárkou', () => {
    const r = importCatalogCsv(
      'code,category,manufacturer,name,mounting,busCurrentMa,channels\nK1,knxSensor,MDT,PIR,ceiling,"10,5",2',
    );
    expect(r.errors).toEqual([]);
    expect(r.items[0]!.knx).toEqual({ busCurrentMa: 10.5, channels: 2 });
    expect(r.items[0]!.ports).toEqual([{ type: 'knx', cores: null, cableTypes: [] }]);
  });
});
