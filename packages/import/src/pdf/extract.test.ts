import { describe, expect, it } from 'vitest';
import { extractPdfPage, pdfPageCount } from './extract';
import { makePdf } from './make-pdf';

// list 200 × 100 pt; v PDF míří y nahoru, ve výsledku dolů od horního okraje
const pdf = makePdf({
  widthPt: 200,
  heightPt: 100,
  layers: ['Stěny', 'Kóty'],
  content: [
    // silná černá lomená čára (stěna) na vrstvě Stěny
    '/OC /L0 BDC',
    '1.42 w 0 0 0 RG 10 90 m 110 90 l 110 40 l S',
    'EMC',
    // tenká červená čárkovaná čára
    '0.37 w 1 0 0 RG [3 2] 0 d 10 10 m 60 10 l S',
    '[] 0 d',
    // uzavřený vyplněný obdélník bez obrysu
    '0 0 1 rg 150 20 20 10 re f',
    // oblouk (Bézier) v transformaci posunuté o 100, 0 a zvětšené 2×
    'q 2 0 0 2 100 0 cm 0.5 w 0 0 0 RG 10 10 m 10 20 20 30 30 30 c S Q',
    // text vodorovně a svisle (zdola nahoru)
    'BT /F1 8 Tf 20 50 Td (101) Tj ET',
    'BT /F1 6 Tf 0 1 -1 0 180 40 Tm (1 : 50) Tj ET',
  ].join('\n'),
});

describe('extrakce stránky PDF', () => {
  it('rozměr listu a počet stránek', async () => {
    expect(await pdfPageCount(pdf)).toBe(1);
    const page = await extractPdfPage(pdf);
    expect(page.widthPt).toBe(200);
    expect(page.heightPt).toBe(100);
    expect(page.generator).toBeNull();
  });

  it('cesty se stylem, vrstvou a souřadnicemi s osou y dolů', async () => {
    const { paths } = await extractPdfPage(pdf);
    expect(paths).toHaveLength(4);
    const [wall, dashed, fill, arc] = paths;
    expect(wall!.style).toEqual({
      widthPt: 1.42,
      stroke: '#000000',
      fill: null,
      dash: [],
      layer: 'Stěny',
    });
    expect(wall!.segments).toEqual([
      { kind: 'line', a: { x: 10, y: 10 }, b: { x: 110, y: 10 } },
      { kind: 'line', a: { x: 110, y: 10 }, b: { x: 110, y: 60 } },
    ]);
    expect(wall!.closed).toBe(false);
    expect(dashed!.style).toMatchObject({
      widthPt: 0.37,
      stroke: '#ff0000',
      dash: [3, 2],
      layer: null,
    });
    expect(fill!.style).toMatchObject({ stroke: null, fill: '#0000ff', widthPt: 0 });
    expect(fill!.closed).toBe(true);
    expect(fill!.segments).toHaveLength(4);
    // transformace q … cm: tloušťka 0,5 × 2, body posunuté a zvětšené
    expect(arc!.style.widthPt).toBe(1);
    expect(arc!.segments[0]).toEqual({
      kind: 'curve',
      a: { x: 120, y: 80 },
      c1: { x: 120, y: 60 },
      c2: { x: 140, y: 40 },
      b: { x: 160, y: 40 },
    });
  });

  it('texty s polohou, velikostí a natočením', async () => {
    const { texts } = await extractPdfPage(pdf);
    expect(texts).toEqual([
      { str: '101', at: { x: 20, y: 50 }, angleDeg: 0, sizePt: 8 },
      { str: '1 : 50', at: { x: 180, y: 60 }, angleDeg: 90, sizePt: 6 },
    ]);
  });
});
