import { CATALOG_CATEGORIES, DEFAULT_CATALOG_CZ } from '@ed/catalog';
import { LV_SYMBOL_IDS } from '@ed/lowvoltage';
import { describe, expect, it } from 'vitest';
import {
  SYMBOL_IDS,
  isRecessed,
  shapesBounds,
  symbolDepthMm,
  symbolOf,
  symbolShapes,
} from './symbols';

describe('značky prvků', () => {
  it('každá značka má geometrii a sahá do místnosti na svou hloubku', () => {
    for (const id of SYMBOL_IDS) {
      const shapes = symbolShapes(id, 2.6, false);
      expect(shapes.length, id).toBeGreaterThan(0);
      const b = shapesBounds(shapes);
      if (isRecessed(id)) {
        expect(b.maxX, id).toBeCloseTo(0, 6);
        expect(b.minX, id).toBeLessThan(0);
      } else {
        expect(b.minX, id).toBeGreaterThanOrEqual(-1e-9);
        // nejvzdálenější bod značky odpovídá deklarované hloubce (±0,3 U kvůli háčkům a textu)
        // nápis sahá dál než jeho střed (odhad 0,6 výšky na znak)
        const textEnd = shapes.map((s) =>
          s.kind === 'text' ? s.x + (s.text.length * s.size * 0.6) / 2 : 0,
        );
        const far = Math.max(b.maxX, ...textEnd);
        expect(Math.abs(far - symbolDepthMm(id, 2.6)), id).toBeLessThan(0.3);
      }
    }
  });

  it('každý prvek výchozího katalogu má vlastní známou značku', () => {
    const known = new Set<string>([...SYMBOL_IDS, ...LV_SYMBOL_IDS]);
    for (const i of DEFAULT_CATALOG_CZ.items) {
      expect(known.has(i.symbol ?? ''), i.code).toBe(true);
      expect(symbolOf(i), i.code).toBe(i.symbol);
    }
    // vlastní položka bez značky dostane značku kategorie
    for (const category of CATALOG_CATEGORIES)
      expect(symbolOf({ symbol: null, category }), category).not.toBeNull();
  });

  it('velikost škáluje lineárně a vycentrovaná značka je kolem počátku', () => {
    const a = shapesBounds(symbolShapes('socket', 2.6, false));
    const b = shapesBounds(symbolShapes('socket', 26, false));
    expect(b.maxX).toBeCloseTo(a.maxX * 10, 6);
    const c = shapesBounds(symbolShapes('socket', 26, true));
    expect(c.minX).toBeCloseTo(-c.maxX, 6);
  });

  it('značka z katalogu, jinak podle kategorie', () => {
    expect(symbolOf({ symbol: 'switch6', category: 'switch' })).toBe('switch6');
    expect(symbolOf({ symbol: 'neznámá', category: 'switch' })).toBe('switch1');
    expect(symbolOf({ category: 'luminaire' } as never)).toBe('lightOutlet3');
    expect(symbolOf(null)).toBeNull();
  });

  it('slaboproud: značky z @ed/lowvoltage podle kategorie i položky (v2 S1)', () => {
    expect(symbolOf({ category: 'dataOutlet' } as never)).toBe('dataOutlet');
    expect(symbolOf({ symbol: 'dataOutlet2', category: 'dataOutlet' })).toBe('dataOutlet2');
    expect(symbolOf({ category: 'ezsDetector' } as never)).toBe('ezsPir');
    const shapes = symbolShapes('tvOutlet', 2.6, false);
    expect(shapes.some((x) => x.kind === 'text' && x.text === 'TV')).toBe(true);
    expect(symbolDepthMm('tvOutlet', 2.6)).toBeGreaterThan(2);
  });
});
