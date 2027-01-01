import {
  type Id,
  saveFoundationStrip,
  savePipeProfile,
  savePipeRules,
  setFoundation,
} from '@ed/core';
import { describe, expect, it } from 'vitest';
import { pipeBill, pipeStockBalance } from './pipe-bill';
import { pipeClashes } from './pipe-clash';
import { addPipeParts, savePipeRun, setPipePart } from './pipe-commands';
import { freePipeRests, proposePipeFill, splitPipeRoute } from './pipe-fill';
import { pipeKit as kit } from './pipe-kit';
import { addRoutePath } from './route-commands';

type Kit = ReturnType<typeof kit>;
const to = (k: Kit, x: number, y = 0, zMm = -1000) => ({
  ...{ kind: 'place' as const, floorId: k.floorId, x, y, zMm },
});
const fill = (k: Kit, runId: Id, target: ReturnType<typeof to>, price?: (n: string) => number) =>
  proposePipeFill(k.p, { runId, on: null, target }, price && ((x) => price(x.name)));
const lay = (k: Kit, runId: Id, x: ReturnType<typeof fill>, i = 0) =>
  k.run(addPipeParts({ runId, on: null, parts: x.plans[i]!.parts }));
const coupling = (k: Kit) =>
  k.product({
    name: 'Spojka',
    family: 'coupling',
    dims: { lengthMm: 125 },
    ends: [k.socket(k.a), k.socket(k.a)],
  });

