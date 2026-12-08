import { describe, expect, it } from 'vitest';
import { inkMask, type Mask } from './image';
import { kernelForWallPx, maskComponents, openMask, wallMask } from './mask';
import { blank, fillRect, flatImage, line } from './synthetic';

const count = (m: Mask) => m.data.reduce((s, v) => s + v, 0);
const at = (m: Mask, x: number, y: number) => m.data[y * m.width + x];

describe('rastr: maska stěn', () => {
  it('otevření zachová obdélník tlustší než jádro a smaže tenké čáry', () => {
    const img = blank(100, 60);
    fillRect(img, 10, 10, 50, 30);
    line(img, 10, 45, 90, 45, 2);
    const m = openMask(inkMask(img), 7);
    expect(count(m)).toBe(40 * 20);
    expect(at(m, 60, 45)).toBe(0);
  });

  it('souvislé komponenty s plochou a obálkou (pořadí podle prvního pixelu)', () => {
    const img = blank(100, 60);
    fillRect(img, 10, 10, 20, 20);
    fillRect(img, 50, 5, 90, 15);
    const cs = maskComponents(inkMask(img));
    expect(cs.stats.map((c) => [c.area, c.x0, c.y0, c.x1, c.y1])).toEqual([
      [400, 50, 5, 90, 15],
      [100, 10, 10, 20, 20],
    ]);
  });

  it('maska stěn bytu: stěny zůstanou, nábytek, rámy oken, oblouk a text zmizí', () => {
    const img = flatImage();
    fillRect(img, 200, 300, 208, 330); // nožka patkového písma: tlustší než jádro, ale krátká
    fillRect(img, 530, 330, 560, 360); // samostatný sloup 30 × 30 px
    const r = wallMask(img);
    expect(r.kernelPx).toBeGreaterThanOrEqual(5);
    expect(r.kernelPx).toBeLessThan(12);
    expect(r.wallsPx).toEqual(expect.arrayContaining([12, 30]));
    const m = r.mask;
    expect(at(m, 60, 200)).toBe(1); // obvodová stěna
    expect(at(m, 400, 150)).toBe(1); // příčka
    expect(at(m, 300, 58)).toBe(0); // rám okna
    expect(at(m, 170, 150)).toBe(0); // stůl
    expect(at(m, 151, 305)).toBe(0); // text
    expect(at(m, 470, 290)).toBe(0); // křídlo dveří
    expect(at(m, 204, 320)).toBe(0); // nožka písma
    expect(at(m, 545, 345)).toBe(1); // sloup u terasy: krátký, ale tlustý v obou směrech
  });

  it('jádro ze vzorové stěny: 60 % tloušťky, aspoň 3 px', () => {
    expect([kernelForWallPx(12), kernelForWallPx(30), kernelForWallPx(3)]).toEqual([7, 18, 3]);
  });

  it('pevné jádro (vzorová stěna) přepíše odhad', () => {
    const r = wallMask(flatImage(), { kernelPx: 20 });
    expect(r.kernelPx).toBe(20);
    expect(at(r.mask, 60, 200)).toBe(1);
    expect(at(r.mask, 400, 150)).toBe(0); // příčka 12 px je tenčí než jádro
  });
});
