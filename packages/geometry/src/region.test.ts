import { describe, expect, it } from 'vitest';
import { regionAreaM2, sharedAreasM2 } from './region';

const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];
const any = (inside: readonly boolean[]) => inside.some(Boolean);

describe('plochy překrytých tvarů', () => {
  it('společné místo patří prvnímu tvaru', () => {
    const [a, b] = sharedAreasM2([rect(0, 2700, 10_000, 600), rect(4700, 0, 600, 6000)]);
    expect(a).toBeCloseTo(6, 9);
    expect(b).toBeCloseTo(3.24, 9);
  });
  it('sdílená hrana nic neodečte a pořadí součet nezmění', () => {
    const shapes = [rect(0, 0, 1000, 1000), rect(1000, 0, 1000, 1000), rect(500, 500, 1000, 1000)];
    const sum = (l: number[]) => l.reduce((s, v) => s + v, 0);
    expect(sharedAreasM2(shapes.slice(0, 2))).toEqual([1, 1]);
    expect(sum(sharedAreasM2(shapes))).toBeCloseTo(2.5, 9);
    expect(sum(sharedAreasM2([...shapes].reverse()))).toBeCloseTo(2.5, 9);
  });
  it('šikmé tvary, obrácený směr a nekonvexní tvar', () => {
    const diamond = [
      { x: 0, y: -1000 },
      { x: 1000, y: 0 },
      { x: 0, y: 1000 },
      { x: -1000, y: 0 },
    ];
    expect(regionAreaM2([diamond, rect(0, -2000, 2000, 4000)], ([a, b]) => a! && b!)).toBeCloseTo(
      1,
      9,
    );
    const l = [
      { x: 0, y: 0 },
      { x: 3000, y: 0 },
      { x: 3000, y: 1000 },
      { x: 1000, y: 1000 },
      { x: 1000, y: 3000 },
      { x: 0, y: 3000 },
    ];
    expect(regionAreaM2([[...l].reverse(), diamond], any)).toBeCloseTo(5 + 2 - 0.5, 9);
  });
  it('nic a zaniklý tvar mají nulu', () => {
    expect(sharedAreasM2([])).toEqual([]);
    expect(sharedAreasM2([[{ x: 0, y: 0 }], rect(0, 0, 1000, 1000)])).toEqual([0, 1]);
  });
});
