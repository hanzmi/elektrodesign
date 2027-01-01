import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  alignByPoints,
  drawingCircuitLabels,
  drawingWallNodes,
  dxfDrawing,
  dxfMmPerPt,
  groupBlocks,
  luminaireFor,
  matchDrawing,
  parseLuminaireList,
  suggestDeviceCode,
  symbolHeightMm,
  symbolLabel,
  symbolsFromBlocks,
} from './index';

const fixture = (name: string) =>
  dxfDrawing(
    new Uint8Array(readFileSync(new URL(`../../../../fixtures/dxf/${name}`, import.meta.url))),
  );
const electro = fixture('elektro.dxf');
const k = dxfMmPerPt(electro, electro.unit);

describe('značky v DXF', () => {
  const groups = groupBlocks(electro.inserts, k);
  const group = (name: string) => groups.find((g) => g.block === name);

  it('bloky podle jména s počtem a odhadem; dynamický blok pod jménem předlohy', () => {
    expect(groups.map((g) => [g.block, g.inserts.length, g.suggestion])).toEqual([
      ['ZASUVKA', 5, 'GEN-ZAS-1'],
      ['SVITIDLO_A1', 3, 'GEN-SV-LAMPA'],
      ['ZASUVKA_2X', 3, 'GEN-ZAS-2'],
      ['VYP_C6', 2, 'GEN-SP-6'],
      ['RH', 1, 'GEN-RZV'],
      ['SESTAVA', 1, 'GEN-SV-LAMPA'],
      ['SVITIDLO_NASTENNE', 1, 'GEN-SV-NAST'],
      ['ZIDLE', 1, null],
    ]);
    expect(group('ZASUVKA')!.sizeMm).toBeCloseTo(250, 0);
  });

  it('blok uvnitř přiřazeného bloku není samostatný prvek', () => {
    const all = symbolsFromBlocks(electro.inserts, groups, (b) => group(b)!.suggestion);
    expect(all.filter((s) => s.code === 'GEN-SV-LAMPA')).toHaveLength(3);
    const inner = symbolsFromBlocks(electro.inserts, groups, (b) =>
      b === 'SVITIDLO_A1' ? 'GEN-SV-LAMPA' : null,
    );
    expect(inner).toHaveLength(3);
  });

  it('výška i z neviditelného atributu, čísla obvodů z popisů', () => {
    const sockets = symbolsFromBlocks(electro.inserts, groups, (b) =>
      b === 'ZASUVKA' ? 'x' : null,
    );
    expect(sockets.map((s) => s.heightMm)).toEqual([300, 1200, null, null, null]);
    expect(
      drawingCircuitLabels(electro.page, electro.inserts).map((l) => [l.panel, l.device, l.order]),
    ).toEqual([
      ['RP', 'FA1', 1],
      ['RP', 'FA1', 2],
    ]);
  });

  it('zarovná se podle stěn s půdorysem s jiným počátkem, i otočeným', () => {
    const plan = fixture('dum-mm-r2000.dxf');
    const floor = drawingWallNodes(plan.page, dxfMmPerPt(plan, plan.unit));
    const drawing = drawingWallNodes(electro.page, k);
    const m = matchDrawing(drawing, floor)!;
    expect([m.rotationDeg, m.matched >= 4]).toEqual([0, true]);
    const turned = matchDrawing(
      drawing,
      floor.map((p) => ({ x: -p.y + 500, y: p.x })),
    )!;
    expect([turned.rotationDeg, turned.matched]).toEqual([90, m.matched]);
    // cizí půdorys
    expect(
      matchDrawing(
        drawing,
        Array.from({ length: 12 }, (_, i) => ({ x: i * 1370, y: (i * i * 977) % 9000 })),
      ),
    ).toBeNull();
  });
});

