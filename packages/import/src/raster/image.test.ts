import { describe, expect, it } from 'vitest';
import { inkMask, otsuThreshold, strokeWidthAt, strokeWidths, toGray } from './image';
import { flatImage } from './synthetic';

describe('rastr: šedotón, práh, tloušťky tahů', () => {
  it('RGBA → šedotón (průhledné = bílé)', () => {
    const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 0, 10, 20, 30, 255]);
    const g = toGray(rgba, 3, 1);
    expect([...g.data]).toEqual([54, 255, 19]);
  });

  it('Otsu oddělí tah od papíru', () => {
    const img = flatImage();
    const t = otsuThreshold(img);
    expect(t).toBeGreaterThanOrEqual(80);
    expect(t).toBeLessThan(255);
    const m = inkMask(img, t);
    expect(m.data[55 * img.width + 60]).toBe(1); // stěna
    expect(m.data[200 * img.width + 300]).toBe(0); // podlaha
  });

  it('tloušťky tahů: tenké čáry a dvě tloušťky stěn', () => {
    const img = flatImage();
    const s = strokeWidths(inkMask(img, otsuThreshold(img)));
    expect(s.linePx).toBeLessThanOrEqual(2);
    expect(s.wallsPx).toEqual([12, 30]);
  });

  it('tloušťka tahu v bodě: stěna 30 px, příčka 12 px, kousek vedle čáry, mimo nic', () => {
    const m = inkMask(flatImage());
    expect(strokeWidthAt(m, 60, 200)).toBe(30);
    expect(strokeWidthAt(m, 400, 150)).toBe(12);
    expect(strokeWidthAt(m, 408, 150)).toBe(12);
    expect(strokeWidthAt(m, 300, 250)).toBeNull();
  });
});
