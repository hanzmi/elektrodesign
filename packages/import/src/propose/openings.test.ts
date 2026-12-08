import { describe, expect, it } from 'vitest';
import type { WallsFromOutlines } from '@ed/geometry';
import { proposeOpenings, type CodeMark, type ArcMm } from './openings';

// stěna 300 mm podél x; mezery: dveře 1000–1900, okno 3000–4200, neoznačená 5000–5600
const walls = (reversed = false): WallsFromOutlines => ({
  nodes: reversed
    ? [
        { x: 6000, y: 0 },
        { x: 0, y: 0 },
      ]
    : [
        { x: 0, y: 0 },
        { x: 6000, y: 0 },
      ],
  walls: [
    {
      start: 0,
      end: 1,
      thicknessMm: 300,
      measuredThicknessMm: 300,
      snapped: true,
      confidence: 0.9,
    },
  ],
  rejected: [],
  unclosedCorners: [],
  gaps: reversed
    ? [
        { wall: 0, fromMm: 4100, toMm: 5000 },
        { wall: 0, fromMm: 1800, toMm: 3000 },
        { wall: 0, fromMm: 400, toMm: 1000 },
      ]
    : [
        { wall: 0, fromMm: 1000, toMm: 1900 },
        { wall: 0, fromMm: 3000, toMm: 4200 },
        { wall: 0, fromMm: 5000, toMm: 5600 },
      ],
});

// oblouk dveří: závěs u x = 1000, křídlo otevřené do +y, zavřené na líci u x = 1900
const doorArc: ArcMm = {
  a: { x: 1000, y: 1050 },
  c1: { x: 1500, y: 1050 },
  c2: { x: 1900, y: 650 },
  b: { x: 1900, y: 150 },
};

const mark = (str: string, x: number, y: number): CodeMark => ({ str, at: { x, y } });
const codes: CodeMark[] = [
  mark('d.02', 1500, 1500),
  mark('o.03', 3400, -1200),
  mark('r.03', 3900, -1200),
  // výpis prvků daleko od půdorysu (výskyt navíc)
  mark('d.02', 90000, 90000),
  mark('o.03', 90000, 91000),
  mark('r.03', 90000, 92000),
];