describe('doplnění mezi dvěma body', () => {
  it('dvě trubky s přírůstkem 940 vyplní 1 880, u 1 800 se ubere 80 a kupují se pořád dvě', () => {
    const k = kit();
    k.pipe(1000);
    const runId = k.begin();
    const whole = fill(k, runId, to(k, 1880));
    expect(whole.plans).toHaveLength(1);
    expect(whole.plans[0]).toMatchObject({ joints: 2, cuts: 0, boughtMm: 2000, restMm: 0 });
    k.run(savePipeRules({ kerfMm: 3 }));
    const cut = fill(k, runId, to(k, 1800));
    expect(cut.plans[0]).toMatchObject({ joints: 2, cuts: 1, boughtMm: 2000 });
    expect(cut.plans[0]!.parts.map((x) => x.trimMm ?? 0)).toEqual([0, 80]);
    expect(cut.plans[0]!.restMm).toBe(77);
    lay(k, runId, cut);
    expect(k.list[0]!.parts.at(-1)!.ends[1]!.at[0]).toBeCloseTo(1800);
    const bill = pipeBill(k.p);
    expect(bill.rows.map((r) => [r.product.name, r.count])).toEqual([['Trubka 1000', 2]]);
    expect(bill.cuts).toHaveLength(1);
    expect(bill.cuts[0]).toMatchObject({ cuts: 1, leftMm: 77 });
    expect(bill.lengths).toEqual({ axisMm: 1800, fittedMm: 1920, boughtMm: 2000 });
  });

  it('respektuje povolené výrobky i prázdný výběr', () => {
    const k = kit();
    const short = k.pipe(1000);
    k.pipe(2000);
    const runId = k.begin();
    const plans = (productIds: Id[]) =>
      proposePipeFill(k.p, { runId, on: null, target: to(k, 1800), productIds }).plans;
    expect(plans([])).toEqual([]);
    expect(plans([short])[0]?.parts.map((p) => p.productId)).toEqual([short, short]);
  });

  it('nejdřív málo spojů, potom méně řezů; levnější varianta jen s úplnými cenami', () => {
    const k = kit();
    k.pipe(1000);
    k.pipe(2000);
    k.pipe(3000);
    const runId = k.begin();
    // 940 + 2 940 = 3 880 bez řezu, dvakrát 2 000 má řez žádný a stejně spojů
    expect(fill(k, runId, to(k, 3880)).plans[0]).toMatchObject({ joints: 2, cuts: 0 });
    const list: Record<string, number> = {
      'Trubka 1000': 10,
      'Trubka 2000': 50,
      'Trubka 3000': 90,
    };
    const priced = fill(k, runId, to(k, 2820), (n) => list[n]!);
    expect(priced.plans[1]?.delta).toEqual({ joints: 2, cuts: -1, boughtMm: 0, priceCzk: -60 });
    expect(priced.plans.map((x) => [x.goal, x.joints, x.priceCzk])).toEqual([
      ['joints', 1, 90],
      ['price', 3, 30],
    ]);
    expect(fill(k, runId, to(k, 2820)).plans.map((x) => x.goal)).toEqual(['joints']);
  });

  it('když řešení není, uvede důvod a nejbližší rozdíl', () => {
    const k = kit();
    const pipe = k.pipe(1000);
    const runId = k.begin();
    expect(fill(k, runId, to(k, 1800, 0, -960))).toEqual({
      ...{ plans: [], reason: 'offset', gap: { alongMm: 1800, sideMm: 0, upMm: 40 } },
    });
    k.run(savePipeRules({ minPieceMm: 500 }));
    expect(fill(k, runId, to(k, 200))).toMatchObject({
      reason: 'short',
      nearest: { shortByMm: null, overByMm: 240 },
    });
    expect(fill(k, runId, to(k, 1200))).toMatchObject({
      plans: [],
      reason: 'cut',
      nearest: { shortByMm: 260, overByMm: 180 },
    });
    expect(fill(k, runId, to(k, 1380)).nearest).toBeUndefined();
    k.run(savePipeProfile({ id: k.a, depthMm: null }));
    expect(fill(k, runId, to(k, 1880)).reason).toBe('noPipe');
    expect(k.p.pipework!.runs[0]!.parts).toEqual([]);
    expect(pipe).toBeTruthy();
  });

  it('stranou ležící cíl spojí dvěma koleny přesně, bez vychýlení hrdla', () => {
    const k = kit();
    k.pipe(1000);
    k.pipe(2000);
    k.elbow(45);
    const runId = k.begin({ start: { ...k.start, risePct: 2 } });
    const target = to(k, 4000, 900, -920 + 0);
    const x = fill(k, runId, target);
    lay(k, runId, x);
    const end = k.list[0]!.parts.at(-1)!.ends[1]!;
    expect(end.at[0]).toBeCloseTo(4000, 3);
    expect(end.at[1]).toBeCloseTo(900, 3);
    expect(end.at[2]).toBeCloseTo(-920, 3);
    expect(k.list[0]!.parts.filter((v) => v.product.family === 'elbow')).toHaveLength(2);
  });

  it.each([1, 2])('odskočení dvěma koleny nepřekročí sklad (%i ks)', (count) => {
    const k = kit();
    const pipe = k.pipe(1000);
    coupling(k);
    k.elbow(45);
    k.run(savePipeRules({ kerfMm: 3, stock: [{ productId: pipe, lengthMm: 900, count }] }));
    const runId = k.begin();
    const result = fill(k, runId, to(k, 1200, 450));
    const index = result.plans.findIndex((x) => x.goal === 'rests');
    expect(index).toBeGreaterThan(0);
    const plan = result.plans[index]!;
    expect(plan.parts.filter((x) => x.from?.kind === 'stock')).toHaveLength(count);
    expect(plan.delta).toMatchObject({ boughtMm: -count * 1000, priceCzk: null });
    expect(plan.boughtMm).toBe((2 - count) * 1000);
    lay(k, runId, result, index);
    expect(pipeBill(k.p).issues.map((x) => x.code)).not.toContain('stockCount');
    const end = k.list[0]!.parts.at(-1)!.ends[1]!;
    expect(end.at[0]).toBeCloseTo(1200);
    expect(end.at[1]).toBeCloseTo(450);
  });

  it('zbytek bez hrdla použije se spojkou a dvě větve ho nedostanou obě', () => {
    const k = kit();
    const pipe = k.pipe(1000);
    const sleeve = coupling(k);
    k.run(savePipeRules({ kerfMm: 3, stock: [{ productId: pipe, lengthMm: 700, count: 1 }] }));
    const runId = k.begin();
    const target = to(k, 640);
    const plans = fill(k, runId, target).plans;
    expect(plans.map((x) => [x.goal, x.joints, x.boughtMm])).toEqual([
      ['joints', 1, 1000],
      ['rests', 2, 0],
    ]);
    lay(k, runId, { plans, reason: null, gap: null }, 1);
    expect(k.list[0]!.parts.at(-1)!.ends[1]!.at[0]).toBeCloseTo(640);
    expect(k.list[0]!.parts.map((x) => x.product.family)).toEqual(['pipe', 'coupling']);
    expect(freePipeRests(k.p)).toEqual([]);
    // druhá větev už zbytek nenajde
    const second = k.begin({ start: { ...k.start, y: 3000 } });
    expect(fill(k, second, to(k, 640, 3000)).plans.map((x) => x.goal)).toEqual(['joints']);
    const bill = pipeBill(k.p);
    expect(bill.rows.map((r) => [r.product.id, r.count])).toEqual([[sleeve, 1]]);
    expect(bill.cuts[0]).toMatchObject({ source: 'stock', cuts: 1 });
    // ručně přidělený podruhé se ohlásí
    const { from } = k.p.pipework!.runs[0]!.parts[0]!;
    k.add(second, null, { productId: pipe, plainMm: 700, from });
    expect(pipeBill(k.p).issues.map((x) => x.code)).toContain('stockCount');
  });

  it('minimum se vyhodnotí po prořezu a platí i pro sklad, přesná mez projde', () => {
    const k = kit();
    const pipe = k.pipe(1000);
    coupling(k);
    k.run(
      savePipeRules({
        minRestMm: 400,
        kerfMm: 5,
        stock: [{ productId: pipe, lengthMm: 395, count: 2 }],
      }),
    );
    const run = k.begin();
    const proposal = fill(k, run, to(k, 540));
    expect(proposal.plans[0]).toMatchObject({ restMm: 395, wasteMm: 395 });
    lay(k, run, proposal);
    expect(pipeBill(k.p).cuts[0]).toMatchObject({ leftMm: 395, waste: true });
    const second = k.begin({ start: { ...k.start, y: 1000 } });
    expect(freePipeRests(k.p)).toEqual([]);
    expect(fill(k, second, to(k, 330, 1000)).plans.map((x) => x.goal)).toEqual(['joints']);
    k.run(savePipeRules({ minRestMm: 395 }));
    expect(freePipeRests(k.p).map((x) => x.count)).toEqual([2, 1]);
    expect(pipeBill(k.p).cuts[0]?.waste).toBe(false);
    const result = fill(k, second, to(k, 330, 1000));
    lay(k, second, result, 1);
    expect(pipeStockBalance(k.p)[0]).toMatchObject({
      available: 1,
      assigned: 1,
      belowMinimum: false,
    });
  });

  it('balení objedná až po sečtení sestav a do nákupu zahrne i celé kusy navíc', () => {
    const k = kit();
    const pipe = k.pipe(1000);
    k.product({ id: pipe, packSize: 4, code: 'KG-1000' });
    const first = k.begin();
    k.add(first, null, { productId: pipe });
    const second = k.begin({ start: { ...k.start, y: 1000 } });
    k.add(second, null, { productId: pipe });
    expect(pipeBill(k.p, first).rows[0]).toMatchObject({
      count: 1,
      orderedCount: 4,
      surplusCount: 3,
    });
    expect(pipeBill(k.p)).toMatchObject({
      rows: [{ count: 2, orderedCount: 4, surplusCount: 2, packs: { count: 1, size: 4 } }],
      lengths: { boughtMm: 4000, fittedMm: 2000 },
    });
  });

  it('kus z vlastního řezu se znovu nekupuje a přečerpaná trubka je nález', () => {
    const k = kit();
    const pipe = k.pipe(1000);
    const sleeve = coupling(k);
    k.run(savePipeRules({ kerfMm: 5 }));
    const runId = k.begin();
    const first = k.add(runId, null, { productId: pipe, trimMm: 400 });
    expect(freePipeRests(k.p)[0]!.lengthMm).toBe(395);
    const from = { kind: 'part' as const, id: first };
    const on = { partId: first, end: 1 };
    const last = k.add(runId, on, { productId: pipe, plainMm: 395, from }, { productId: sleeve });
    expect(pipeBill(k.p).rows.map((r) => r.count)).toEqual([1, 1]);
    expect(pipeBill(k.p).cuts[0]).toMatchObject({ cuts: 1, leftMm: 0 });
    k.add(runId, { partId: last, end: 1 }, { productId: pipe, plainMm: 100, from });
    expect(pipeBill(k.p).issues.map((x) => x.code)).toContain('over');
  });

  it('těsnění dodané s výrobkem se nekupuje, zvlášť jen u hrdel', () => {
    const k = kit();
    const pipe = k.pipe(1000);
    const runId = k.begin();
    k.add(runId, null, { productId: pipe }, { productId: pipe });
    expect(pipeBill(k.p).issues.map((x) => x.code)).toEqual(['seal', 'seal']);
    k.product({ id: pipe, seal: 'included' });
    expect(pipeBill(k.p)).toMatchObject({ seals: [], issues: [] });
    k.product({ id: pipe, seal: 'separate' });
    expect(pipeBill(k.p).seals).toMatchObject([{ name: 'A 110', count: 2 }]);
  });
});

