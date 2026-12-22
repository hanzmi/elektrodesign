import { expect, it } from 'vitest';
import { photometry, visible, grid } from './lighting-model';
const a = { x: 1000, y: 1000 },
  b = { x: 3000, y: 1000 };
const room = [
  { x: 0, y: 0 },
  { x: 4000, y: 0 },
  { x: 4000, y: 3000 },
  { x: 0, y: 3000 },
];
const lamp = { a, b: a, z: 2800, beam: 120, flux: 1000 };
it('Lambertův zdroj přímo pod osou, mimo osu a nad zdrojem', () => {
  const lx = photometry(lamp, 800, room);
  expect(lx(a)).toBeCloseTo(1000 / (4 * Math.PI));
  expect(lx(b)).toBeCloseTo(lx(a) / 4);
  expect(photometry(lamp, 2800, room)(a)).toBe(0);
});
it('pásek svítí symetricky po celé délce a stmívání je lineární', () => {
  const strip = { ...lamp, b };
  const lx = photometry(strip, 800, room);
  expect(lx(a)).toBeCloseTo(lx(b));
  expect(lx({ x: 2000, y: 1000 })).toBeGreaterThan(lx(a));
  expect(photometry({ ...strip, flux: 500 }, 800, room)(a)).toBeCloseTo(lx(a) / 2);
});
it('světlo neprojde za roh místnosti', () => {
  const l = [
    ...room.slice(0, 2),
    { x: 4000, y: 1500 },
    { x: 1500, y: 1500 },
    { x: 1500, y: 3000 },
    room[3]!,
  ];
  const p = { x: 1000, y: 2500 };
  expect(visible(b, p, l)).toBe(false);
  expect(photometry({ ...lamp, a: b, b }, 800, l)(p)).toBe(0);
  expect(grid(l).points.some((v) => !v)).toBe(true);
});
