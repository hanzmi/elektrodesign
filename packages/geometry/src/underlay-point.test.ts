import { describe, expect, it } from 'vitest';
import { underlayToFloor } from './calibration';

describe('bod podkladu → podlaží', () => {
  it('výřez, měřítko, otočení a posun jako při vykreslení podkladu', () => {
    const u = { crop: { x: 100, y: 50 }, mmPerUnit: 10, rotationDeg: 0, offsetMm: { x: 5, y: 7 } };
    expect(underlayToFloor(u, { x: 110, y: 60 })).toEqual({ x: 105, y: 107 });
    const r = underlayToFloor({ ...u, rotationDeg: 90 }, { x: 110, y: 50 })!;
    expect(r.x).toBeCloseTo(5);
    expect(r.y).toBeCloseTo(107);
    expect(underlayToFloor({ ...u, mmPerUnit: null }, { x: 0, y: 0 })).toBeNull();
    expect(underlayToFloor({ ...u, crop: null }, { x: 1, y: 2 })).toEqual({ x: 15, y: 27 });
  });
});
