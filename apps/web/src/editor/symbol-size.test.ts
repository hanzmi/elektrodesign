import { describe, expect, it } from 'vitest';
import { SYMBOL_MM, SYMBOL_PX, realSizeMm, symbolScaleRange, symbolSizeMm } from './symbol-size';

const socket = realSizeMm({ category: 'socket' }, null);
/** Velikost značky zásuvky při měřítku px/mm, jak ji počítá editor. */
const at = (scale: number, real = socket) => symbolSizeMm(symbolScaleRange(1 / scale), real);

describe('velikost značky podle přiblížení', () => {
  it('v oddáleném pohledu se nemění', () => {
    expect(at(0.01)).toBe(SYMBOL_MM);
    expect(at(0.1)).toBe(SYMBOL_MM);
  });
  it('při přibližování drží velikost na obrazovce, vůči půdorysu se zmenšuje', () => {
    for (const scale of [0.15, 0.2, 0.3]) expect(at(scale) * scale).toBeCloseTo(SYMBOL_PX);
  });
  it('pod skutečnou velikost nejde a dál roste s půdorysem', () => {
    expect(at(0.5)).toBe(71);
    expect(at(5)).toBe(71);
  });
  it('na obrazovce se při přibližování nikdy nezmenší', () => {
    let last = 0;
    for (let scale = 0.005; scale < 5; scale *= 1.15) {
      const px = at(scale) * scale;
      expect(px).toBeGreaterThanOrEqual(last - 1e-9);
      last = px;
    }
  });
  it('člen rámečku má jeho rozteč, skříň se nezmenšuje', () => {
    expect(at(5, realSizeMm({ category: 'socket' }, 80))).toBe(80);
    expect(at(5, realSizeMm({ category: 'panel' }, null))).toBe(SYMBOL_MM);
  });
});
