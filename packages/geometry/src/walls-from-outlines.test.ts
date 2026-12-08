import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Vec2 } from './vec2';
import {
  wallsFromOutlines,
  type OutlineSegment,
  type WallsFromOutlines,
} from './walls-from-outlines';

const seg = (x1: number, y1: number, x2: number, y2: number): OutlineSegment => ({
  a: { x: x1, y: y1 },
  b: { x: x2, y: y2 },
});

const house = JSON.parse(
  readFileSync(new URL('../../../fixtures/import/house-outline.json', import.meta.url), 'utf8'),
) as {
  segments: [number, number, number, number][];
  expected: {
    walls: number;
    nodes: [number, number][];
    gaps: { fromX: number; toX: number; y: number }[];
  };
};

/** Stěny jako dvojice bodů os (zaokrouhleno), seřazené – pro čitelné porovnání. */
const axes = (r: WallsFromOutlines) =>
  r.walls
    .map((w) => {
      const [p, q] = [r.nodes[w.start]!, r.nodes[w.end]!].sort((m, n) => m.x - n.x || m.y - n.y);
      return `${Math.round(p!.x)},${Math.round(p!.y)} → ${Math.round(q!.x)},${Math.round(q!.y)} / ${w.thicknessMm}`;
    })
    .sort();

const hasNode = (r: WallsFromOutlines, x: number, y: number) =>
  r.nodes.some((n: Vec2) => Math.abs(n.x - x) < 1 && Math.abs(n.y - y) < 1);

const OPTS = { thicknessesMm: [125, 200, 250, 300] };

