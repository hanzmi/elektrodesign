import { type Project, History, createProject, emptyPlot, execute } from '@ed/core';
import { expect, it } from 'vitest';
import { georefFrame, georefTiles, selfCrossing, tileZoom } from './georef';
import { moveHouse, removeGeoref, setGeoPlace, setSurveyBoundary } from './georef-commands';
import { geoToSjtsk, gridNorthDeg, sjtskToGeo } from './krovak';
import { areaM2 } from './polygon';
import { parseSurvey, surveyText } from './survey-text';

let n = 0;
const ctx = {
  actor: 'user',
  ids: { next: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` },
};
const empty = () => createProject({ name: 'Test' }, ctx.ids as never);
const run = (p: Project, c: Parameters<typeof execute>[1]) => execute(p, c, ctx as never).state;
// smyšlený obdélník 30 × 20 m
const corners = [
  { y: 743120, x: 1043210 },
  { y: 743090, x: 1043210 },
  { y: 743090, x: 1043230 },
  { y: 743120, x: 1043230 },
];

it('S-JTSK převede stejně jako PROJ (EPSG:5239)', () => {
  for (const [y, x, lon, lat] of [
    [743120.5, 1043210.33, 14.417326548, 50.085325425],
    [598000, 1160000, 16.609095125, 49.201998257],
    [820000, 1060000, 13.390326837, 49.83694229],
    [470000, 1100000, 18.289074948, 49.850013682],
  ] as const) {
    const g = sjtskToGeo({ y, x });
    expect(g.lat).toBeCloseTo(lat, 8);
    expect(g.lon).toBeCloseTo(lon, 8);
    const back = geoToSjtsk(g);
    expect(back.y).toBeCloseTo(y, 3);
    expect(back.x).toBeCloseTo(x, 3);
  }
});

it('sever výkresu míří na pravý sever, ne na sever sítě', () => {
  const geo = { y: 743120, x: 1043210, topAzimuthDeg: 0 };
  expect(Math.abs(gridNorthDeg(geo))).toBeGreaterThan(5);
  const f = georefFrame(geo);
  const [o, up, right] = [
    { x: 0, y: 0 },
    { x: 0, y: -100_000 },
    { x: 100_000, y: 0 },
  ].map(f.toGeo);
  expect(up!.lat).toBeGreaterThan(o!.lat);
  expect(Math.abs(up!.lon - o!.lon)).toBeLessThan(1e-7);
  expect(right!.lon).toBeGreaterThan(o!.lon);
  // horní okraj na východ: nahoru výkresu je východ, vpravo jih
  const e = georefFrame({ ...geo, topAzimuthDeg: 90 });
  expect(e.toGeo({ x: 0, y: -100_000 }).lon).toBeGreaterThan(o!.lon);
  expect(e.toGeo({ x: 100_000, y: 0 }).lat).toBeLessThan(o!.lat);
  const q = f.toLocal(f.toGrid({ x: 1234, y: -5678 }));
  expect(q.x).toBeCloseTo(1234, 4);
  expect(q.y).toBeCloseTo(-5678, 4);
});

it('přečte běžné zápisy souřadnic', () => {
  const want = { y: 743120.5, x: 1043210.33 };
  for (const line of [
    '743120.50 1043210.33',
    '12 743120,50 1043210,33',
    '634-12;743120,50;1043210,33;3',
    '1, 743120.50, 1043210.33',
    '-743120.50,-1043210.33',
    'X=1043210.33 Y=743120.50',
    'Y: 743 120,50 X: 1 043 210,33',
    '101 743 120,50 1 043 210,33',
    '5\t1 043 210,33\t743 120,50',
  ]) {
    const r = parseSurvey(line);
    expect(r, line).toMatchObject({ bad: [], systems: ['sjtsk'] });
    expect(r.points[0]!.y, line).toBeCloseTo(want.y, 3);
    expect(r.points[0]!.x, line).toBeCloseTo(want.x, 3);
  }
  for (const line of [
    '50.085325425, 14.417326548',
    '14,417326548 50,085325425',
    '13 50.085325425 14.417326548',
    '50.085325425N, 14.417326548E',
    `50°5'7.17153"N, 14°25'2.37557"E`,
  ]) {
    const r = parseSurvey(line);
    expect(r, line).toMatchObject({ bad: [], systems: ['wgs'] });
    expect(r.points[0]!.y, line).toBeCloseTo(want.y, 1);
    expect(r.points[0]!.x, line).toBeCloseTo(want.x, 1);
  }
});

