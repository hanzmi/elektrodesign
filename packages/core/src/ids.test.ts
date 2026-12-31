import { describe, expect, it } from 'vitest';
import { createSeededIdGenerator, createUlidGenerator, isId } from './ids';

describe('ids', () => {
  it('ULID má 26 znaků Crockford Base32 a začíná časem', () => {
    const gen = createUlidGenerator({ now: () => 0, randomBytes: (n) => new Uint8Array(n) });
    expect(gen.next()).toBe('0'.repeat(26));
    const real = createUlidGenerator().next();
    expect(isId(real)).toBe(true);
  });

  it('kóduje čas big-endian tak, aby ID šla řadit', () => {
    const zero = (n: number) => new Uint8Array(n);
    const a = createUlidGenerator({ now: () => 1000, randomBytes: zero }).next();
    const b = createUlidGenerator({ now: () => 1001, randomBytes: zero }).next();
    expect(a < b).toBe(true);
  });

  it('kóduje 80 bitů náhody bez ztráty', () => {
    const gen = createUlidGenerator({
      now: () => 0,
      randomBytes: (n) => new Uint8Array(n).fill(255),
    });
    expect(gen.next().slice(10)).toBe('Z'.repeat(16));
  });

  it('stejný seed dá stejnou posloupnost, jiný seed jinou', () => {
    const take = (seed: number) => {
      const g = createSeededIdGenerator(seed);
      return [g.next(), g.next(), g.next()];
    };
    expect(take(42)).toEqual(take(42));
    expect(take(42)).not.toEqual(take(43));
    expect(new Set(take(42)).size).toBe(3);
    take(42).forEach((id) => expect(isId(id)).toBe(true));
  });

  it('ve stejné milisekundě i po vrácení hodin jdou ID v pořadí vzniku', () => {
    let t = 1000;
    const real = createUlidGenerator({ now: () => t });
    const list = Array.from({ length: 500 }, () => real.next());
    t = 990;
    list.push(real.next(), real.next());
    t = 1001;
    list.push(real.next());
    expect(list).toEqual([...new Set(list)].sort());
    expect(list.every(isId)).toBe(true);
  });

  it('po vyčerpání náhodné části pokračuje další milisekundou', () => {
    const gen = createUlidGenerator({
      now: () => 5,
      randomBytes: (n) => new Uint8Array(n).fill(255),
    });
    const [a, b] = [gen.next(), gen.next()];
    expect(a < b).toBe(true);
    expect(isId(b)).toBe(true);
  });

  it('odmítne čas mimo rozsah', () => {
    expect(() => createUlidGenerator({ now: () => -1 }).next()).toThrow(RangeError);
  });

  it('isId odmítne cizí řetězce', () => {
    expect(isId('abc')).toBe(false);
    expect(isId(123)).toBe(false);
    expect(isId('8ZZZZZZZZZZZZZZZZZZZZZZZZZ')).toBe(false);
  });
});
