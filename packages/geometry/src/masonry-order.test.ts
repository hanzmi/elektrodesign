import type { Id, Masonry } from '@ed/core';
import { describe, expect, it } from 'vitest';
import { masonryPlan } from './masonry';
import {
  type CutNeed,
  cutEnds,
  masonryAux,
  masonryOrder,
  rowBalance,
  ringBarLength,
  shareCuts,
  steelKgPerM,
} from './masonry-order';

const wallId = 'w' as Id;
const need = (w: number, more: Partial<CutNeed> = {}): CutNeed => ({
  wallId,
  row: 1,
  w,
  from: null,
  end: null,
  ...more,
});
const block: Masonry = {
  name: 'Test 200',
  length: 500,
  height: 250,
  depth: 200,
  bed: 0,
  joint: 0,
  shift: 250,
  minBond: 0,
  left: 0,
  right: 0,
  base: 0,
  top: 0,
  reverse: false,
};

describe('sdílení dořezů', () => {
  it('spojí nejvýš dva díly do jedné tvárnice a počítá prořez', () => {
    expect(shareCuts([need(250), need(250)], 500, {})).toHaveLength(1);
    expect(shareCuts([need(250), need(250)], 500, { kerfMm: 5 })).toHaveLength(2);
    // tři díly po 100 mm by se vešly, prostřední by ale neměl původní čelo
    expect(shareCuts([need(100), need(100), need(100)], 500, {})).toHaveLength(2);
    const all = shareCuts([need(400), need(300), need(190), need(95)], 500, { kerfMm: 5 });
    expect(all).toHaveLength(2);
    expect(all.flatMap((b) => b.pieces)).toHaveLength(4);
    for (const b of all)
      expect(b.pieces.reduce((s, p) => s + p.w, 0) + 5 + b.leftMm).toBeCloseTo(500);
  });

  it('pero a drážka: dva díly se stejnou stranou z jedné tvárnice nejdou', () => {
    const left = [need(200, { end: 'left' }), need(200, { end: 'left' })];
    expect(shareCuts(left, 500, { profiled: true })).toHaveLength(2);
    expect(shareCuts(left, 500, {})).toHaveLength(1);
    const pair = [need(200, { end: 'left' }), need(200, { end: 'right' })];
    expect(shareCuts(pair, 500, { profiled: true })).toHaveLength(1);
  });

  it('děrovaná tvárnice: díly se nesmějí krýt v místě, odkud se řežou', () => {
    expect(shareCuts([need(120, { from: 0 }), need(120, { from: 0 })], 248, {})).toHaveLength(2);
    expect(shareCuts([need(120, { from: 0 }), need(120, { from: 128 })], 248, {})).toHaveLength(1);
  });

  it('pozná stranu, na které řada pokračuje', () => {
    const plan = masonryPlan(1250, 500, [], block);
    const end = cutEnds(plan.pieces, block.joint);
    const cuts = plan.pieces.filter((p) => !p.full);
    expect(cuts.length).toBeGreaterThan(0);
    for (const p of cuts) expect(end(p)).toBe(p.x === 0 ? 'right' : 'left');
  });
});

describe('bilance a objednávka', () => {
  const hole = {
    offsetMm: 1500,
    widthMm: 1000,
    sillMm: 500,
    heightMm: 1000,
    kind: 'window',
    swing: null,
  } as unknown as Parameters<typeof masonryPlan>[2][number];
  const plan = masonryPlan(3100, 2500, [hole], block);

  it('po řadách: zdivo má objem stěny bez otvoru, s odpadem dá celé tvárnice', () => {
    const rows = rowBalance(plan, block);
    const sum = (k: 'full' | 'cuts' | 'netM3' | 'wasteM3') => rows.reduce((s, r) => s + r[k], 0);
    const hollow = plan.holes[0]!;
    expect(sum('netM3')).toBeCloseTo((3.1 * 2.5 - (hollow.w * hollow.h) / 1e6) * 0.2, 6);
    expect(sum('full') + sum('cuts')).toBe(plan.pieces.length);
    expect(sum('netM3') + sum('wasteM3')).toBeCloseTo(plan.pieces.length * 0.5 * 0.25 * 0.2, 6);
    expect(rows).toHaveLength(10);
  });

  it('palety, rezerva a pytle zaokrouhlí nahoru', () => {
    const o = masonryOrder(
      {
        block,
        full: 100,
        cuts: [need(200), need(200)],
        netM3: 2.5,
        aux: [{ item: 'glue', size: null, qty: 51 }],
      },
      { shareCuts: true, reservePct: 5, palletPcs: 48, glueBagKg: 25 },
    );
    expect(o).toMatchObject({ cutBlocks: 1, saved: 1, reserve: 6, total: 107 });
    expect(o.pallets).toEqual({ count: 3, lastPcs: 11 });
    expect(o.packs).toEqual([{ item: 'glue', size: null, qty: 51, packs: 3, kg: null }]);
    expect(o.wasteM3).toBeCloseTo(101 * 0.025 - 2.5);
  });

  it('věnec: beton bez věncovky a izolace, výztuž s přesahem, třmínky, kotvy na tupo', () => {
    const m: Masonry = { ...block, depth: 300, ringRow: 10, rightJoin: 'butt' };
    const p = masonryPlan(7000, 2500, [], m);
    const of = (spec: Parameters<typeof masonryAux>[2]) =>
      Object.fromEntries(masonryAux(p, m, spec).map((a) => [a.item, a.qty]));
    const x = of({
      ringFaces: 1,
      ringBlockMm: 500,
      ringBlockDepthMm: 80,
      ringInsulationMm: 20,
      ringBars: 4,
      ringBarMm: 10,
      barStockM: 6,
      barLapMm: 500,
      stirrupStepMm: 250,
      stirrupMm: 6,
      tieRows: 2,
      tieScrews: 3,
    });
    expect(x['concrete']).toBeCloseTo(7 * 0.25 * 0.2);
    expect(x['ringBlock']).toBe(7);
    expect(x['rebar']).toBe(4 * 7.5);
    expect(x['stirrup']).toBe(29);
    expect(x['tie']).toBe(4);
    expect(x['tieScrew']).toBe(12);
    const u = of({ uProfileMm: 500, uCoreCm2: 300 });
    expect(u['uProfile']).toBe(7);
    expect(u['concrete']).toBeCloseTo(0.21);
    // bez průřezu věncovky beton neodhaduje
    expect(of({ ringFaces: 2, ringBlockMm: 500 })['concrete']).toBeUndefined();
    expect(steelKgPerM(10)).toBeCloseTo(0.617, 3);
  });
});

it('přesahy zkrátí využitelnou délku každé navazující tyče', () => {
  const spec = { ringBars: 4, barStockM: 6, barLapMm: 500 };
  expect(ringBarLength(11500, spec)).toBe(48);
  expect(ringBarLength(12000, spec)).toBe(52);
  expect(ringBarLength(12000, { ...spec, barLapMm: 6000 })).toBeNull();
});
