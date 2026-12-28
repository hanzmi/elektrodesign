import { describe, expect, it } from 'vitest';
import { PANEL_ACCESSORIES, panelAccessories } from './accessories';
import { DIN_PRODUCTS } from './din';
import { PANEL_ACCESSORY_KINDS, newProduct } from './schema';

describe('příslušenství rozvaděče', () => {
  it('pokrývá všechny druhy ze zadání, má objednací číslo i technický list', () => {
    expect(new Set(PANEL_ACCESSORIES.map((v) => v.kind))).toEqual(new Set(PANEL_ACCESSORY_KINDS));
    const codes = [...PANEL_ACCESSORIES, ...DIN_PRODUCTS].map((v) => v.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const v of PANEL_ACCESSORIES) {
      expect(v.orderCode, v.code).toBeTruthy();
      expect(v.datasheetUrl, v.code).toMatch(/^https:/);
      expect(v.priceCzk ?? null).toBeNull();
    }
  });

  it.each([
    ['OEZ-37379', { poles: 3, modules: 57, crossSectionMm2: 16, ratedCurrentA: 80 }],
    ['SCHNEIDER-LGY412548', { poles: 4, ratedCurrentA: 125, widthMm: 126 }],
    ['WAGO-2002-2201-098-000', { levels: 2, crossSectionMm2: 2.5, widthMm: 7.2 }],
    ['PHOENIX-3022218', { widthMm: 9.5 }],
    ['WAGO-216-244', { crossSectionMm2: 1.5 }],
  ])('%s souhlasí s listem', (code, technical) => {
    expect(panelAccessories({ catalogItems: [] }).get(code)?.technical).toMatchObject(technical);
  });

  it('vlastní položka projektu má přednost a jde založit', () => {
    const own = { catalog: 'accessory', code: 'OEZ-37379', kind: 'comb', name: 'Můj hřeben' };
    expect(newProduct.parse(own)).toMatchObject(own);
    expect(panelAccessories({ catalogItems: [own] }).get('OEZ-37379')?.name).toBe('Můj hřeben');
    expect(newProduct.safeParse({ ...own, kind: 'jiné' }).success).toBe(false);
  });
});
