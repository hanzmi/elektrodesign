import { describe, expect, it } from 'vitest';
import { extractPdfPage } from '../pdf/extract';
import { makePdf } from '../pdf/make-pdf';
import { mmPerPtForScale } from '../pdf/scale';
import { suggestStyles } from './suggest';

/**
 * Syntetický dům 6 × 4 m, zdivo 300 mm (17 pt v 1 : 50) stylem 1,42 pt, dveřní oblouk 0,51 pt,
 * šrafa (mnoho krátkých rovnoběžek 0,25 pt) a tenké kóty – návrh musí najít stěny a otvory.
 */
function housePdf(): Uint8Array {
  const hatch: string[] = [];
  for (let x = 130; x < 400; x += 6) hatch.push(`${x} 150 m ${x + 4} 160 l S`);
  const content = [
    '1.42 w 0 0 0 RG',
    '200 100 m 100 100 l 100 327 l 440 327 l 440 100 l 251 100 l S',
    '200 117 m 117 117 l 117 310 l 423 310 l 423 117 l 251 117 l S',
    '200 100 m 200 117 l S 251 100 m 251 117 l S',
    '0.51 w 200 168 m 228.2 168 251 145.2 251 117 c S',
    '0.25 w 0.6 0.8 0.8 RG',
    ...hatch,
    '0.37 w 0.5 0.5 0.5 RG 100 60 m 440 60 l S 100 55 m 100 65 l S 440 55 m 440 65 l S',
  ].join('\n');
  return makePdf({ widthPt: 842, heightPt: 595, content });
}

describe('návrh tříd stylů pro neznámý výkres', () => {
  it('najde styl stěn, styl dveřních oblouků a tloušťku zdiva', async () => {
    const page = await extractPdfPage(housePdf());
    const s = suggestStyles(page, { mmPerPt: mmPerPtForScale(50) });
    expect(s.wallKey).toBe('1.42|#000000|-|-|');
    expect(s.openingKey).toBe('0.51|#000000|-|-|');
    expect(s.wallThicknessesMm).toEqual([300]);
  });

  it('prázdný výkres: nic nenavrhne', async () => {
    const page = await extractPdfPage(makePdf({ widthPt: 842, heightPt: 595, content: '' }));
    expect(suggestStyles(page, { mmPerPt: mmPerPtForScale(50) })).toEqual({
      wallKey: null,
      openingKey: null,
      wallThicknessesMm: [],
    });
  });
});
