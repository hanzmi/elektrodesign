import { readFileSync } from 'node:fs';
import { buildingSet, buildingSetDxf } from '../../packages/electrical/src';
import { dxfDrawing, dxfMmPerPt } from '../../packages/import/src';
import { VECTOR_STROKES, loadEdc, writeDxfLayouts } from '../../packages/io/src';
import { expect, test } from 'vitest';

const p = loadEdc(readFileSync('fixtures/twin/house.edc')).project;
const { sheets } = buildingSet(p, (k, v) => [k, ...Object.values(v ?? {})].join(' '), {
  date: '1',
});
const dxf = writeDxfLayouts(buildingSetDxf(sheets, VECTOR_STROKES));
/** Dvojice kód a hodnota. */
const pairs = dxf
  .trimEnd()
  .split('\r\n')
  .reduce<[number, string][]>((out, x, i, all) => {
    if (i % 2 === 0) out.push([Number(x), all[i + 1]!]);
    return out;
  }, []);
const objects = pairs.reduce<[number, string][][]>((out, x) => {
  if (x[0] === 0) out.push([]);
  out.at(-1)!.push(x);
  return out;
}, []);
const of = (type: string) => objects.filter((o) => o[0]![1] === type);
const value = (o: [number, string][], code: number) => o.find((x) => x[0] === code)?.[1];

test('jeden DXF má šest rozvržení s výřezy v měřítku listu', () => {
  expect(of('LAYOUT').map((o) => o.filter((x) => x[0] === 1)[1]![1])).toEqual([
    'Model',
    'A101 drawingSet.sheet.floor 1. NP',
    'A102 drawingSet.sheet.floor 2. NP',
    'A103 drawingSet.sheet.roof',
    'A201 drawingSet.sheet.section A',
    'A301 drawingSet.sheet.facades',
    'A401 drawingSet.sheet.schedule',
  ]);
  // první výřez je samotný list
  const scales = of('VIEWPORT')
    .filter((o) => value(o, 69) !== '1')
    .map((o) => Math.round(Number(value(o, 45)) / Number(value(o, 41))))
    .sort((a, b) => a - b);
  expect(scales).toEqual([50, 50, 50, 50, 100, 100, 100, 100]);
});

test('každý prvek má vlastní handle a jeho vlastník existuje', () => {
  const handles = objects.flatMap((o) => value(o, o[0]![1] === 'DIMSTYLE' ? 105 : 5) ?? []);
  expect(new Set(handles).size).toBe(handles.length);
  const known = new Set(['0', ...handles]);
  const owners = objects.flatMap((o) => value(o, 330) ?? []);
  expect(owners.filter((x) => !known.has(x))).toEqual([]);
  const seed = pairs[pairs.findIndex((x) => x[1] === '$HANDSEED') + 1]![1];
  expect(Math.max(...handles.map((h) => parseInt(h, 16)))).toBeLessThanOrEqual(parseInt(seed, 16));
});

test('zpětné čtení vlastním importem: 10 m je 10 000 mm a značky jsou bloky', () => {
  const d = dxfDrawing(new TextEncoder().encode(dxf));
  expect([d.unit, d.unitGuessed, d.unread]).toEqual(['mm', false, []]);
  const k = dxfMmPerPt(d, 'mm');
  const lengths = d.page.paths.flatMap((x) =>
    x.segments.flatMap((s) =>
      s.kind === 'line' ? [Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) * k] : [],
    ),
  );
  expect(lengths.some((x) => Math.abs(x - 10_000) < 0.5)).toBe(true);
  expect(d.inserts.every((x) => x.block === 'ZNACKA_OTVORU')).toBe(true);
  expect(d.inserts.length).toBeGreaterThanOrEqual(4);
});

test('pohledy se v modelu nepřekrývají a nic z listu nechybí', () => {
  const set = buildingSetDxf(sheets, VECTOR_STROKES);
  const boxes = set.layouts.flatMap((l) =>
    l.viewports.map((v) => ({ x: v.cx, y: v.cy, w: v.w * v.scale, h: v.h * v.scale })),
  );
  boxes.forEach((a, i) =>
    boxes.slice(i + 1).forEach((b) => {
      const apart =
        Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2;
      expect(apart).toBe(true);
    }),
  );
  for (const s of sheets)
    for (const v of s.views)
      for (const i of v.items)
        if (i.kind === 'line')
          for (const [x, y] of i.pts) {
            expect(x).toBeGreaterThanOrEqual(v.box.x - 1);
            expect(x).toBeLessThanOrEqual(v.box.x + v.box.w + 1);
            expect(y).toBeGreaterThanOrEqual(v.box.y - 1);
            expect(y).toBeLessThanOrEqual(v.box.y + v.box.h + 1);
          }
});