it('nesrozumitelné řádky ohlásí a uzavřený obvod zkrátí', () => {
  const text = `bod Y X\n${surveyText([...corners, corners[0]!])}\n\n7 12 34`;
  const r = parseSurvey(text);
  expect(r.points).toEqual(corners);
  expect(r.bad).toEqual([8]);
});

it('pozemek ze souřadnic má správnou výměru a jde vrátit jedním krokem', () => {
  const h = new History(empty());
  h.execute(setSurveyBoundary({ points: corners }), ctx as never);
  const p = h.state;
  expect(areaM2(p.plot!.boundary)).toBeCloseTo(600, 2);
  const f = georefFrame(p.georef!);
  p.plot!.boundary.forEach((q, i) => {
    expect(f.toGrid(q).y).toBeCloseTo(corners[i]!.y, 2);
    expect(f.toGrid(q).x).toBeCloseTo(corners[i]!.x, 2);
  });
  h.undo();
  expect(h.state.georef).toBeUndefined();
  expect(h.state.plot).toBeUndefined();
});

it('odmítne málo bodů, cizí souřadnice a překřížený obvod', () => {
  const bad = (points: typeof corners) => () => run(empty(), setSurveyBoundary({ points }));
  expect(bad(corners.slice(0, 2))).toThrow('tři body');
  expect(bad([...corners.slice(0, 2), { y: 1, x: 2 }])).toThrow('S-JTSK');
  const [a, b, c, d] = corners as [never, never, never, never];
  expect(bad([a, c, b, d])).toThrow('kříží');
  expect(selfCrossing(corners)).toBe(false);
});

it('posun a natočení domu nechá pozemek na svém místě', () => {
  let p = run(empty(), setSurveyBoundary({ points: corners }));
  const tree = { x: 5000, y: 3000 };
  p = {
    ...p,
    plot: {
      ...emptyPlot(),
      ...p.plot,
      points: [{ id: 'a', state: 'existing', ...tree, zMm: -300 }],
    },
  };
  const before = georefFrame(p.georef!);
  const spot = before.toGrid(tree);
  const origin = before.toGrid({ x: 2000, y: -1000 });
  p = run(p, moveHouse({ dxMm: 2000, dyMm: -1000, topAzimuthDeg: 30 }));
  const f = georefFrame(p.georef!);
  p.plot!.boundary.forEach((q, i) => {
    expect(f.toGrid(q).y).toBeCloseTo(corners[i]!.y, 2);
    expect(f.toGrid(q).x).toBeCloseTo(corners[i]!.x, 2);
  });
  const moved = f.toGrid(p.plot!.points[0]!);
  expect(moved.y).toBeCloseTo(spot.y, 2);
  expect(moved.x).toBeCloseTo(spot.x, 2);
  expect(p.plot!.points[0]!.zMm).toBe(-300);
  // dům bez stěn má střed v počátku
  expect(p.georef!.y).toBeCloseTo(origin.y, 6);
  expect(p.georef!.x).toBeCloseTo(origin.x, 6);
  // znovu zadané souřadnice polohu domu nemění
  const again = run(p, setSurveyBoundary({ points: corners }));
  expect(again.georef).toEqual(p.georef);
});

it('místo z karty stavby a zrušení polohy', () => {
  const g = { lat: 50.085, lon: 14.417 };
  const p = run(empty(), setGeoPlace(g));
  const o = georefFrame(p.georef!).toGeo({ x: 0, y: 0 });
  expect(o.lat).toBeCloseTo(g.lat, 7);
  expect(o.lon).toBeCloseTo(g.lon, 7);
  expect(() => run(p, setGeoPlace(g))).toThrow('posuňte');
  expect(run(p, removeGeoref({})).georef).toBeUndefined();
});

it('dlaždice leží na správném místě a pokryjí výřez', () => {
  const geo = { ...geoToSjtsk({ lat: 50.0833, lon: 14.42 }), topAzimuthDeg: 40 };
  const box = [-50_000, 50_000].flatMap((x) => [-50_000, 50_000].map((y) => ({ x, y })));
  expect(tileZoom(50, 0.004, 7, 19)).toBe(19);
  const tiles = georefTiles(geo, box, 16);
  // stejná dlaždice jako v testu web-map
  const t = tiles.find((x) => x.row === 22202 && x.col === 35393)!;
  const [a, b, c, d, e, f] = t.matrix;
  // střed území leží uvnitř té dlaždice
  const det = a * d - b * c;
  const u = (-e * d + f * c) / det;
  const v = (-f * a + e * b) / det;
  for (const k of [u, v]) {
    expect(k).toBeGreaterThan(0);
    expect(k).toBeLessThan(256);
  }
  expect(georefTiles(geo, box, 19, 2)).toEqual([]);
});
