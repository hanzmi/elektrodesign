import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CATALOG_CZ, LEGACY_CATALOG_CODES, mergeCatalog } from './default';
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
    // Obecné položky zůstávají bez výrobce.
    for (const i of DEFAULT_CATALOG_CZ.items) {
      if (i.manufacturer === 'Ubiquiti') {
        expect(i.series).toBe('UniFi');
        expect(i.lowVoltage?.poeW).toBeGreaterThan(0);
        expect(i.datasheetUrl).toContain('https://techspecs.ui.com/');
        continue;
      }
      expect(i.manufacturer, i.code).toBeNull();
      expect(i.series, i.code).toBeNull();
    }
    expect(DEFAULT_CATALOG_CZ.series).toEqual([]);
  });

  it('značky z legendy výkresu u zásuvek, spínačů a vývodů', () => {
    const sym = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code)!.symbol;
    expect(sym('GEN-ZAS-1')).toBe('socket');
    expect(sym('GEN-ZAS-2')).toBe('socket2');
    expect(sym('GEN-ZAS-IP44')).toBe('socketIp44');
    expect(sym('GEN-ZAS400-16')).toBe('socket400');
    expect(['GEN-SP-1', 'GEN-SP-5', 'GEN-SP-6', 'GEN-SP-7'].map(sym)).toEqual([
      'switch1',
      'switch5',
      'switch6',
      'switch7',
    ]);
    expect(sym('GEN-SV-STROP')).toBe('lightOutlet3');
    expect(sym('GEN-PP-WALLBOX')).toBe('cableOutlet');
  });

  it('staré kódy podle výrobců ukazují na existující obecnou položku', () => {
    const codes = new Set(DEFAULT_CATALOG_CZ.items.map((i) => i.code));
    for (const [old, code] of Object.entries(LEGACY_CATALOG_CODES)) {
      expect(codes.has(code), `${old} → ${code}`).toBe(true);
      expect(codes.has(old), old).toBe(false);
    }
    expect(LEGACY_CATALOG_CODES['SU-ZAS-1']).toBe('GEN-ZAS-1');
  });

  it('objednací kódy a ceny nevymýšlí (null, doplní CSV)', () => {
    for (const i of DEFAULT_CATALOG_CZ.items) {
      expect(i.orderCode, i.code).toBe(i.manufacturer === 'Ubiquiti' ? i.code : null);
      expect(i.priceCzk, i.code).toBeNull();
    }
  });

  it('KNX a 230/400 V: prvky, bez kterých se dům nenavrhne', () => {
    const codes = new Set(DEFAULT_CATALOG_CZ.items.map((i) => i.code));
    for (const c of [
      'GEN-ZAS-2-IP44',
      'GEN-ZAS-PODL',
      'GEN-SP-2',
      'GEN-SP-66',
      'GEN-SV-NOUZ',
      'GEN-PP-FVE',
      'GEN-VENT',
      'GEN-RE',
      'GEN-RE-PILIR',
      'GEN-KNX-RTR',
      'GEN-KNX-PIR-ST',
      'GEN-KNX-VODA',
      'GEN-KNX-BI4',
      'GEN-KNX-AK-ZAL',
      'GEN-KNX-HLAV',
    ])
      expect(codes.has(c), c).toBe(true);
    for (const i of DEFAULT_CATALOG_CZ.items.filter((x) => x.category.startsWith('knx'))) {
      expect(
        i.ports.some((p) => p.type === 'knx'),
        i.code,
      ).toBe(true);
      // odběr ze sběrnice se liší podle výrobce, nevymýšlí se
      expect(i.knx!.busCurrentMa, i.code).toBeNull();
    }
  });

  it('výchozí kabely podle tabulky Modulu 2', () => {
    const cable = (code: string) =>
      DEFAULT_CATALOG_CZ.items.find((i) => i.code === code)!.defaultCable;
    expect(cable('GEN-ZAS-1')).toBe('CYKY-J 3×2,5');
    expect(cable('GEN-ZAS400-32')).toBe('CYKY-J 5×6');
    expect(cable('GEN-ZAL-MOTOR')).toBe('CYKY-J 4×1,5');
    expect(cable('GEN-SP-1')).toBe('CYKY-J 3×1,5');
    expect(cable('GEN-KNX-AK-SP')).toBe('CYKY-J 3×1,5');
    for (const item of DEFAULT_CATALOG_CZ.items) {
      for (const port of item.ports) {
        if (port.type === 'knx' || port.type === 'signal')
          expect(port.cableTypes[0], item.code).toBe('EIB-YStY 2×2×0,8 Eca (4 kV)');
      }
    }
    expect(cable('GEN-KNX-PIR')).toBe('EIB-YStY 2×2×0,8 Eca (4 kV)');
  });

  it('rozteč rámečku z řady, jinak 71 mm; vlastní položka nahradí položku trhu', () => {
    const zas = DEFAULT_CATALOG_CZ.items.find((i) => i.code === 'GEN-ZAS-1')!;
    expect(framePitchMm(DEFAULT_CATALOG_CZ, zas)).toBe(71);
    const own = { ...zas, manufacturer: 'V', series: 'R', code: 'V-1' };
    const series = [{ manufacturer: 'V', name: 'R', framePitchMm: 80, maxFrameSlots: 4 }];
    expect(framePitchMm({ series }, own)).toBe(80);
    const merged = mergeCatalog(DEFAULT_CATALOG_CZ, [{ ...zas, orderCode: 'MGU3.037.18' }]);
    expect(merged.items.find((i) => i.code === 'GEN-ZAS-1')!.orderCode).toBe('MGU3.037.18');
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
      { line: 1, column: 'mounting', message: 'Chybí povinný sloupec.' },
    ]);
    expect(importCatalogCsv('').errors).toHaveLength(1);
  });

  it('anglické hlavičky s čárkou', () => {
    const r = importCatalogCsv(
      'code,category,manufacturer,name,mounting,busCurrentMa,channels\nK1,knxSensor,MDT,PIR,ceiling,"10,5",2',
    );
    expect(r.errors).toEqual([]);
    expect(r.items[0]!.knx).toEqual({ busCurrentMa: 10.5, channels: 2, tp1: null });
    expect(r.items[0]!.ports).toEqual([{ type: 'knx', cores: null, cableTypes: [] }]);
  });

  it('typ TP1 ze sloupce (64 / TP1-256), jiná hodnota je chyba', () => {
    const r = importCatalogCsv(
      'code,category,name,mounting,typ tp1\nK1,knxSensor,PIR,ceiling,TP1-256\nK2,knxSensor,T,wall,64\nK3,knxSensor,X,wall,128',
    );
    expect(r.items.map((i) => i.knx?.tp1)).toEqual(['256', '64']);
    expect(r.errors).toEqual([{ line: 4, column: 'tp1', message: 'Typ TP1 je 64 nebo 256.' }]);
  });
});

