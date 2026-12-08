import { describe, expect, it } from 'vitest';
import { add, distance, length, nearlyEqual, sub, vec2 } from './vec2';

describe('vec2', () => {
  it('základní operace v mm', () => {
    expect(add(vec2(1, 2), vec2(3, 4))).toEqual({ x: 4, y: 6 });
    expect(sub(vec2(3, 4), vec2(1, 1))).toEqual({ x: 2, y: 3 });
    expect(length(vec2(3000, 4000))).toBe(5000);
    expect(distance(vec2(0, 0), vec2(19380, 0))).toBe(19380);
    expect(nearlyEqual(vec2(0, 0), vec2(0, 0.0005))).toBe(true);
    expect(nearlyEqual(vec2(0, 0), vec2(0, 1), 0.5)).toBe(false);
  });
});
