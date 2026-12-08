import { describe, expect, it } from 'vitest';
import { detectScale, mmPerPtForScale, scaleCandidates } from './scale';
import type { PdfText } from './types';

const text = (str: string, x = 0, y = 0, sizePt = 8): PdfText => ({
  str,
  at: { x, y },
  angleDeg: 0,
  sizePt,
});

describe('měřítko výkresu z textu', () => {
  it('převod měřítka na mm na bod listu', () => {
    // 1 pt = 25,4 / 72 mm papíru; v 1 : 50 krát 50
    expect(mmPerPtForScale(50)).toBeCloseTo(17.6389, 4);
    expect(mmPerPtForScale(100)).toBeCloseTo(35.2778, 4);
  });

  it('najde měřítko v různých zápisech', () => {
    for (const s of ['1 : 50', '1:50', 'M 1:50', 'Měřítko 1 : 50', '1 :50']) {
      expect(scaleCandidates([text(s)]).map((c) => c.denominator)).toEqual([50]);
    }
  });

  it('ignoruje časy, sklony a nestandardní poměry', () => {
    const texts = [
      text('11:50'),
      text('sklon 1:3'),
      text('1:37'),
      text('21.1:50'),
      text('1:50000'),
    ];
    expect(scaleCandidates(texts)).toEqual([]);
  });

  it('dá přednost měřítku u popisku MĚŘÍTKO v razítku', () => {
    const texts = [
      text('detail 1 : 10', 100, 100),
      text('MĚŘÍTKO', 2877, 1622),
      text('1 : 50', 2917, 1622),
    ];
    const s = detectScale(texts);
    expect(s).toMatchObject({ denominator: 50, labelled: true });
    expect(s!.mmPerPt).toBeCloseTo(17.6389, 4);
    expect(s!.text).toBe(texts[2]);
  });

  it('bez popisku vyhraje nejčastější měřítko', () => {
    const texts = [text('1:100', 0, 0), text('1:50', 0, 500), text('1:50', 900, 500)];
    expect(detectScale(texts)).toMatchObject({ denominator: 50, labelled: false });
  });

  it('bez měřítka vrátí null (pak kalibrace dvěma body)', () => {
    expect(detectScale([text('PŮDORYS 1.NP'), text('101')])).toBeNull();
  });
});
