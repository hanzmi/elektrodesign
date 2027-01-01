import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { inflateSync } from 'node:zlib';
import type { PDFRawStream } from 'pdf-lib';
import { PDFDocument, PDFName } from 'pdf-lib';
import { expect, it } from 'vitest';
import { drawingPdf } from './drawing-pdf';

const font = new Uint8Array(
  readFileSync(
    createRequire(import.meta.url).resolve(
      '@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf',
    ),
  ),
);

it('výkres jako stránka PDF: rozměr listu, výplně pod čarami, osa y nahoru', async () => {
  const pen = { widthPt: 1, stroke: '#ff0000', fill: null, dash: [2, 1] };
  const a = { x: 10, y: 20 };
  const b = { x: 30, y: 20 };
  const bytes = await drawingPdf(
    {
      widthPt: 200,
      heightPt: 100,
      paths: [
        { segments: [{ kind: 'line', a, b }], closed: false, style: pen },
        {
          segments: [{ kind: 'curve', a, c1: a, c2: b, b }],
          closed: true,
          style: { widthPt: 0, stroke: null, fill: '#000000', dash: [] },
        },
      ],
      texts: [{ str: 'Kuchyň', at: a, angleDeg: 90, sizePt: 8 }],
    },
    font,
  );
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(0);
  expect(page.getSize()).toEqual({ width: 200, height: 100 });
  const stream = doc.context.lookup(page.node.get(PDFName.of('Contents'))) as PDFRawStream;
  const text = inflateSync(stream.getContents()).toString('latin1');
  expect(text).toContain('1 0 0 RG 1 w\n[2 1] 0 d\n10 80 m\n30 80 l\nS');
  expect(text.indexOf('f*')).toBeLessThan(text.indexOf('\nS'));
  expect(text).toMatch(/\/F1 8 Tf 0 1 -1 0 10 80 Tm <[0-9A-F]{24}> Tj/);
});
