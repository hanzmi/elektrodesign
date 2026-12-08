import { describe, expect, it } from 'vitest';
import { styleKey, type ImportProfile } from '../profile/styles';
import { proposeImport } from '../propose/import';
import { checkScaleByDimensions } from './dimensions';
import { mmPerPtForScale } from './scale';
import type { PdfPage, PdfPath, PdfStyle, PdfText } from './types';

const DIM: PdfStyle = { widthPt: 0.37, stroke: '#000000', fill: null, dash: [], layer: 'Kóty' };
const profile: ImportProfile = {
  id: 'p',
  name: 'p',
  styleRules: [{ key: styleKey(DIM), class: 'dimension' }],
  wallThicknessesMm: [],
};
let n = 0;
const path = (segs: [number, number, number, number][]): PdfPath => ({
  index: n++,
  closed: false,
  style: DIM,
  segments: segs.map(([ax, ay, bx, by]) => ({
    kind: 'line',
    a: { x: ax, y: ay },
    b: { x: bx, y: by },
  })),
});
const text = (str: string, x: number, y: number, angleDeg = 0): PdfText => ({
  str,
  at: { x, y },
  angleDeg,
  sizePt: 8,
});

/**
 * Kótovací řada jako v Allplanu: čára přes body kót, v každém bodě šikmá tečka 45°,
 * text nad čarou uprostřed úseku. Délky v bodech listu; na 1 : 50 je 1 pt = 17,64 mm.
 */
function chain(x0: number, y: number, lengthsPt: number[], labels: string[]) {
  const xs = lengthsPt.reduce((acc, l) => [...acc, acc.at(-1)! + l], [x0]);
  const line = path(xs.slice(1).map((x, i) => [xs[i]!, y, x, y]));
  const ticks = path(xs.map((x) => [x - 2.1, y + 2.1, x + 2.1, y - 2.1]));
  const texts = labels.map((s, i) =>
    text(s, (xs[i]! + xs[i + 1]!) / 2 - 0.3 * 8 * s.length, y - 3),
  );
  return { paths: [line, ticks], texts };
}

/** Svislá řada: text otočený o 90°, vlevo od čáry. */
function vertical(x: number, y0: number, lengthsPt: number[], labels: string[]) {
  const ys = lengthsPt.reduce((acc, l) => [...acc, acc.at(-1)! + l], [y0]);
  const line = path(ys.slice(1).map((y, i) => [x, ys[i]!, x, y]));
  const ticks = path(ys.map((y) => [x - 2.1, y + 2.1, x + 2.1, y - 2.1]));
  const texts = labels.map((s, i) =>
    text(s, x - 3, (ys[i]! + ys[i + 1]!) / 2 + 0.3 * 8 * s.length, 90),
  );
  return { paths: [line, ticks], texts };
}

const k50 = mmPerPtForScale(50);
// kóty 3 750, 1 500 a 5 000 mm a svislá 4 200 mm na listu 1 : 50
const h = chain(100, 500, [3750 / k50, 1500 / k50, 5000 / k50], ['3750', '1500', '5000']);
const v = vertical(80, 100, [4200 / k50], ['4200']);
const page: PdfPage = {
  widthPt: 1000,
  heightPt: 800,
  generator: null,
  paths: [...h.paths, ...v.paths],
  texts: [
    ...h.texts,
    ...v.texts,
    // štítek dveří „800 / 1970“ daleko od kót a číslo místnosti se nepočítají
    text('800', 600, 300),
    text('1970', 600, 311),
    text('101', 300, 300),
  ],
};

describe('ověření měřítka kótami', () => {
  it('kóty sedí na zvolené měřítko → bez návrhu změny', () => {
    const r = checkScaleByDimensions(page, profile, { mmPerPt: k50 });
    expect(r.matched).toBe(4);
    expect(r.ratio).toBeCloseTo(1, 3);
    expect(r.suggestedDenominator).toBeNull();
  });

  it('zvolené 1 : 100, kóty odpovídají 1 : 50 → návrh 1 : 50', () => {
    const r = checkScaleByDimensions(page, profile, { mmPerPt: mmPerPtForScale(100) });
    expect(r.ratio).toBeCloseTo(0.5, 3);
    expect(r.suggestedDenominator).toBe(50);
  });

  it('z jiného (i nestandardního) měřítka se navrhne skutečné 1 : 50', () => {
    const r = checkScaleByDimensions(page, profile, { mmPerPt: mmPerPtForScale(40) });
    expect(r.suggestedDenominator).toBe(50);
    const r2 = checkScaleByDimensions(page, profile, { mmPerPt: mmPerPtForScale(30) });
    expect(r2.suggestedDenominator).toBe(50);
  });

  it('návrh importu nese varování s navrženým měřítkem na prvním místě', () => {
    const r = proposeImport(page, profile, { mmPerPt: mmPerPtForScale(100) });
    expect(r.warnings[0]).toEqual({
      kind: 'scaleMismatch',
      currentDenominator: 100,
      suggestedDenominator: 50,
      matched: 4,
    });
    expect(proposeImport(page, profile, { mmPerPt: k50 }).warnings).toEqual([]);
  });

  it('málo kót (méně než 3) → nic nerozhoduje', () => {
    const few: PdfPage = { ...page, paths: v.paths, texts: v.texts };
    const r = checkScaleByDimensions(few, profile, { mmPerPt: mmPerPtForScale(100) });
    expect(r.matched).toBe(1);
    expect(r.suggestedDenominator).toBeNull();
  });
});
