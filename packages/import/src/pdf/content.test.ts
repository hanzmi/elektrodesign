import { describe, expect, it } from 'vitest';
import { extractPdfPage } from './extract';
import { makePdf } from './make-pdf';
import { hasVectorDrawing } from './content';

describe('obsah stránky PDF', () => {
  it('stránka jen s pozadím (sken či vytištěný obrázek) nemá vektorový výkres', async () => {
    // bílé pozadí přes celý list – typický „Print to PDF“ obrázku (obrázek sám není cesta)
    const page = await extractPdfPage(
      makePdf({ widthPt: 842, heightPt: 595, content: '1 1 1 rg 0 0 842 595 re f' }),
    );
    expect(hasVectorDrawing(page)).toBe(false);
  });

  it('výkres s čarami vektorový je', async () => {
    const content = ['1.42 w 0 0 0 RG', '100 100 m 440 100 l 440 327 l 100 327 l h S'];
    for (let i = 0; i < 6; i++) content.push(`${120 + i * 40} 150 m ${120 + i * 40} 300 l S`);
    const page = await extractPdfPage(
      makePdf({ widthPt: 842, heightPt: 595, content: content.join('\n') }),
    );
    expect(hasVectorDrawing(page)).toBe(true);
  });
});