describe('odhad prvku podle názvů', () => {
  it.each([
    ['Zásuvka 400V 32A', '0', 'GEN-ZAS400-32'],
    ['ZAS_IP44', 'EL', 'GEN-ZAS-IP44'],
    ['zasuvka dvojnasobna IP44', 'EL', 'GEN-ZAS-2-IP44'],
    ['DVOJZASUVKA', 'EL', 'GEN-ZAS-2'],
    ['ZASUVKA_16A', 'EL', 'GEN-ZAS-1'],
    ['Podlahova zasuvka', 'EL', 'GEN-ZAS-PODL'],
    ['zasuvka RJ45', 'SLP', 'GEN-DZ-1'],
    ['Datová zásuvka 2xRJ45', 'SLP', 'GEN-DZ-2'],
    ['ZASUVKA TV+SAT', 'SLP', 'GEN-TV'],
    ['Spínač ř.5', 'EL', 'GEN-SP-5'],
    ['VYPINAC_6+6', 'EL', 'GEN-SP-66'],
    ['vypinac krizovy', 'EL', 'GEN-SP-7'],
    ['vypinac 10A', 'EL', 'GEN-SP-1'],
    ['vypinac zaluzie', 'EL', 'GEN-SP-ZAL'],
    ['Downlight_3000K', 'DIALUX', 'GEN-SV-BOD'],
    ['Nouzové svítidlo', 'EL', 'GEN-SV-NOUZ'],
    ['Kouřový hlásič', 'EL', 'GEN-KOUR'],
    ['PIR', 'EZS', 'GEN-EZS-PIR'],
    ['PIR', 'EL', 'GEN-PIR'],
    ['Rozvaděč', 'EL', 'GEN-RZV'],
    ['Datový rozvaděč', 'EL', 'GEN-DR'],
    ['VYVOD_SPORAK', 'EL', 'GEN-PP-SPOR'],
    ['PRACKA', 'NÁBYTEK', null],
    ['PRACKA', 'ELEKTRO', 'GEN-PP-PRACKA'],
    ['A12', 'SVÍTIDLA', 'GEN-SV-LAMPA'],
    ['DVERE_LED', 'DVEŘE', null],
    ['Severka', '0', null],
  ])('%s na vrstvě %s → %s', (block, layer, code) => {
    expect(suggestDeviceCode(block, layer)).toBe(code);
  });
});

describe('atributy a seznam svítidel', () => {
  it('výška s jednotkou i bez ní', () => {
    const h = (v: string) => symbolHeightMm({ VÝŠKA: v });
    expect(['1,2', '120', '1200', '1 200 mm', '30 cm', 'h=0.3 m', 'dle PD'].map(h)).toEqual([
      1200,
      1200,
      1200,
      1200,
      300,
      300,
      null,
    ]);
  });

  it('číslo obvodu není označení prvku', () => {
    expect(symbolLabel({ OZNACENI: 'RP/FA1.1' })).toBe('');
    expect(symbolLabel({ OZNACENI: 'RH1' })).toBe('RH1');
  });

  it('seznam z DIALuxu; nejednoznačné jméno se nepřiřadí', () => {
    const list = parseLuminaireList([
      ['Projekt', 'Dům'],
      ['Index', 'Article No.', 'Article name', 'Φ(Luminaire)', 'P'],
      ['A1', '911401', 'CoreLine Downlight DN140B', '1 200 lm', '11,5 W'],
      ['B', '', 'Wall 200', '450', '6'],
      ['', '', 'Celkem', '', ''],
    ]);
    expect(list).toHaveLength(2);
    expect(luminaireFor('CoreLine_Downlight_DN140B', list)).toMatchObject({
      watts: 11.5,
      lumens: 1200,
    });
    expect(luminaireFor('911401', list)).toMatchObject({ watts: 11.5 });
    expect(luminaireFor('B', list)).toMatchObject({ watts: 6 });
    expect(luminaireFor('ZIDLE', list)).toBeNull();
    expect(
      luminaireFor('DOWNLIGHT', [
        { names: ['Downlight A'], watts: 5, lumens: 1 },
        { names: ['Downlight B'], watts: 9, lumens: 1 },
      ]),
    ).toBeNull();
  });

  it('dvě dvojice bodů určí posun a otočení, špatné měřítko odmítnou', () => {
    const p = alignByPoints(
      [
        { x: 0, y: 0 },
        { x: 100, y: 100 },
      ],
      [
        { x: 1000, y: 0 },
        { x: 100, y: 1100 },
      ],
    );
    expect(p.ok && Math.round(p.placement.rotationDeg)).toBe(90);
    expect(
      alignByPoints(
        [
          { x: 0, y: 0 },
          { x: 0, y: 0 },
        ],
        [
          { x: 1000, y: 0 },
          { x: 10_000, y: 0 },
        ],
      ),
    ).toMatchObject({ ok: false, reason: 'scale' });
  });
});
