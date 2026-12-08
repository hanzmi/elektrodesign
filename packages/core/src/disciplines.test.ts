import { describe, expect, it } from 'vitest';
import { DisciplineRegistry } from './disciplines';

describe('DisciplineRegistry', () => {
  it('registruje profese a odmítne duplicitu', () => {
    const r = new DisciplineRegistry();
    const m = { id: 'x', titleKey: 'x', deviceKinds: [], lineKinds: [], distributorKinds: [] };
    r.register(m);
    expect(r.get('x')).toBe(m);
    expect(r.list()).toEqual([m]);
    expect(() => r.register(m)).toThrow();
    expect(r.get('y')).toBeUndefined();
  });
});
