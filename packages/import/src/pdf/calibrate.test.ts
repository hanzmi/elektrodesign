import { describe, expect, it } from 'vitest';
import { calibrateFromLine, nearestVertex, scaleDenominator } from './calibrate';
import { mmPerPtForScale } from './scale';
import type { PdfPage } from './types';

const page: PdfPage = {
  widthPt: 842,
  heightPt: 595,
  generator: null,
  texts: [],
  paths: [
    {
      index: 0,
      closed: false,
      style: { widthPt: 1, stroke: '#000000', fill: null, dash: [], layer: null },
      segments: [
        { kind: 'line', a: { x: 100, y: 100 }, b: { x: 340, y: 100 } },
        {
          kind: 'curve',
          a: { x: 340, y: 100 },
          c1: { x: 360, y: 100 },
          c2: { x: 380, y: 120 },
          b: { x: 380, y: 140 },
        },
      ],
    },
  ],
};

describe('kalibrace měřítka čarou', () => {
  it('mm na jednotku z délky čáry a skutečné vzdálenosti', () => {
    // 240 bodů listu = 6 m → 25 mm na bod
    expect(calibrateFromLine({ x: 100, y: 100 }, { x: 340, y: 100 }, 6000)).toBe(25);
    // obrázek: 400 px = 10 m → 25 mm na pixel
    expect(calibrateFromLine({ x: 0, y: 0 }, { x: 0, y: 400 }, 10000)).toBe(25);
  });

  it('odmítne nulovou čáru a nekladnou délku', () => {
    expect(calibrateFromLine({ x: 1, y: 1 }, { x: 1, y: 1 }, 1000)).toBeNull();
    expect(calibrateFromLine({ x: 0, y: 0 }, { x: 10, y: 0 }, 0)).toBeNull();
  });

  it('měřítko 1 : n z mm na bod (i nestandardní, na desetiny)', () => {
    expect(scaleDenominator(mmPerPtForScale(50))).toBe(50);
    expect(scaleDenominator(mmPerPtForScale(48.73))).toBe(48.7);
  });

  it('přichytí bod ke konci čáry nebo oblouku v dosahu, jinak nechá bod', () => {
    expect(nearestVertex(page, { x: 103, y: 98 }, 5)).toEqual({ x: 100, y: 100 });
    expect(nearestVertex(page, { x: 378, y: 143 }, 5)).toEqual({ x: 380, y: 140 });
    expect(nearestVertex(page, { x: 200, y: 200 }, 5)).toBeNull();
  });
});
