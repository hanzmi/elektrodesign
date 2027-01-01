import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PdfPage } from '../pdf/types';
import { proposeImport } from '../propose/import';
import { suggestCrop } from '../propose/walls';
import { plainText } from './entities';
import { DxfError, dxfDrawing, dxfMmPerPt } from './index';
import { classOfLayer, suggestDxfProfile } from './suggest';

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../../../../fixtures/dxf/${name}`, import.meta.url)));

const BASE = { id: 'x', name: 'x', styleRules: [], wallThicknessesMm: [] };

/** DXF z entit zapsaných jako „kód hodnota“ po řádcích. */
function dxf(entities: string, extra: { header?: string; blocks?: string; tables?: string } = {}) {
  const pairs = (s = '') =>
    s
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => l.replace(/^(-?\d+) ?/, '$1\n'));
  const section = (name: string, body?: string) =>
    body ? ['0\nSECTION', `2\n${name}`, ...pairs(body), '0\nENDSEC'] : [];
  return new TextEncoder().encode(
    [
      ...section('HEADER', extra.header),
      ...section('TABLES', extra.tables),
      ...section('BLOCKS', extra.blocks),
      ...section('ENTITIES', entities),
      '0\nEOF\n',
    ].join('\n'),
  );
}
const line = (x1: number, y1: number, x2: number, y2: number, rest = '') =>
  `0 LINE\n8 A\n10 ${x1}\n20 ${y1}\n11 ${x2}\n21 ${y2}\n${rest}\n`;
const FRAME = line(0, 0, 10000, 0) + line(0, 0, 0, 8000);

/** Body cest v jednotkách výkresu (počátek v levém dolním rohu kresby, y nahoru). */
function shapes(bytes: Uint8Array) {
  const d = dxfDrawing(bytes);
  const at = (page: PdfPage, p: { x: number; y: number }) => {
    const margin = (page.widthPt - (page.widthPt / d.ptPerUnit - 2000) * d.ptPerUnit) / 2;
    return [
      Math.round((p.x - margin) / d.ptPerUnit) + 0,
      Math.round((page.heightPt - margin - p.y) / d.ptPerUnit) + 0,
    ];
  };
  return {
    d,
    paths: d.page.paths
      .slice(2)
      .map((p) => p.segments.map((s) => [at(d.page, s.a), at(d.page, s.b)])),
    texts: d.page.texts.map((t) => ({ str: t.str, at: at(d.page, t.at), angle: t.angleDeg })),
  };
}

const code = (bytes: Uint8Array) => {
  try {
    dxfDrawing(bytes);
  } catch (e) {
    return e instanceof DxfError ? e.code : e;
  }
  return null;
};

describe('dům z CADu', () => {
  for (const [name, unit] of [
    ['dum-mm-r2000.dxf', 'mm'],
    ['dum-m-r2018.dxf', 'm'],
  ] as const)
    it(`${name}: stěny, dveře, okno a místnosti ve skutečných rozměrech`, () => {
      const d = dxfDrawing(fixture(name));
      expect([d.unit, d.unitGuessed, d.unread, d.farAway]).toEqual([unit, false, [], 0]);
      // diakritika z kódové stránky 1250 i z UTF-8; vypnutá vrstva se nečte
      const layers = new Set(d.page.paths.map((p) => p.style.layer));
      expect(layers).toContain('STĚNY_OBVODOVÉ');
      expect(layers).not.toContain('VYPNUTÁ');

      const mmPerPt = dxfMmPerPt(d, d.unit);
      const profile = suggestDxfProfile(d.page, BASE, { mmPerPt });
      expect(profile.wallThicknessesMm).toEqual([125, 300]);
      const { walls, openings, rooms, warnings } = proposeImport(d.page, profile, {
        mmPerPt,
        crop: suggestCrop(d.page, profile)!,
      });
      const xs = walls.nodes.map((n) => n.x);
      const ys = walls.nodes.map((n) => n.y);
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(7700, 0);
      expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(5700, 0);
      expect(openings.map((o) => [o.kind, o.widthMm, o.code]).sort()).toEqual([
        ['door', 800, null],
        ['door', 900, 'd.01'],
        ['window', 1500, null],
      ]);
      expect(rooms.map((r) => [r.number, r.name]).sort()).toEqual([
        ['', 'Obývací pokoj'],
        ['101', 'Koupelna'],
      ]);
      expect(warnings.filter((w) => w.kind === 'scaleMismatch')).toEqual([]);
    });
});

describe('entity', () => {
  it('vložený blok: základní bod, měřítko, natočení, zrcadlení a pole', () => {
    const blocks = `0 BLOCK\n2 B\n10 100\n20 0\n${line(100, 0, 1100, 0)}0 ENDBLK`;
    const insert = (rest: string) => `0 INSERT\n8 A\n2 B\n10 5000\n20 4000\n${rest}\n`;
    const { paths } = shapes(
      dxf(
        FRAME +
          insert('50 90') +
          insert('41 -2') +
          insert('230 -1').replace('10 5000', '10 -5000') +
          insert('70 2\n44 500'),
        { blocks },
      ),
    );
    expect(paths).toEqual([
      [
        [
          [5000, 4000],
          [5000, 5000],
        ],
      ],
      [
        [
          [5000, 4000],
          [3000, 4000],
        ],
      ],
      [
        [
          [5000, 4000],
          [4000, 4000],
        ],
      ],
      [
        [
          [5000, 4000],
          [6000, 4000],
        ],
      ],
      [
        [
          [5500, 4000],
          [6500, 4000],
        ],
      ],
    ]);
  });

  it('oblouk v lomené čáře, čtvrtkruh jako jedna křivka a multičára jako dvojice lící', () => {
    const { d, paths } = shapes(
      dxf(
        FRAME +
          '0 LWPOLYLINE\n8 A\n70 0\n10 1000\n20 1000\n42 1\n10 3000\n20 1000\n' +
          '0 ARC\n8 A\n10 5000\n20 1000\n40 900\n50 0\n51 90\n' +
          '0 MLINE\n8 A\n72 2\n73 2\n11 1000\n21 5000\n12 1\n22 0\n13 0\n23 1\n74 1\n41 150\n75 0\n74 1\n41 -150\n75 0\n' +
          '11 4000\n21 5000\n12 1\n22 0\n13 0\n23 1\n74 1\n41 150\n75 0\n74 1\n41 -150\n75 0\n',
      ),
    );
    // půlkruh proti směru hodin prochází pod tětivou
    expect(paths[0]).toEqual([
      [
        [1000, 1000],
        [2000, 0],
      ],
      [
        [2000, 0],
        [3000, 1000],
      ],
    ]);
    expect(d.page.paths[3]!.segments).toHaveLength(1);
    expect(paths[1]).toEqual([
      [
        [5900, 1000],
        [5000, 1900],
      ],
    ]);
    expect(paths[2]).toEqual([
      [
        [1000, 5150],
        [4000, 5150],
      ],
      [
        [1000, 4850],
        [4000, 4850],
      ],
    ]);
  });

  it('šrafa nese hranici, výplň a složené hrany', () => {
    const { d, paths } = shapes(
      dxf(
        FRAME +
          '0 HATCH\n8 A\n10 0\n20 0\n70 1\n91 1\n92 1\n93 2\n72 1\n10 1000\n20 1000\n11 2000\n21 1000\n' +
          '72 2\n10 1500\n20 1000\n40 500\n50 0\n51 180\n73 1\n97 0\n75 1\n98 0\n',
      ),
    );
    expect(d.page.paths[2]!.style).toMatchObject({ stroke: null, fill: '#000000' });
    expect(paths[0]).toEqual([
      [
        [1000, 1000],
        [2000, 1000],
      ],
      [
        [2000, 1000],
        [1500, 1500],
      ],
      [
        [1500, 1500],
        [1000, 1000],
      ],
    ]);
  });

  it('texty: zarovnání, formátování a zápis \\U+', () => {
    expect(plainText('{\\fArial|b0;Ob\\~v\\P\\H2x;12,5 m\\S2^;}%%c', true)).toEqual([
      'Ob v',
      '12,5 m2/Ø',
    ]);
    const { texts } = shapes(
      dxf(
        FRAME +
          '0 TEXT\n8 A\n10 0\n20 0\n11 5000\n21 3000\n40 100\n72 2\n73 0\n50 0\n1 \\U+017Dba\n' +
          '0 TEXT\n8 A\n10 1000\n20 1000\n11 1000\n21 2000\n40 100\n72 5\n1 svisle\n',
      ),
    );
    expect(texts).toEqual([
      { str: 'Žba', at: [4820, 3000], angle: 0 },
      { str: 'svisle', at: [1000, 1000], angle: 90 },
    ]);
  });

  it('papírový prostor, skryté a zmrazené se vynechá, neznámý typ a chybějící výkres se ohlásí', () => {
    const d = dxfDrawing(
      dxf(
        FRAME +
          line(1, 1, 2, 2, '67 1') +
          line(1, 1, 2, 2, '60 1') +
          line(1, 1, 2, 2).replace('8 A', '8 Z') +
          '0 AEC_WALL\n8 A\n0 INSERT\n8 A\n2 situace\n10 0\n20 0\n' +
          line(9e8, 9e8, 9e8 + 5, 9e8).repeat(1) +
          Array.from({ length: 100 }, (_, i) => line(i * 100, i * 80, i * 100, 8000)).join(''),
        {
          tables: '0 TABLE\n2 LAYER\n0 LAYER\n2 Z\n70 1\n62 7\n0 ENDTAB',
          blocks: '0 BLOCK\n2 situace\n70 4\n0 ENDBLK',
        },
      ),
    );
    expect(d.page.paths).toHaveLength(102);
    expect(d.unread).toEqual([{ type: 'AEC_WALL', count: 1 }]);
    expect(d.external).toEqual(['situace']);
    expect(d.farAway).toBe(1);
  });
});

it('jednotky: nesmyslné nebo chybějící se odhadnou z velikosti', () => {
  const unit = (size: number, insunits?: number) => {
    const d = dxfDrawing(
      dxf(
        line(0, 0, size, 0) + line(0, 0, 0, size),
        insunits === undefined ? {} : { header: `9 $INSUNITS\n70 ${insunits}` },
      ),
    );
    return [d.unit, d.unitGuessed];
  };
  expect(unit(12000, 4)).toEqual(['mm', false]);
  expect(unit(12, 6)).toEqual(['m', false]);
  // kreslené v metrech, šablona hlásí milimetry
  expect(unit(12, 4)).toEqual(['m', true]);
  expect(unit(1200)).toEqual(['cm', true]);
  expect(unit(12000)).toEqual(['mm', true]);
});

it('nečitelný soubor skončí srozumitelnou chybou', () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  expect(code(bytes('AC1032\0\0'))).toBe('dwg');
  expect(code(bytes('AutoCAD Binary DXF\r\n\x1a\0'))).toBe('binary');
  expect(code(bytes('ahoj'))).toBe('format');
  expect(code(bytes('0\nSECTION\n2\nENTITIES\nnesmysl\n1\n'))).toBe('format');
  expect(code(dxf('0 POINT\n8 A'))).toBe('empty');
  // bloky vložené navzájem do sebe se nezacyklí
  const loop = `0 BLOCK\n2 B\n${line(0, 0, 9000, 0)}0 INSERT\n2 B\n0 ENDBLK`;
  expect(code(dxf(FRAME + '0 INSERT\n2 B\n10 0\n20 0', { blocks: loop }))).toBeNull();
});

it('třída podle názvu vrstvy', () => {
  expect(
    [
      'Stěny nosné',
      'PŘÍČKY',
      'A-WALL',
      'Zdivo',
      'ŠRAFY STĚN',
      'popis stěn',
      'A-WALL-PATT',
      'Dveře',
      'OKNA',
      'A-GLAZ',
      'Kóty',
      'DIM',
      'dum$0$Zdivo',
      'Nábytek',
      '0',
      'Kotel',
    ].map(classOfLayer),
  ).toEqual([
    'wall',
    'wall',
    'wall',
    'wall',
    'hatch',
    'ignore',
    'hatch',
    'opening',
    'opening',
    'opening',
    'dimension',
    'dimension',
    'wall',
    'furniture',
    null,
    null,
  ]);
});
