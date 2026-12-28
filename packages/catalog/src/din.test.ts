import { describe, expect, it } from 'vitest';
import { DIN_PRODUCTS, dinProduct, dinProducts } from './din';

const none = { catalogItems: [] };

describe('vestavěné přístroje na DIN lištu', () => {
  it('pokrývají všech 11 výrobců ze zadání a každý má technický list', () => {
    expect([...new Set(DIN_PRODUCTS.map((v) => v.manufacturer))].sort()).toEqual([
      'ABB',
      'Eaton',
      'Hager',
      'MDT',
      'Mean Well',
      'Noark',
      'OEZ',
      'Phoenix Contact',
      'Schneider Electric',
      'Siemens',
      'WAGO',
    ]);
    for (const v of DIN_PRODUCTS) {
      expect(v.datasheetUrl, v.code).toMatch(/^https:/);
      expect(v.orderCode, v.code).toBeTruthy();
      expect(v.priceCzk ?? null).toBeNull();
    }
    expect(new Set(DIN_PRODUCTS.map((v) => v.code)).size).toBe(DIN_PRODUCTS.length);
  });

  it.each([
    ['OEZ-41640', { ratedCurrentA: 16, characteristic: 'B', poles: 1, breakingKa: 10 }, 1.8],
    ['OEZ-41789', { ratedCurrentA: 16, characteristic: 'C', poles: 3, breakingKa: 10 }, 4.8],
    ['HAGER-MBN116', { ratedCurrentA: 16, characteristic: 'B', poles: 1, breakingKa: 6 }, 2.44],
    ['SIEMENS-5SL6116-6', { ratedCurrentA: 16, characteristic: 'B', modules: 1 }, 1.9],
    ['EATON-242468', { ratedCurrentA: 6, characteristic: 'C', poles: 3, modules: 3 }, 4.4],
    ['ABB-2CDS251103R0164', { ratedCurrentA: 16, characteristic: 'C', modules: 2 }, 5],
    ['NOARK-100008', { ratedCurrentA: 16, characteristic: 'B', poles: 1, breakingKa: 6 }, null],
    ['MDT-AKS-0816.03', { channels: 8, channelType: 'switch', modules: 6 }, null],
    ['MW-HDR-100-24', { dcVoltageV: 24, dcPowerW: 92, modules: 4 }, null],
  ])('%s souhlasí s listem', (code, parameters, loss) => {
    const v = dinProduct(none, code)!;
    expect(v.parameters).toMatchObject(parameters);
    expect(v.technical?.powerLossW ?? null).toBe(loss);
  });

  it('šířka v modulech odpovídá šířce v milimetrech', () => {
    for (const v of DIN_PRODUCTS)
      if (v.parameters.modules && v.technical?.widthMm)
        expect(Math.abs(v.technical.widthMm / v.parameters.modules - 17.5), v.code).toBeLessThan(1);
  });

  it('vlastní položka projektu má přednost před vestavěnou', () => {
    const own = {
      catalog: 'din',
      code: 'OEZ-41640',
      kind: 'breaker',
      name: 'Moje',
      parameters: {},
    };
    const p = { catalogItems: [own] };
    expect(dinProduct(p, 'OEZ-41640')?.name).toBe('Moje');
    expect(dinProducts(p)).toHaveLength(DIN_PRODUCTS.length);
    expect(dinProduct(p, 'NENI')).toBeUndefined();
    expect(dinProduct(p, undefined)).toBeUndefined();
  });
});
