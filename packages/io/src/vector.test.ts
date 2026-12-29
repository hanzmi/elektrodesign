import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { type VectorSheet, sheetsToPdf, sheetsToSvg } from './vector';

const require = createRequire(import.meta.url);
const font = (f: string) =>
  new Uint8Array(readFileSync(require.resolve(`@expo-google-fonts/noto-sans/${f}`)));

const sheet = (label: string): VectorSheet => ({
  width: 420,
  height: 297,
  items: [
    { kind: 'rect', x: 10, y: 10, w: 400, h: 277, stroke: 'frame' },
    {
      kind: 'line',
      pts: [
        [20, 34],
        [200, 34],
      ],
      stroke: 'bus',
    },
    {
      kind: 'line',
      pts: [
        [20, 39],
        [200, 39],
      ],
      stroke: 'n',
    },
    { kind: 'circle', x: 50, y: 112, r: 0.5, stroke: 'pe', fill: true },
    {
      kind: 'text',
      x: 15,
      y: 20,
      text: `ROZVADĚČ – ${label} <&>`,
      size: 4.5,
      angle: 0,
      anchor: 'start',
      bold: true,
    },
    { kind: 'text', x: 40, y: 200, text: 'Zásuvky kuchyň', size: 2, angle: -90, anchor: 'end' },
  ],
});

describe('vektorové listy → SVG a PDF (M8a)', () => {
  it('SVG: listy pod sebou v mm, texty escapované, svislý text otočený', () => {
    const svg = sheetsToSvg([sheet('RG'), sheet('RG')], 'Schéma RG');
    expect(svg).toContain('viewBox="0 0 420 604"');
    expect(svg).toContain('width="420mm"');
    expect(svg).toContain('ROZVADĚČ – RG &lt;&amp;&gt;');
    expect(svg).toContain('transform="rotate(-90 40 200)"');
    expect(svg).toContain('text-anchor="end"');
    expect(svg).toContain('stroke-dasharray="2 1"');
    expect(svg.match(/<g transform/g)).toHaveLength(2);
  });

  it('PDF: stránka A3 na list, česká diakritika přes vložené písmo', async () => {
    const bytes = await sheetsToPdf(
      [sheet('RG'), sheet('RP')],
      {
        regular: font('400Regular/NotoSans_400Regular.ttf'),
        bold: font('700Bold/NotoSans_700Bold.ttf'),
      },
      { title: 'Schéma', date: new Date('2026-12-11T00:00:00Z') },
    );
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);
    const { width, height } = doc.getPage(0).getSize();
    expect(width).toBeCloseTo((420 * 72) / 25.4, 1);
    expect(height).toBeCloseTo((297 * 72) / 25.4, 1);
    expect(doc.getTitle()).toBe('Schéma');
    expect(doc.getCreator()).toBe('Stavonaut');
  });

  it('M8b: vyplněný mnohoúhelník a obdélník v SVG i PDF', async () => {
    const poly: VectorSheet = {
      width: 297,
      height: 210,
      items: [
        {
          kind: 'line',
          pts: [
            [10, 10],
            [50, 10],
            [50, 14],
          ],
          stroke: 'wall',
          closed: true,
          fill: true,
        },
        { kind: 'rect', x: 60, y: 10, w: 5, h: 5, stroke: 'symbol', fill: true },
        {
          kind: 'line',
          pts: [
            [70, 10],
            [80, 20],
          ],
          stroke: 'route',
        },
      ],
    };
    const svg = sheetsToSvg([poly], 'Půdorys');
    expect(svg).toContain('<polygon points="10,10 50,10 50,14" fill="#344054"');
    expect(svg).toContain('<rect x="60" y="10" width="5" height="5" fill="#b42318"');
    expect(svg).toContain('<polyline points="70,10 80,20" fill="none"');
    const bytes = await sheetsToPdf(
      [poly],
      {
        regular: font('400Regular/NotoSans_400Regular.ttf'),
        bold: font('700Bold/NotoSans_700Bold.ttf'),
      },
      { title: 'Půdorys' },
    );
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
  });
});
