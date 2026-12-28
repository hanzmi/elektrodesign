import type { GaRole } from '@ed/core';
import { describe, expect, it } from 'vitest';
import { type ProductObject, coverRoles, dptBits, matchDpt } from './knx-objects';

const object = (o: Partial<ProductObject> & { in?: boolean; out?: boolean }): ProductObject => ({
  number: 0,
  name: 'Kanál',
  bits: null,
  dpts: [],
  module: null,
  flags: { communication: true, read: false, write: o.in ?? false, transmit: o.out ?? false },
  ...o,
});

const cover = (roles: [GaRole, number][], objects: ProductObject[]) =>
  coverRoles({}, new Map(roles), objects);

describe('shoda datových typů', () => {
  it('podtyp, hlavní typ, jen velikost a neshoda', () => {
    expect(matchDpt('5.001', { bits: 8, dpts: ['5.004', '5.001'] })).toBe('exact');
    expect(matchDpt('5.001', { bits: 8, dpts: ['5'] })).toBe('main');
    expect(matchDpt('5.001', { bits: 8, dpts: [] })).toBe('size');
    // stejná velikost, ale výrobce uvádí jiný typ
    expect(matchDpt('7.600', { bits: 16, dpts: ['9.001'] })).toBe('no');
    expect(matchDpt('5.001', { bits: null, dpts: [] })).toBe('no');
    expect(dptBits('232.600')).toBe(24);
    expect(dptBits('999.001')).toBeNull();
  });
});

describe('pokrytí rolí objekty výrobku', () => {
  it('rozliší povel a stav podle příznaků a vybere nejlepší shodu', () => {
    const [on, status, value] = cover(
      [
        ['light.switch', 1],
        ['light.switchStatus', 1],
        ['light.value', 1],
      ],
      [
        object({ number: 0, bits: 1, dpts: ['1.001'], in: true }),
        object({ number: 1, bits: 1, dpts: ['1'], in: true }),
        object({ number: 2, bits: 1, dpts: ['1.011'], out: true }),
        object({ number: 3, bits: 8, out: true }),
      ],
    );
    expect(on).toMatchObject({ match: 'exact', dpt: '1.001', objects: [{ number: 0 }] });
    expect(status).toMatchObject({ match: 'main', objects: [{ number: 2 }] });
    expect(value).toMatchObject({ match: 'no', objects: [] });
  });

  it('málo objektů ohlásí, u opakovaných modulů počet nezná', () => {
    const one = object({ bits: 1, dpts: ['1.001'], in: true });
    expect(cover([['light.switch', 2]], [one])[0]).toMatchObject({ needed: 2, tooFew: true });
    expect(cover([['light.switch', 2]], [one, { ...one, number: 5 }])[0]!.tooFew).toBe(false);
    expect(cover([['light.switch', 2]], [{ ...one, module: 'MD-1' }])[0]!.tooFew).toBe(false);
  });

  it('objekt s vypnutou komunikací nepomůže', () => {
    const off = object({ bits: 1, dpts: ['1.001'] });
    off.flags = { communication: false, read: true, write: true, transmit: true };
    expect(cover([['light.switch', 1]], [off])[0]!.match).toBe('no');
  });
});
