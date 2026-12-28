import { describe, expect, it } from 'vitest';
import { DEFAULT_LAYOUT, PANEL_MAX, PANEL_MIN, fitWidths, readLayout } from './layout';

const sized = (left: number, right: number, open = { left: true, right: true }) => ({
  ...DEFAULT_LAYOUT,
  width: { left, right },
  open,
});

describe('rozložení panelů (#138)', () => {
  it('dá zvolené šířky, když se vedle nich výkres vejde', () => {
    expect(fitWidths(sized(300, 420), 1920)).toEqual({ left: 300, right: 420 });
  });
  it('v menším okně zúží oba panely poměrně a výkresu nechá místo', () => {
    for (const width of [900, 1024, 1280]) {
      const w = fitWidths(sized(500, 300), width);
      expect(w.left + w.right).toBeLessThanOrEqual(Math.max(400, width - 560));
      expect(Math.min(w.left, w.right)).toBeGreaterThanOrEqual(PANEL_MIN);
      expect(w.left).toBeGreaterThanOrEqual(w.right);
    }
  });
  it('sbalený panel místo nebere', () => {
    expect(fitWidths(sized(500, 300, { left: true, right: false }), 1100).left).toBe(500);
  });
  it('poškozené a nesmyslné hodnoty nahradí', () => {
    for (const raw of [null, '', '{', '5', '[]', '{"width":{"left":"x"},"open":3}'])
      expect(readLayout(raw)).toEqual(DEFAULT_LAYOUT);
    expect(readLayout('{"width":{"left":9999,"right":-5}}').width).toEqual({
      left: PANEL_MAX,
      right: PANEL_MIN,
    });
    expect(readLayout('{"open":{"left":false},"sheet":null}')).toEqual({
      ...DEFAULT_LAYOUT,
      open: { left: false, right: true },
      sheet: null,
    });
  });
});
