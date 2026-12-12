import { describe, expect, it } from 'vitest';
import { type DxfDocument, dxfText, writeDxf } from './dxf';

const doc: DxfDocument = {
  layers: [
    { name: 'E-STENY', color: 8 },
    { name: 'E-POPISKY', color: 7 },
  ],
  dash: [250, -125],
  entities: [
    {
      kind: 'line',
      layer: 'E-STENY',
      pts: [
        [0, 0],
        [4000, 0],
      ],
    },
    {
      kind: 'line',
      layer: 'E-STENY',
      pts: [
        [0, 0],
        [4000, 0],
        [4000, 150],
        [0, 150],
      ],
      closed: true,
      fill: true,
    },
    {
      kind: 'line',
      layer: 'E-STENY',
      pts: [
        [0, 0],
        [10, 0],
        [10, 10],
      ],
      dashed: true,
    },
    { kind: 'circle', layer: 'E-STENY', x: 1, y: 2, r: 3 },
    {
      kind: 'text',
      layer: 'E-POPISKY',
      x: 100,
      y: 200,
      text: 'Kuchyň',
      size: 125,
      angle: 0,
      anchor: 'middle',
    },
  ],
};

/** Dvojice (kód, hodnota) souboru DXF. */
const pairs = (s: string) => {
  const lines = s.split(/\r?\n/);
  const out: [string, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) out.push([lines[i]!.trim(), lines[i + 1]!]);
  return out;
};

describe('DXF R12 (M8d)', () => {
  it('hlavička AC1009, vrstvy, sekce a konec souboru', () => {
    const s = writeDxf(doc);
    const p = pairs(s);
    expect(p[0]).toEqual(['0', 'SECTION']);
    const ver = p.findIndex(([, v]) => v === '$ACADVER');
    expect(p[ver + 1]).toEqual(['1', 'AC1009']);
    expect(s).toContain('E-STENY');
    expect(p.filter(([c, v]) => c === '0' && v === 'LAYER')).toHaveLength(2);
    expect(p[p.length - 1]).toEqual(['0', 'EOF']);
    expect(s.includes('\r\n')).toBe(true);
    // jen ASCII
    expect([...s].every((ch) => ch.charCodeAt(0) < 128)).toBe(true);
  });

  it('entity: LINE, POLYLINE s VERTEX/SEQEND, SOLID pro výplň, CIRCLE, TEXT', () => {
    const p = pairs(writeDxf(doc));
    const ents = p.filter(([c]) => c === '0').map(([, v]) => v);
    expect(ents.filter((e) => e === 'LINE')).toHaveLength(1);
    expect(ents.filter((e) => e === 'POLYLINE')).toHaveLength(2);
    expect(ents.filter((e) => e === 'VERTEX')).toHaveLength(7);
    expect(ents.filter((e) => e === 'SEQEND')).toHaveLength(2);
    expect(ents.filter((e) => e === 'SOLID')).toHaveLength(1);
    expect(ents).toContain('CIRCLE');
    expect(ents).toContain('TEXT');
    // čárkovaná čára má linetype DASHED
    expect(p.some(([c, v]) => c === '6' && v === 'DASHED')).toBe(true);
  });

  it('text: diakritika jako \\U+XXXX, výška, zarovnání na střed s bodem 11/21', () => {
    const s = writeDxf(doc);
    expect(s).toContain('Kuchy\\U+0148');
    const p = pairs(s);
    const t = p.findIndex(([c, v]) => c === '0' && v === 'TEXT');
    const body = p.slice(t, t + 14);
    expect(body).toContainEqual(['40', '125']);
    expect(body).toContainEqual(['72', '1']);
    expect(body).toContainEqual(['11', '100']);
    expect(body).toContainEqual(['21', '200']);
  });

  it('kódování textu', () => {
    expect(dxfText('Žluťoučký kůň')).toBe(
      '\\U+017Dlu\\U+0165ou\\U+010Dk\\U+00FD k\\U+016F\\U+0148',
    );
    expect(dxfText('A\nB')).toBe('A B');
  });
});
