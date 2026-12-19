import { expect, it } from 'vitest';
import { masonryPlan } from './masonry';
const m = {
  name: 'Test',
  length: 600,
  height: 250,
  depth: 200,
  joint: 0,
  bed: 0,
  shift: 300,
  base: 0,
  top: 0,
  left: 0,
  right: 0,
  reverse: false,
};
const windowHole = {
  kind: 'window' as const,
  offsetMm: 600,
  widthMm: 400,
  sillMm: 125,
  heightMm: 250,
  swing: null,
};
it('střídá řady, respektuje spáry a dořez poslední řady', () => {
  const r = masonryPlan(1202, 450, [], { ...m, bed: 2, joint: 2 });
  expect(r.pieces.map((p) => [p.w, p.h])).toEqual([
    [600, 250],
    [600, 250],
    [300, 198],
    [600, 198],
    [298, 198],
  ]);
  expect(r.pieces.filter((p) => p.full)).toHaveLength(2);
});
it('výřezy okna nezapočítá dvakrát a oddělí samostatné díly', () => {
  const r = masonryPlan(1200, 500, [windowHole], m);
  expect(r.pieces.filter((p) => p.notches.length)).toHaveLength(3);
  expect(
    r.pieces.reduce((a, p) => a + p.w * p.h - p.notches.reduce((b, c) => b + c.w * c.h, 0), 0),
  ).toBe(500000);
  const d = masonryPlan(600, 250, [{ ...windowHole, offsetMm: 300, widthMm: 200, sillMm: 0 }], m);
  expect(d.pieces.map((p) => p.w)).toEqual([200, 200]);
});
it('zohlední pouzdro, okraje, výšku i směr', () => {
  const r = masonryPlan(
    1800,
    300,
    [{ ...windowHole, kind: 'pocketDoor', sillMm: 0, heightMm: 500 }],
    { ...m, left: 100, right: -50, base: 20, top: 30, reverse: true },
  );
  expect(r.width).toBe(1850);
  expect(r.rise).toBe(250);
  expect(r.pieces[0]?.x).toBe(1250);
  expect(r.pieces.reduce((n, p) => n + p.w, 0)).toBe(1050);
});
it('rozdělí tvárnici vodorovně a odmítne neplatné rozměry', () => {
  expect(
    masonryPlan(
      600,
      250,
      [{ ...windowHole, offsetMm: 300, widthMm: 600, sillMm: 50, heightMm: 100 }],
      m,
    ).pieces.map((p) => p.h),
  ).toEqual([50, 100]);
  expect(() => masonryPlan(600, 250, [], { ...m, length: 0 })).toThrow();
  expect(() => masonryPlan(600, 250000, [], m)).toThrow();
});