describe('rozložení nakreslené trasy', () => {
  const route = (k: Kit, points: { x: number; y: number; zMm: number }[]) => {
    k.run(
      addRoutePath({
        ...{ floorId: k.floorId, points, laying: 'floorConduit', zMm: -1000 },
        pipe: { discipline: 'waste', diameterMm: 110 },
      }),
    );
    return Object.values(k.p.routes)[0]!.id;
  };
  it('složí trubky a koleno a skončí v cíli, trasa zůstane', () => {
    const k = kit();
    k.pipe(1000);
    k.pipe(2000);
    k.elbow(45);
    const c = Math.SQRT1_2 * 2000;
    const routeId = route(k, [
      { x: 0, y: 0, zMm: -1000 },
      { x: 3000, y: 0, zMm: -940 },
      { x: 3000 + c, y: c, zMm: -900 },
    ]);
    const fromNodeId = Object.values(k.p.routeNodes).find((n) => n.x === 0)!.id;
    const x = splitPipeRoute(k.p, { routeId, fromNodeId, profileId: k.a, joint: 'socket' })!;
    expect(x.stop).toBeNull();
    expect(Math.abs(x.gap!.sideMm)).toBeLessThan(3);
    expect(Math.abs(x.gap!.upMm)).toBeLessThan(1);
    expect(x.run.replaces).toHaveLength(2);
    k.run(savePipeRun(x.run));
    k.run(addPipeParts({ runId: k.p.pipework!.runs[0]!.id, on: null, parts: x.parts }));
    const slopes = k.list[0]!.parts.map((v) => v.slopePct!);
    expect(Math.min(...slopes)).toBeGreaterThan(1.9);
    expect(Object.keys(k.p.routeEdges)).toHaveLength(2);
  });
  it('při chybějícím druhém kolenu zachová odhad a dovolí dopracovat zbytek', () => {
    const k = kit();
    k.pipe(1000);
    k.elbow(45);
    const routeId = route(k, [
      { x: 0, y: 0, zMm: -1000 },
      { x: 2000, y: 0, zMm: -1000 },
      { x: 4000, y: 2000, zMm: -1000 },
      { x: 2000, y: 4000, zMm: -1000 },
    ]);
    const start = Object.values(k.p.routeNodes).find((n) => n.x === 0)!.id;
    const corner = Object.values(k.p.routeNodes).find((n) => n.x === 2000 && n.y === 0)!.id;
    const args = { routeId, profileId: k.a, joint: 'socket' as const };
    const first = splitPipeRoute(k.p, { ...args, fromNodeId: start })!;
    expect(first.stop?.reason).toBe('angle');
    expect(first.run.replaces).toHaveLength(1);
    expect(first.estimatedEdgeIds).toHaveLength(2);
    expect(first.boughtMm).toBeGreaterThan(0);
    k.run(savePipeRun(first.run));
    k.run(addPipeParts({ runId: k.p.pipework!.runs[0]!.id, on: null, parts: first.parts }));
    expect(splitPipeRoute(k.p, { ...args, fromNodeId: start })).toBeNull();
    k.elbow(90);
    const next = splitPipeRoute(k.p, { ...args, fromNodeId: corner })!;
    expect(next.run.replaces).toEqual(first.estimatedEdgeIds);
    expect(next.estimatedEdgeIds).toEqual([]);
    const run = k.p.pipework!.runs[0]!;
    expect(next.extension?.runId).toBe(run.id);
    const last = run.parts.at(-1)!;
    expect(next.extension?.on.partId).toBe(last.id);
    const append = addPipeParts({ ...next.extension!, parts: next.parts });
    k.run(setPipePart({ id: last.id, locked: true }));
    expect(splitPipeRoute(k.p, { ...args, fromNodeId: corner })?.extension).toBeNull();
    expect(() => k.run(append)).toThrow('zamčený');
    expect(k.list[0]!.run.replaces).toHaveLength(1);
    k.run(setPipePart({ id: last.id, locked: false }));
    k.run(append);
    expect(k.list).toHaveLength(1);
    expect(k.list[0]!.run.replaces).toHaveLength(3);
    const end = k.list[0]!.parts.at(-1)!.ends[1]!;
    expect(end.at[0]).toBeCloseTo(2000, 2);
    expect(end.at[1]).toBeCloseTo(4000, 2);
    expect(k.list[0]!.parts[run.parts.length]!.ends[0]!.insertMm).toBe(60);
  });
  it('bez vhodného kolena se zastaví a řekne kde', () => {
    const k = kit();
    k.pipe(1000);
    k.elbow(45);
    const routeId = route(k, [
      { x: 0, y: 0, zMm: -1000 },
      { x: 3000, y: 0, zMm: -1000 },
      { x: 3000, y: 2000, zMm: -1000 },
    ]);
    const fromNodeId = Object.values(k.p.routeNodes).find((n) => n.x === 0)!.id;
    const x = splitPipeRoute(k.p, { routeId, fromNodeId, profileId: k.a, joint: 'socket' })!;
    expect(x.stop).toMatchObject({ reason: 'angle' });
    expect(x.stop!.angleDeg).toBeCloseTo(90);
    expect(x.run.replaces).toEqual([]);
    expect(x.estimatedEdgeIds).toHaveLength(2);
  });
});