describe('slaboproud v katalogu (v2 S1)', () => {
  it('výchozí katalog CZ má položky všech kategorií slaboproudu bez silového portu', () => {
    const lv = [
      'dataOutlet',
      'tvOutlet',
      'wifiAp',
      'camera',
      'ezsDetector',
      'ezsContact',
      'ezsKeypad',
      'ezsSiren',
    ] as const;
    for (const c of lv) {
      const items = DEFAULT_CATALOG_CZ.items.filter((i) => i.category === c);
      expect(items.length, c).toBeGreaterThan(0);
      for (const i of items) {
        expect(
          i.ports.some((p) => p.type === 'power'),
          i.code,
        ).toBe(false);
        expect(i.electrical, i.code).toBeNull();
        expect(i.lowVoltage, i.code).not.toBeNull();
      }
    }
    const dz2 = DEFAULT_CATALOG_CZ.items.find((i) => i.code === 'GEN-DZ-2')!;
    expect(dz2.ports.filter((p) => p.type === 'data')).toHaveLength(2);
    expect(dz2.lowVoltage).toMatchObject({ dataPorts: 2, poeW: null });
  });

  it('import CSV: české kategorie a sloupce slaboproudu vytvoří porty', () => {
    const r = importCatalogCsv(
      'kód;kategorie;název;montáž;RJ45;koax;PoE;sběrnice EZS\n' +
        'D2;datová zásuvka;Datová 2×;stěna;2;;;\n' +
        'TV;TV zásuvka;TV;stěna;;1;;\n' +
        'K1;kamera;Kamera;stěna;1;;"6,5";\n' +
        'P1;pohybové čidlo EZS;PIR;stěna;;;;ano',
    );
    expect(r.errors).toEqual([]);
    expect(r.items.map((i) => i.category)).toEqual([
      'dataOutlet',
      'tvOutlet',
      'camera',
      'ezsDetector',
    ]);
    expect(r.items[0]!.ports.map((p) => p.type)).toEqual(['data', 'data']);
    expect(r.items[1]!.ports.map((p) => p.type)).toEqual(['coax']);
    expect(r.items[2]!.lowVoltage).toEqual({
      dataPorts: 1,
      coaxPorts: null,
      poeW: 6.5,
      ezsBus: null,
    });
    expect(r.items[3]!.ports.map((p) => p.type)).toEqual(['alarm']);
    expect(r.items[3]!.lowVoltage?.ezsBus).toBe(true);
  });
});

it('import CSV: čidla, bezdrátové prvky a ústředna EZS', () => {
  const r = importCatalogCsv(
    'kód;kategorie;název;montáž;čidlo EZS;bezdrátové EZS;vstupy EZS;klidový odběr mA;odběr při poplachu mA\n' +
      'K1;EZS detektor;Kouř;strop;kouř;ne;;"0,1";20\n' +
      'K2;magnetický kontakt;MK;stěna;kontakt;ano;;;\n' +
      'U1;expandér EZS;EX;stěna;;;8;24;\n' +
      'X;EZS detektor;X;stěna;teplo;;;;',
  );
  expect(r.items.map((i) => i.lowVoltage!.alarm)).toEqual([
    { sensor: 'smoke', wireless: false, standbyMa: 0.1, alarmMa: 20 },
    { sensor: 'contact', wireless: true },
    { unit: 'expander', inputs: 8, standbyMa: 24 },
  ]);
  expect(r.items.map((i) => i.ports.length)).toEqual([1, 0, 1]);
  expect(r.errors).toMatchObject([{ line: 5, column: 'alarmSensor' }]);
});
