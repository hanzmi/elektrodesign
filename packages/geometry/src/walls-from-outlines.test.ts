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

  it('tolerance souososti: úseky lišící se o 1 px rastru (15 mm) se spojí přes mezeru dveří', () => {
    // stěna 0..2000 tloušťky 165 a 2900..5000 tloušťky 180 (rastr 15 mm/px), dveře mezi nimi
    const segs = [
      seg(0, 0, 2000, 0),
      seg(0, 165, 2000, 165),
      seg(2900, -7.5, 5000, -7.5),
      seg(2900, 172.5, 5000, 172.5),
    ];
    expect(wallsFromOutlines(segs, { thicknessesMm: [] }).walls).toHaveLength(2);
    const r = wallsFromOutlines(segs, { thicknessesMm: [], faceToleranceMm: 22.5 });
    expect(r.walls).toHaveLength(1);
    expect(r.gaps.map((g) => [Math.round(g.fromMm), Math.round(g.toMm)])).toEqual([[2000, 2900]]);
  });

  it('okno těsně u T-styku: mezera se zkrátí o pás příčky, nezahodí se', () => {
    // obvodová stěna 300 (y 0..300), okno 1000..2000, příčka 120 (x 2000..2120) hned za oknem
    const segs = [
      seg(0, 0, 1000, 0),
      seg(2000, 0, 5000, 0),
      seg(0, 300, 1000, 300),
      seg(2120, 300, 5000, 300),
      seg(2000, 300, 2000, 3000),
      seg(2120, 300, 2120, 3000),
    ];
    const r = wallsFromOutlines(segs, { thicknessesMm: [120, 300] });
    const host = r.walls.findIndex((w) => w.thicknessMm === 300 && r.nodes[w.start]!.x < 100);
    const g = r.gaps.filter((x) => x.wall === host);
    expect(g.map((x) => [Math.round(x.fromMm), Math.round(x.toMm)])).toEqual([[1000, 2000]]);
  });

  it('strana inkoustu (rastr): mezera mezi dvěma blízkými stěnami není stěna', () => {
    // stěny 100 mm (y 0..100 a 300..400), mezi nimi 200 mm vzduchu
    const faces = (ink: boolean): OutlineSegment[] =>
      (
        [
          [0, 1],
          [100, -1],
          [300, 1],
          [400, -1],
        ] as const
      ).map(([y, side]) => ({ ...seg(0, y, 3000, y), ...(ink ? { ink: side } : {}) }));
    const t = (r: WallsFromOutlines) => r.walls.map((w) => Math.round(w.measuredThicknessMm));
    expect(t(wallsFromOutlines(faces(false), { thicknessesMm: [] }))).toContain(200);
    expect(t(wallsFromOutlines(faces(true), { thicknessesMm: [] }))).toEqual([100, 100]);
  });

  it('T-styk přes dveře (rastr): volný konec příčky do 1,5 m od stěny se protáhne, úsek je mezera', () => {
    // obvodová stěna 300 (y 0..300), příčka 120 (x 2440..2560) začíná až na y 1200: dveře 900
    const segs = [
      seg(0, 0, 5000, 0),
      seg(0, 300, 5000, 300),
      seg(2440, 1200, 2440, 4000),
      seg(2560, 1200, 2560, 4000),
    ];
    // bez volby (PDF) zůstane konec volný jako průchod
    expect(hasNode(wallsFromOutlines(segs, { thicknessesMm: [120, 300] }), 2500, 150)).toBe(false);
    const r = wallsFromOutlines(segs, { thicknessesMm: [120, 300], tJoinGapMm: 1500 });
    expect(hasNode(r, 2500, 150)).toBe(true);
    const part = r.walls.findIndex((w) => w.thicknessMm === 120);
    const g = r.gaps.filter((x) => x.wall === part);
    const p0 = r.nodes[r.walls[part]!.start]!;
    // mezera od líce stěny (y 300) po konec příčky (y 1200), měřeno od počátečního uzlu
    const ys = g.map((x) =>
      [x.fromMm, x.toMm]
        .map((d) => Math.round(p0.y + (p0.y < 1000 ? d : -d)))
        .sort((a, b) => a - b),
    );
    expect(ys).toEqual([[300, 1200]]);
  });

  it('volný konec dál než 1,5 m od stěny zůstane volný', () => {
    const segs = [
      seg(0, 0, 5000, 0),
      seg(0, 300, 5000, 300),
      seg(2440, 2000, 2440, 4000),
      seg(2560, 2000, 2560, 4000),
    ];
    const r = wallsFromOutlines(segs, { thicknessesMm: [120, 300], tJoinGapMm: 1500 });
    expect(hasNode(r, 2500, 150)).toBe(false);
  });

  it('nejbližší líc podle překryvu (rastr): stěna měnící tloušťku dá oba úseky', () => {
    // pravý líc x = 120 celý; levý líc x = 0 v y 0..1000 (120 mm) a x = 45 v y 1000..3000 (75 mm)
    const segs = [seg(120, 0, 120, 3000), seg(0, 0, 0, 1000), seg(45, 1000, 45, 3000)];
    const t = (r: WallsFromOutlines) =>
      r.walls.map((w) => Math.round(w.measuredThicknessMm)).sort();
    expect(t(wallsFromOutlines(segs, { thicknessesMm: [] }))).toEqual([75]);
    expect(t(wallsFromOutlines(segs, { thicknessesMm: [], nearestByOverlap: true }))).toEqual([
      120, 75,
    ]);
  });

  it('mezera přes uzel rozdělení se ořízne na úsek stěny (nepřesáhne jeho konec)', () => {
    // okno 1000..2000 v obvodové stěně; příčka x 1740..1860 začíná až 300 mm pod lícem
    // a T-styk přes otvor ji protáhne do osy → uzel x 1800 leží v mezeře
    const segs = [
      seg(0, 0, 1000, 0),
      seg(2000, 0, 5000, 0),
      seg(0, 300, 1000, 300),
      seg(2000, 300, 5000, 300),
      seg(1740, 600, 1740, 3000),
      seg(1860, 600, 1860, 3000),
    ];
    const r = wallsFromOutlines(segs, { thicknessesMm: [120, 300], tJoinGapMm: 1500 });
    for (const g of r.gaps) {
      const w = r.walls[g.wall]!;
      const len = Math.hypot(
        r.nodes[w.end]!.x - r.nodes[w.start]!.x,
        r.nodes[w.end]!.y - r.nodes[w.start]!.y,
      );
      expect(g.fromMm).toBeGreaterThanOrEqual(0);
      expect(g.toMm).toBeLessThanOrEqual(len + 0.1);
    }
    expect(hasNode(r, 1800, 150)).toBe(true);
  });

  it('stěna končící u rohového bloku s lícem v jedné rovině se s ním spojí (rastr)', () => {
    // chodba 200 (y 0..200) končí u bloku; blok 460: svislá noha x 0..460 a vodorovná
    // stěna y 0..460 doprava; horní líc y = 0 průběžný
    const segs = [
      seg(-3000, 0, 3000, 0),
      seg(-3000, 200, 0, 200),
      seg(0, 200, 0, 3000),
      seg(460, 460, 460, 3000),
      seg(460, 460, 3000, 460),
    ];
    const r = wallsFromOutlines(segs, {
      thicknessesMm: [200, 460],
      faceToleranceMm: 36,
      nearestByOverlap: true,
    });
    // osa chodby (y 100) i svislá noha (x 230) se potkají v jednom uzlu
    expect(hasNode(r, 230, 100)).toBe(true);
    const at = r.nodes.findIndex((n) => Math.abs(n.x - 230) < 1 && Math.abs(n.y - 100) < 1);
    const touching = r.walls.filter((w) => w.start === at || w.end === at);
    expect(touching.map((w) => w.thicknessMm).sort()).toEqual([200, 460]);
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