describe('stěny z obrysů (líce zdiva → osy, tloušťky, uzly)', () => {
  it('dům: obvodové stěny, příčka s T-styky a mezera po dveřích', () => {
    const r = wallsFromOutlines(
      house.segments.map(([a, b, c, d]) => seg(a, b, c, d)),
      OPTS,
    );
    expect(r.walls).toHaveLength(house.expected.walls);
    expect(r.nodes).toHaveLength(house.expected.nodes.length);
    for (const [x, y] of house.expected.nodes) expect(hasNode(r, x, y)).toBe(true);
    expect(axes(r)).toEqual([
      '150,150 → 150,5850 / 300',
      '150,150 → 4000,150 / 300',
      '150,5850 → 4000,5850 / 300',
      '4000,150 → 4000,5850 / 125',
      '4000,150 → 9850,150 / 300',
      '4000,5850 → 9850,5850 / 300',
      '9850,150 → 9850,5850 / 300',
    ]);
    // jediná mezera = dveře; T-styk příčky mezerou není
    expect(r.gaps).toHaveLength(1);
    const g = r.gaps[0]!;
    const w = r.walls[g.wall]!;
    const s = r.nodes[w.start]!;
    const e = r.nodes[w.end]!;
    const dir = Math.sign(e.x - s.x);
    const xs = [s.x + dir * g.fromMm, s.x + dir * g.toMm].sort((m, n) => m - n);
    expect(xs[0]).toBeCloseTo(1500, 0);
    expect(xs[1]).toBeCloseTo(2400, 0);
    expect(s.y).toBeCloseTo(5850, 0);
  });

  it('roh L: obě osy se protáhnou do společného uzlu', () => {
    // stěna 250 podél x (y 0..250) a podél y (x 0..250), vnější líc je delší
    const r = wallsFromOutlines(
      [
        seg(0, 0, 3000, 0),
        seg(3000, 0, 3000, 250),
        seg(3000, 250, 250, 250),
        seg(250, 250, 250, 3000),
        seg(250, 3000, 0, 3000),
        seg(0, 3000, 0, 0),
      ],
      OPTS,
    );
    expect(axes(r)).toEqual(['125,125 → 125,3000 / 250', '125,125 → 3000,125 / 250']);
    expect(r.nodes).toHaveLength(3);
  });

  describe('uzavření rohu (M1c Q4)', () => {
    const corner = JSON.parse(
      readFileSync(new URL('../../../fixtures/import/thick-corner.json', import.meta.url), 'utf8'),
    ) as {
      segments: [number, number, number, number][];
      expected: { axes: string[]; gap: { fromX: number; toX: number; y: number } };
    };

    it('zesílený roh: vnější líce se potkají, osy se protáhnou do rohu a okno u rohu je mezera', () => {
      const r = wallsFromOutlines(
        corner.segments.map(([a, b, c, d]) => seg(a, b, c, d)),
        { thicknessesMm: [440], strictThickness: true },
      );
      expect(axes(r)).toEqual(corner.expected.axes);
      expect(r.nodes).toHaveLength(3);
      expect(r.unclosedCorners).toEqual([]);
      expect(r.gaps).toHaveLength(1);
      const g = r.gaps[0]!;
      const w = r.walls[g.wall]!;
      const s = r.nodes[w.start]!;
      const e = r.nodes[w.end]!;
      const dir = Math.sign(e.x - s.x);
      const xs = [s.x + dir * g.fromMm, s.x + dir * g.toMm].sort((m, n) => m - n);
      expect(xs[0]).toBeCloseTo(corner.expected.gap.fromX, 0);
      expect(xs[1]).toBeCloseTo(corner.expected.gap.toX, 0);
      expect(s.y).toBeCloseTo(corner.expected.gap.y, 0);
    });

    /** Dvě stěny 250 mm, konce kousek před společným rohem (osy se protnou v 2875,125). */
    const shortL = (stop: number) => [
      seg(0, 0, 2875 - stop, 0),
      seg(0, 250, 2875 - stop, 250),
      seg(2750, 125 + stop, 2750, 3000),
      seg(3000, 125 + stop, 3000, 3000),
    ];

    it('konce do 1 000 mm od průsečíku os se spojí do rohu; mezera bez líců není otvor', () => {
      const r = wallsFromOutlines(shortL(800), OPTS);
      expect(axes(r)).toEqual(['0,125 → 2875,125 / 250', '2875,125 → 2875,3000 / 250']);
      expect(r.gaps).toEqual([]);
      expect(r.unclosedCorners).toEqual([]);
    });

    it('dál než 1 000 mm se roh neuzavře, jen se nahlásí ke kontrole', () => {
      const r = wallsFromOutlines(shortL(1500), OPTS);
      expect(axes(r)).toEqual(['0,125 → 1375,125 / 250', '2875,1625 → 2875,3000 / 250']);
      expect(r.unclosedCorners).toEqual([{ x: 2875, y: 125, gapMm: 1500 }]);
    });

    it('T-styk: příčka, jejíž líc pokračuje až ke stěně (zesílený konec), se do stěny protáhne', () => {
      // stěna 250 (y 0..250), příčka 125 (x 1937,5..2062,5) od y 850; konec y 250..850 je
      // zesílený předstěnou do x 2212,5, levý líc příčky vede až ke stěně
      const r = wallsFromOutlines(
        [
          seg(0, 0, 4000, 0),
          seg(0, 250, 4000, 250),
          seg(1937.5, 250, 1937.5, 3000),
          seg(2062.5, 3000, 2062.5, 850),
          seg(2062.5, 850, 2212.5, 850),
          seg(2212.5, 850, 2212.5, 250),
        ],
        { ...OPTS, strictThickness: true },
      );
      expect(axes(r)).toEqual([
        '0,125 → 2000,125 / 250',
        '2000,125 → 2000,3000 / 125',
        '2000,125 → 4000,125 / 250',
      ]);
    });

    it('příčka končící před stěnou bez pokračujícího líce (průchod) se neprotáhne', () => {
      const r = wallsFromOutlines(
        [
          seg(0, 0, 4000, 0),
          seg(0, 250, 4000, 250),
          seg(1937.5, 850, 1937.5, 3000),
          seg(2062.5, 3000, 2062.5, 850),
        ],
        OPTS,
      );
      expect(axes(r)).toEqual(['0,125 → 4000,125 / 250', '2000,850 → 2000,3000 / 125']);
    });

    it('rovnoběžné ani protilehlé volné konce se rohem nespojí', () => {
      // dvě souběžné stěny vedle sebe (konce proti sobě nejsou kolmé)
      const r = wallsFromOutlines(
        [
          seg(0, 0, 2000, 0),
          seg(0, 250, 2000, 250),
          seg(0, 1000, 2000, 1000),
          seg(0, 1250, 2000, 1250),
        ],
        OPTS,
      );
      expect(r.walls).toHaveLength(2);
      expect(r.unclosedCorners).toEqual([]);
    });
  });

  it('tloušťka se přichytí na skladbu profilu; mimo toleranci zůstane změřená', () => {
    const r = wallsFromOutlines([seg(0, 0, 2000, 0), seg(0, 248, 2000, 248)], OPTS);
    expect(r.walls[0]).toMatchObject({ thicknessMm: 250, measuredThicknessMm: 248, snapped: true });
    const r2 = wallsFromOutlines([seg(0, 0, 2000, 0), seg(0, 170, 2000, 170)], OPTS);
    expect(r2.walls[0]).toMatchObject({
      thicknessMm: 170,
      measuredThicknessMm: 170,
      snapped: false,
    });
    expect(r2.walls[0]!.confidence).toBeLessThan(r.walls[0]!.confidence);
  });

  it('přísný režim: stěny jen v tloušťkách profilu, ostatní dvojice (šrafy) se vrátí zvlášť', () => {
    // dvě rovnoběžky 141 mm (šrafa) a stěna 250 mm
    const segs = [
      seg(0, 0, 2000, 0),
      seg(0, 141, 2000, 141),
      seg(0, 1000, 2000, 1000),
      seg(0, 1250, 2000, 1250),
    ];
    const loose = wallsFromOutlines(segs, OPTS);
    expect(loose.walls).toHaveLength(2);
    const strict = wallsFromOutlines(segs, { ...OPTS, strictThickness: true });
    expect(strict.walls).toHaveLength(1);
    expect(strict.walls[0]!.thicknessMm).toBe(250);
    expect(strict.rejected).toEqual([{ thicknessMm: 141, lengthMm: 2000 }]);
    // bez skladeb v profilu není podle čeho třídit: přísný režim nic nevyřadí
    expect(
      wallsFromOutlines(segs, { thicknessesMm: [], strictThickness: true }).walls,
    ).toHaveLength(2);
  });

  it('pilíř mezi dvěma okny nevytvoří kolmou stěnu; okna jsou dvě mezery', () => {
    // stěna 300 podél x, okna x 1000–1600 a 1850–2450 (pilíř 250 mm)
    const r = wallsFromOutlines(
      [
        seg(0, 0, 1000, 0),
        seg(1600, 0, 1850, 0),
        seg(2450, 0, 4000, 0),
        seg(0, 300, 1000, 300),
        seg(1600, 300, 1850, 300),
        seg(2450, 300, 4000, 300),
        seg(1000, 0, 1000, 300),
        seg(1600, 0, 1600, 300),
        seg(1850, 0, 1850, 300),
        seg(2450, 0, 2450, 300),
      ],
      OPTS,
    );
    expect(axes(r)).toEqual(['0,150 → 4000,150 / 300']);
    expect(r.gaps.map((g) => [Math.round(g.fromMm), Math.round(g.toMm)])).toEqual([
      [1000, 1600],
      [1850, 2450],
    ]);
  });

  it('křížení dvou stěn rozdělí obě v průsečíku', () => {
    // dvě příčky 125 se kříží v (2000, 2000); líce přerušené křížením
    const h = 62.5;
    const r = wallsFromOutlines(
      [
        seg(0, 2000 - h, 2000 - h, 2000 - h),
        seg(2000 + h, 2000 - h, 4000, 2000 - h),
        seg(0, 2000 + h, 2000 - h, 2000 + h),
        seg(2000 + h, 2000 + h, 4000, 2000 + h),
        seg(2000 - h, 0, 2000 - h, 2000 - h),
        seg(2000 - h, 2000 + h, 2000 - h, 4000),
        seg(2000 + h, 0, 2000 + h, 2000 - h),
        seg(2000 + h, 2000 + h, 2000 + h, 4000),
      ],
      OPTS,
    );
    expect(r.walls).toHaveLength(4);
    expect(hasNode(r, 2000, 2000)).toBe(true);
    expect(r.gaps).toEqual([]);
  });

  it('rovnoběžky dál než nejtlustší stěna ani krátké překryvy stěnu nedají', () => {
    expect(wallsFromOutlines([seg(0, 0, 2000, 0), seg(0, 900, 2000, 900)], OPTS).walls).toEqual([]);
    expect(wallsFromOutlines([seg(0, 0, 1000, 0), seg(950, 200, 2000, 200)], OPTS).walls).toEqual(
      [],
    );
  });
});
