import { describe, expect, it } from 'vitest';
import { parseBreaker, parseCable, parseEnclosureNotes, parseRcd } from './values';

describe('parsery hodnot z výkresu rozvaděče', () => {
  it('jistič: charakteristika, proud, póly (vč. +N)', () => {
    expect(parseBreaker('B16A/3')).toEqual({ curve: 'B', ratedA: 16, poles: '3' });
    expect(parseBreaker('B16A/1')).toEqual({ curve: 'B', ratedA: 16, poles: '1' });
    expect(parseBreaker('B16/1+N')).toEqual({ curve: 'B', ratedA: 16, poles: '1+N' });
    expect(parseBreaker('C20A/3')).toEqual({ curve: 'C', ratedA: 20, poles: '3' });
    expect(parseBreaker(' b6a/1 ')).toEqual({ curve: 'B', ratedA: 6, poles: '1' });
    expect(parseBreaker('CYKY-J 3x2,5')).toBeNull();
    expect(parseBreaker('FA4')).toBeNull();
  });

  it('chránič: proud / póly / reziduální proud (A s desetinnou čárkou), typ v závorce', () => {
    expect(parseRcd('40/4/0,03')).toEqual({ ratedA: 40, poles: 4, residualMa: 30, type: null });
    expect(parseRcd('25/4/0,03 (B)')).toEqual({ ratedA: 25, poles: 4, residualMa: 30, type: 'B' });
    expect(parseRcd('40/2/0.3')).toEqual({ ratedA: 40, poles: 2, residualMa: 300, type: null });
    expect(parseRcd('B16A/3')).toBeNull();
  });

  it('kabel: typ, počet žil a průřez (x i ×, desetinná čárka)', () => {
    expect(parseCable('CYKY-J 5x4')).toEqual({ type: 'CYKY-J', cores: 5, crossSectionMm2: 4 });
    expect(parseCable('CYKY-J 3x2,5')).toEqual({
      type: 'CYKY-J',
      cores: 3,
      crossSectionMm2: 2.5,
    });
    expect(parseCable('CYKY-J 5×6')).toEqual({ type: 'CYKY-J', cores: 5, crossSectionMm2: 6 });
    expect(parseCable('JYTY 2x1')).toEqual({ type: 'JYTY', cores: 2, crossSectionMm2: 1 });
    expect(parseCable('B16A/3')).toBeNull();
  });

  it('poznámky ke skříni: výrobce a typ, TE, rozměry, krytí, max. proud', () => {
    expect(
      parseEnclosureNotes([
        'HAGER VU48NE',
        'min. 48 + 8 TE',
        'Rozměry 755 x 348 x 95',
        'Krytí IP30/20B',
        'Max. proud AC 63A',
      ]),
    ).toEqual({
      manufacturer: 'Hager',
      type: 'VU48NE',
      modulesMin: 48,
      modulesExtra: 8,
      dimensionsMm: [755, 348, 95],
      ip: 'IP30/20B',
      maxCurrentA: 63,
    });
    expect(parseEnclosureNotes(['min. 252 TE'])).toEqual({
      manufacturer: null,
      type: null,
      modulesMin: 252,
      modulesExtra: null,
      dimensionsMm: null,
      ip: null,
      maxCurrentA: null,
    });
  });
});