describe('střety v prostoru', () => {
  const crossing = (zMm: number) => {
    const k = kit();
    const pipe = k.pipe(1000);
    const runId = k.begin();
    k.add(runId, null, { productId: pipe });
    const other = k.begin({ start: { ...k.start, x: 500, y: -500, zMm, azimuthDeg: 90 } });
    k.add(other, null, { productId: pipe });
    return k;
  };
  it('stejná výška je střet, jiná výška není', () => {
    expect(pipeClashes(crossing(-1000).p)).toMatchObject([
      { kind: 'pipe', mark: 'K1.1', other: 'K2.1', overlapMm: 110 },
    ]);
    expect(pipeClashes(crossing(-1100).p)).toMatchObject([{ overlapMm: 10 }]);
    expect(pipeClashes(crossing(-1111).p)).toEqual([]);
  });
  it('navazující díly spolu nekolidují a průchod pasem chce potvrdit prostup', () => {
    const k = kit();
    const pipe = k.pipe(1000);
    k.run(setFoundation({}));
    k.run(
      saveFoundationStrip({
        ...{ name: 'Pas', widthMm: 500, heightMm: 600, topMm: -700 },
        axes: [{ floorId: k.floorId, a: { x: 1200, y: -2000 }, b: { x: 1200, y: 2000 } }],
      }),
    );
    const runId = k.begin();
    const id = k.add(runId, null, { productId: pipe }, { productId: pipe }, { productId: pipe });
    const hits = pipeClashes(k.p);
    expect(hits.map((x) => [x.kind, x.mark, x.passage])).toEqual([['strip', 'K1.2', null]]);
    // potrubí pod pasem se ho nedotkne
    k.run(savePipeRun({ id: runId, start: { ...k.start, zMm: -1400 } }));
    expect(pipeClashes(k.p)).toEqual([]);
    k.run(setPipePart({ id, locked: true }));
  });
});
