import { describe, expect, it } from 'vitest';
import type { PdfPage, PdfPath, PdfStyle } from '../pdf/types';
import { styleKey, type ImportProfile } from '../profile/styles';
import { proposeImport } from './import';
import { proposeWalls, suggestCrop } from './walls';

const WALL: PdfStyle = { widthPt: 1.42, stroke: '#000000', fill: null, dash: [], layer: null };
let n = 0;
const poly = (...pts: number[]): PdfPath => {
  const segments: PdfPath['segments'] = [];
  for (let i = 0; i + 3 < pts.length; i += 2) {
    segments.push({
      kind: 'line',
      a: { x: pts[i]!, y: pts[i + 1]! },
      b: { x: pts[i + 2]!, y: pts[i + 3]! },
    });
  }
  return { index: n++, segments, closed: false, style: WALL };
};

// 1 pt = 10 mm: místnost 3 × 2 m se stěnou 250 mm (25 pt) a vzdálená „tabulka“ ve stylu stěny
const profile: ImportProfile = {
  id: 'p',
  name: 'p',
  styleRules: [{ key: styleKey(WALL), class: 'wall' }],
  wallThicknessesMm: [250],
};
const page: PdfPage = {
  widthPt: 1000,
  heightPt: 700,
  generator: null,
  texts: [],
  paths: [
    poly(100, 100, 400, 100, 400, 300, 100, 300, 100, 100),
    poly(125, 125, 375, 125, 375, 275, 125, 275, 125, 125),
    // tabulka vpravo nahoře: rovnoběžné čáry 25 pt od sebe
    poly(800, 50, 950, 50),
    poly(800, 75, 950, 75),
    poly(800, 100, 950, 100),
  ],
};

describe('návrh stěn ze stránky', () => {
  it('výřez se navrhne kolem největšího shluku stěn', () => {
    const c = suggestCrop(page, profile);
    expect(c).not.toBeNull();
    expect(c!.x0).toBeLessThanOrEqual(100);
    expect(c!.y0).toBeLessThanOrEqual(100);
    expect(c!.x1).toBeGreaterThanOrEqual(400);
    expect(c!.x1).toBeLessThan(800);
  });

  it('stěny ve výřezu v mm listu, s důvodem a jistotou', () => {
    const r = proposeWalls(page, profile, { mmPerPt: 10, crop: suggestCrop(page, profile)! });
    expect(r.walls).toHaveLength(4);
    expect(r.walls.every((w) => w.thicknessMm === 250 && w.snapped)).toBe(true);
    const xs = r.nodes.map((p) => p.x);
    expect(Math.min(...xs)).toBeCloseTo(1125, 0);
    expect(Math.max(...xs)).toBeCloseTo(3875, 0);
  });

  it('bez výřezu vezme i tabulku (proto výřez)', () => {
    const r = proposeWalls(page, profile, { mmPerPt: 10 });
    expect(r.walls.length).toBeGreaterThan(4);
  });
});

describe('neuzavřený roh', () => {
  it('kolmé stěny s konci dál než 1 m od rohu dají varování ke kontrole', () => {
    // 1 pt = 10 mm: stěny 250 mm, konce 150 mm (15 pt) před průsečíkem os
    const corner: PdfPage = {
      ...page,
      paths: [
        poly(100, 100, 250, 100),
        poly(100, 125, 250, 125),
        poly(387.5, 262.5, 387.5, 500),
        poly(412.5, 262.5, 412.5, 500),
      ],
    };
    const r = proposeImport(corner, profile, { mmPerPt: 10 });
    expect(r.walls.walls).toHaveLength(2);
    expect(r.warnings).toEqual([{ kind: 'openCorner', x: 4000, y: 1125, gapMm: 1500 }]);
  });
});
