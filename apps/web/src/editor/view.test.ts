import { describe, expect, it } from 'vitest';
import { keepVisible, screenScale } from './view';

const from = { width: 1000, height: 800 };
const v = { scale: 0.1, x: 0, y: 0 };

describe('keepVisible', () => {
  it('po zmenšení plátna vrátí bod dovnitř a měřítko nechá', () => {
    const r = keepVisible(v, v, { x: 9000, y: 4000 }, from, { width: 600, height: 800 });
    expect(r).toEqual({ scale: 0.1, x: 600 - 48 - 900, y: 0 });
    // panel vlevo posune plátno, takže bod vypadne na druhé straně
    const left = keepVisible(v, { ...v, x: -300 }, { x: 1000, y: 100 }, from, from);
    expect(left.x + 100).toBe(48);
  });
  it('nehýbe výkresem, když bod vidět zůstal nebo nebyl ani předtím', () => {
    const small = { width: 600, height: 800 };
    expect(keepVisible(v, v, { x: 3000, y: 3000 }, from, small)).toEqual(v);
    expect(keepVisible(v, v, { x: 20000, y: 3000 }, from, small)).toEqual(v);
  });
});

it('měřítko na obrazovce', () => {
  expect(screenScale(96 / 25.4 / 50)).toBe(50);
  expect(screenScale(96 / 25.4 / 7.26)).toBe(7.3);
});
