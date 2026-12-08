import type { WallsFromOutlines } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import type { PdfText } from '../pdf/types';
import { proposeRooms } from './propose';

const tx = (str: string, x: number, y: number, sizePt = 12): PdfText => ({
  str,
  at: { x, y },
  angleDeg: 0,
  sizePt,
});

/** Dům 6 × 4 m (osy), obvod 250 mm, příčka 125 mm v x = 2500: dvě místnosti. */
const walls: WallsFromOutlines = {
  nodes: [
    { x: 0, y: 0 },
    { x: 2500, y: 0 },
    { x: 6000, y: 0 },
    { x: 6000, y: 4000 },
    { x: 2500, y: 4000 },
    { x: 0, y: 4000 },
  ],
  walls: [
    [0, 1, 250],
    [1, 2, 250],
    [2, 3, 250],
    [3, 4, 250],
    [4, 5, 250],
    [5, 0, 250],
    [1, 4, 125],
  ].map(([start, end, t]) => ({
    start: start!,
    end: end!,
    thicknessMm: t!,
    measuredThicknessMm: t!,
    snapped: true,
    confidence: 0.9,
  })),
  gaps: [],
  rejected: [],
  unclosedCorners: [],
};

// 1 pt = 10 mm; výřez kolem domu, tabulka vpravo mimo výřez
const opts = { mmPerPt: 10, crop: { x0: -10, y0: -10, x1: 620, y1: 420 } };
const table = [
  tx('OZN.', 1000, 100),
  tx('NÁZEV MÍSTNOSTI', 1040, 100),
  tx('SV.V.', 1200, 100),
  tx('PLOCHA', 1300, 100),
  ...[
    ['1', 'POKOJ', '2,60', '8,70'],
    ['2', 'KUCHYŇ', '2,60', '13,50'],
    ['3', 'SPÍŽ', '2,60', '2,00'],
  ].flatMap(([n, name, h, a], i) => [
    tx(n!, 1000, 130 + 30 * i),
    tx(name!, 1040, 130 + 30 * i),
    tx(h!, 1200, 130 + 30 * i),
    tx(a!, 1300, 130 + 30 * i),
  ]),
];

describe('místnosti z importu', () => {
  it('oblast s číslem z tabulky dostane název, druh, výšku a plochu z tabulky', () => {
    const r = proposeRooms([...table, tx('1', 100, 200), tx('2', 400, 200)], walls, opts);
    expect(r.rooms.map((m) => [m.number, m.name, m.type, m.clearHeightMm, m.areaTableM2])).toEqual([
      ['1', 'Pokoj', 'room', 2600, 8.7],
      ['2', 'Kuchyň', 'kitchen', 2600, 13.5],
    ]);
    const [a, b] = r.rooms;
    expect(a!.areaM2).toBeCloseTo(2.3125 * 3.75, 2);
    expect(b!.areaM2).toBeCloseTo(3.3125 * 3.75, 2);
    // semínko leží v místnosti (u čísla)
    expect(a!.seed.x).toBeGreaterThan(125);
    expect(a!.seed.x).toBeLessThan(2437.5);
    expect(b!.seed.x).toBeGreaterThan(2562.5);
    // plocha sedí → vysoká jistota; nesedí → nižší a varování
    expect(a!.confidence).toBeGreaterThan(b!.confidence);
    expect(r.warnings).toEqual([
      { kind: 'roomArea', number: '2', areaM2: 12.42, tableM2: 13.5 },
      { kind: 'roomMissing', number: '3', name: 'Spíž' },
    ]);
  });

  it('číslo mimo výřez (v tabulce) se za místnost nepočítá; oblast bez čísla je nejistá', () => {
    const r = proposeRooms([...table, tx('1', 100, 200)], walls, opts);
    const unnamed = r.rooms.find((m) => m.number === '')!;
    expect(unnamed).toMatchObject({ name: '', type: 'room', areaTableM2: null });
    expect(unnamed.confidence).toBeLessThan(0.5);
    expect(r.warnings).toContainEqual({ kind: 'roomWithoutNumber', areaM2: 12.42 });
  });

  it('bez tabulky jsou všechny oblasti bez čísla', () => {
    const r = proposeRooms([tx('1', 100, 200)], walls, opts);
    expect(r.rooms).toHaveLength(2);
    expect(r.rooms.every((m) => m.number === '' && m.clearHeightMm === null)).toBe(true);
    // bez tabulky není s čím porovnávat – varování by jen opakovalo seznam místností
    expect(r.warnings).toEqual([]);
  });
});
