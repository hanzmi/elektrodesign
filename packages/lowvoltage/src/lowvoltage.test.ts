import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import { DisciplineRegistry } from '@ed/core';
import { shapesBounds } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import {
  LOW_VOLTAGE_DISCIPLINE,
  LV_CATEGORY_SYMBOL,
  LV_SYMBOL_IDS,
  disciplineOf,
  isLvSymbol,
  lvDepthU,
  lvSymbolShapes,
} from './index';

describe('profese slaboproud (v2 S1)', () => {
  it('disciplineOf: kategorie slaboproudu vs. elektro', () => {
    expect(disciplineOf('dataOutlet')).toBe('lowVoltage');
    expect(disciplineOf('ezsSiren')).toBe('lowVoltage');
    expect(disciplineOf('socket')).toBe('electrical');
    expect(disciplineOf('windowContact')).toBe('electrical');
  });

  it('registrace do DisciplineRegistry', () => {
    const r = new DisciplineRegistry();
    r.register(LOW_VOLTAGE_DISCIPLINE);
    expect(r.get('lowVoltage')?.deviceKinds).toContain('camera');
  });

  it('každá kategorie slaboproudu má značku a položky katalogu odkazují na známé značky', () => {
    for (const c of LOW_VOLTAGE_DISCIPLINE.deviceKinds)
      expect(LV_CATEGORY_SYMBOL[c as keyof typeof LV_CATEGORY_SYMBOL], c).toBeDefined();
    for (const i of DEFAULT_CATALOG_CZ.items.filter(
      (x) => disciplineOf(x.category) === 'lowVoltage',
    ))
      expect(isLvSymbol(i.symbol), i.code).toBe(true);
  });
});

describe('značky slaboproudu IEC 60617DB', () => {
  it('značky začínají na líci, hloubka odpovídá obrysu, na střed se posunou o polovinu', () => {
    for (const id of LV_SYMBOL_IDS) {
      const shapes = lvSymbolShapes(id, 2.6, false);
      const b = shapesBounds(shapes);
      expect(b.minX, id).toBeCloseTo(0, 5);
      expect(b.maxX, id).toBeLessThanOrEqual(lvDepthU(id) + 1e-9);
      const c = shapesBounds(lvSymbolShapes(id, 2.6, true));
      expect(c.minX, id).toBeCloseTo(-lvDepthU(id) / 2, 5);
    }
  });

  it('kvalifikátory A00109 a S01872', () => {
    const texts = (id: (typeof LV_SYMBOL_IDS)[number]) =>
      lvSymbolShapes(id, 2.6, false).flatMap((s) => (s.kind === 'text' ? [s.text] : []));
    expect(texts('dataOutlet')).toEqual(['TD']);
    expect(texts('dataOutlet2')).toEqual(['2TD']);
    expect(texts('tvOutlet')).toEqual(['TV']);
    expect(texts('camera')).toEqual(['CC']);
    expect(texts('ezsPir')).toEqual(['))', 'IR']);
    expect(texts('ezsContact')).toEqual(['MK']);
    expect(texts('ezsSiren')).toEqual([]);
  });

  it('měřítko: velikost 26 je desetkrát 2,6', () => {
    const a = shapesBounds(lvSymbolShapes('ezsPir', 2.6, false));
    const b = shapesBounds(lvSymbolShapes('ezsPir', 26, false));
    expect(b.maxX).toBeCloseTo(a.maxX * 10, 5);
  });
});