describe('otvory z mezer, oblouků a kódů', () => {
  it('posuvné dveře do pouzdra: křídlo v ose stěny vybíhá za otvor na straně pouzdra', () => {
    const pocketCodes: CodeMark[] = [mark('d.03', 1500, 1500), mark('d.03', 90000, 90000)];
    // křídlo 2 čáry v ose stěny od 1000 do 2750 (pouzdro směrem ke konci stěny)
    const leaf = [
      { a: { x: 1000, y: -20 }, b: { x: 2750, y: -20 } },
      { a: { x: 1000, y: 20 }, b: { x: 2750, y: 20 } },
      // ostění: krátké čáry kolmo, ty se nepočítají
      { a: { x: 1000, y: -150 }, b: { x: 1000, y: 150 } },
    ];
    const r = proposeOpenings({ walls: walls(), arcs: [], codes: pocketCodes, leafLines: leaf });
    expect(r.openings[0]).toMatchObject({
      kind: 'pocketDoor',
      offsetMm: 1450,
      widthMm: 900,
      code: 'd.03',
      swing: { hinge: 'end', side: 'left' },
    });
    expect(r.warnings.filter((w) => w.kind === 'doorWithoutSwing')).toEqual([]);
    // obrácená stěna: pouzdro ke začátku
    const rev = proposeOpenings({
      walls: walls(true),
      arcs: [],
      codes: pocketCodes,
      leafLines: leaf,
    });
    expect(rev.openings.find((o) => o.code === 'd.03')).toMatchObject({
      kind: 'pocketDoor',
      swing: { hinge: 'start', side: 'left' },
    });
  });

  it('dveře bez oblouku i pouzdra: otevírání se nevymýšlí, jen varování', () => {
    const r = proposeOpenings({
      walls: walls(),
      arcs: [],
      codes: [mark('d.02', 1500, 1500), mark('d.02', 90000, 90000)],
    });
    expect(r.openings[0]).toMatchObject({ kind: 'door', swing: null, code: 'd.02' });
    expect(r.warnings).toContainEqual({
      kind: 'doorWithoutSwing',
      code: 'd.02',
      wall: 0,
      offsetMm: 1450,
    });
  });

  it('šířka a poloha dveří podle křídla (oblouku), ne podle stavebního otvoru', () => {
    // stavební otvor 900 mm (1000–1900), křídlo 800 mm uprostřed: závěs 1050, zavřené u 1850
    const leaf800: ArcMm = {
      a: { x: 1050, y: 950 },
      c1: { x: 1492, y: 950 },
      c2: { x: 1850, y: 592 },
      b: { x: 1850, y: 150 },
    };
    const r = proposeOpenings({ walls: walls(), arcs: [leaf800], codes });
    expect(r.openings[0]).toMatchObject({
      kind: 'door',
      widthMm: 800,
      offsetMm: 1450,
      swing: { hinge: 'start', side: 'right' },
    });
    // křídlo u ostění se závěsem: střed otvoru se posune k závěsu
    const atJamb: ArcMm = {
      a: { x: 1900, y: 950 },
      c1: { x: 1458, y: 950 },
      c2: { x: 1100, y: 592 },
      b: { x: 1100, y: 150 },
    };
    const r2 = proposeOpenings({ walls: walls(), arcs: [atJamb], codes });
    expect(r2.openings[0]).toMatchObject({
      widthMm: 800,
      offsetMm: 1500,
      swing: { hinge: 'end', side: 'right' },
    });
  });

  it('dveře s obloukem, okno s žaluzií a neoznačená mezera', () => {
    const r = proposeOpenings({ walls: walls(), arcs: [doorArc], codes });
    expect(r.openings).toHaveLength(3);
    const [door, window, other] = r.openings;
    expect(door).toMatchObject({
      wall: 0,
      kind: 'door',
      offsetMm: 1450,
      widthMm: 900,
      code: 'd.02',
      blindCode: null,
      swing: { hinge: 'start', side: 'right' },
    });
    expect(window).toMatchObject({
      kind: 'window',
      offsetMm: 3600,
      widthMm: 1200,
      code: 'o.03',
      blindCode: 'r.03',
      swing: null,
    });
    expect(other).toMatchObject({ kind: 'passage', code: null });
    expect(other!.confidence).toBeLessThan(window!.confidence);
    expect(r.warnings).toEqual([{ kind: 'gapWithoutCode', wall: 0, offsetMm: 5300 }]);
  });

  it('stěna v opačném směru: závěs na konci, otevírání vlevo', () => {
    const r = proposeOpenings({ walls: walls(true), arcs: [doorArc], codes });
    const door = r.openings.find((o) => o.code === 'd.02')!;
    expect(door).toMatchObject({ offsetMm: 4550, swing: { hinge: 'end', side: 'left' } });
  });

  it('kontrola počtů: výskyt kódu − 1 (řádek výpisu) = počet otvorů', () => {
    const r = proposeOpenings({
      walls: walls(),
      arcs: [doorArc],
      codes: [...codes, mark('d.02', 70000, 0), mark('v.01', 95000, 0)],
    });
    expect(r.warnings).toContainEqual({ kind: 'codeCount', code: 'd.02', expected: 2, found: 1 });
    // kód jen ve výpisu (výskyt 1) = 0 otvorů, nesoulad není
    expect(r.warnings.some((w) => w.kind === 'codeCount' && w.code === 'v.01')).toBe(false);
  });

  it('dveřní kód bez oblouku = dveře bez směru otevírání a s nižší jistotou', () => {
    const r = proposeOpenings({ walls: walls(), arcs: [], codes });
    const door = r.openings.find((o) => o.code === 'd.02')!;
    expect(door).toMatchObject({ kind: 'door', swing: null });
    expect(door.confidence).toBeLessThan(0.8);
  });

  it('mezera užší než 400 mm není otvor; široký otvor hledá kód dál', () => {
    const w = walls();
    w.gaps = [
      { wall: 0, fromMm: 200, toMm: 500 },
      { wall: 0, fromMm: 600, toMm: 5600 },
    ];
    const r = proposeOpenings({
      walls: w,
      arcs: [],
      codes: [mark('v.01', 3100, 4000), mark('v.01', 90000, 0)],
    });
    expect(r.openings).toHaveLength(1);
    expect(r.openings[0]).toMatchObject({ kind: 'gate', code: 'v.01', widthMm: 5000 });
  });

  it('oblouk bez kódu dá dveře; kód daleko od mezer se nepřiřadí', () => {
    const r = proposeOpenings({
      walls: walls(),
      arcs: [doorArc],
      codes: [mark('o.01', 1450, 9000), mark('o.01', 90000, 0)],
    });
    expect(r.openings[0]).toMatchObject({
      kind: 'door',
      code: null,
      swing: { hinge: 'start', side: 'right' },
    });
    expect(r.openings.every((o) => o.code === null)).toBe(true);
    expect(r.warnings).toContainEqual({ kind: 'codeCount', code: 'o.01', expected: 1, found: 0 });
  });
});
