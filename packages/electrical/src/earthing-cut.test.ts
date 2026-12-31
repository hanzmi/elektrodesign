import {
  type Command,
  type EarthStock,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveEarthDetail,
  saveEarthStock,
  setEarthJoint,
  setEarthNoJoint,
  setMaterialPrice,
} from '@ed/core';
import {
  type RoutePoint,
  addRoutePath,
  applyEarthCut,
  joinRouteCrossing,
  moveEarthJoint,
} from '@ed/geometry';
import { earthingNetwork, earthingQuantities } from '@ed/services';
import { beforeEach, describe, expect, it } from 'vitest';
import { type EarthCut, earthingCut, proposeEarthCut } from './earthing-cut';
import { earthJointKey } from './earthing-purchase';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
let floorId: Id;
const FEZN = 'FeZn 30 × 4';
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const at = (x: number, y: number) => ({ x: x * 1000, y: y * 1000 });
const wire = (points: RoutePoint[], closed = false) =>
  run(
    addRoutePath({
      floorId,
      points,
      laying: 'floorConduit',
      zMm: -600,
      closed,
      pipe: { discipline: 'earthing', medium: 'electrode', material: FEZN },
    }),
  );
type Item = Partial<EarthStock['items'][number]> & { mm: number };
const item = (x: Item) => ({
  name: '',
  kind: 'pack' as const,
  count: null,
  priceCzk: null,
  on: true,
  ...x,
});
const stock = (items: Item[], c: Partial<EarthStock> = {}) =>
  run(saveEarthStock({ material: FEZN, ...c, items: items.map(item) }));
const splice = (lapMm: number | null = 200) =>
  run(
    saveEarthDetail({
      name: 'Podélný',
      kinds: ['splice'],
      lapMm,
      clamp: { name: 'SR 02', code: '', count: 2, packSize: null },
      protection: { kind: 'none' },
      materials: [FEZN],
      environments: ['soil', 'concrete', 'air'],
      asDefault: true,
    }),
  );
const propose = () => proposeEarthCut(p, 'fezn 30x4');
const use = (i = 0) => {
  const v = propose().variants[i]!;
  run(applyEarthCut({ material: FEZN, joints: v.joints, goal: v.goals[0] }));
  return v;
};
const lengths = (c: EarthCut) => c.pieces.map((x) => Math.round(x.mm)).sort((a, b) => b - a);
/** Zásoby a nákup = díly s přesahy + řezy + zbytky + odpad. */
const balanced = (c: EarthCut) => {
  const t = c.totals;
  expect(t.boughtMm + t.stockMm).toBeCloseTo(t.usedMm + t.kerfMm + t.restMm + t.wasteMm, 3);
  expect(t.usedMm).toBeCloseTo(
    c.pieces.reduce((s, x) => s + x.mm, 0),
    3,
  );
};

beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  floorId = p.floorOrder[0]!;
  splice();
});

describe('dělení pásoviny', () => {
  it('27 m z rolí 10 a 15 m: 15 + 12,2 m, jeden spoj, dvě role a 2,8 m zbytku', () => {
    wire([at(0, 0), at(27, 0)]);
    stock([{ mm: 10_000 }, { mm: 15_000 }]);
    const [v] = propose().variants;
    expect(v).toMatchObject({ proven: 'all', goals: expect.arrayContaining(['parts']) });
    expect(lengths(v!.cut)).toEqual([15_000, 12_200]);
    expect(v!.cut.totals).toMatchObject({ pieces: 2, joints: 1, bought: 2, boughtMm: 30_000 });
    expect(v!.cut.totals.restMm).toBeCloseTo(2800, 6);
    balanced(v!.cut);
    // jen desetimetrové
    stock([{ mm: 10_000 }, { mm: 15_000, on: false }]);
    const [w] = propose().variants;
    expect(w!.cut.totals).toMatchObject({ pieces: 3, joints: 2, bought: 3 });
    expect(w!.cut.totals.usedMm).toBeCloseTo(27_400, 6);
    balanced(w!.cut);
  });
  it('použití uloží spoje jedním krokem, výkaz počítá přesahy a další návrh je nahradí', () => {
    wire([at(0, 0), at(27, 0)]);
    stock([{ mm: 10_000 }]);
    const before = p;
    const first = use();
    // úseky v ukázce mají jiná ID, čísla, místa i přiřazení dílů musí sedět
    const shape = (c: EarthCut) => c.pieces.map(({ edgeIds: _edgeIds, ...x }) => x);
    expect(shape(earthingCut(p, FEZN))).toEqual(shape(first.cut));
    expect(earthingNetwork(p).joints).toHaveLength(2);
    expect(earthingQuantities(p)[0]!.qty).toBeCloseTo(27.4, 9);
    // opakování dá stejná místa i přiřazení
    expect(proposeEarthCut(p, FEZN)).toEqual(proposeEarthCut(before, FEZN));
    expect(Object.keys(p.routeEdges)).toHaveLength(3);
    stock([{ mm: 15_000 }]);
    use();
    expect(Object.keys(p.routeEdges)).toHaveLength(2);
    run(applyEarthCut({ material: FEZN, joints: [] }));
    expect(p.routeEdges).toEqual(before.routeEdges);
    expect(earthingNetwork(p).joints).toEqual([]);
  });
  it('smyčka 29,8 m se dvěma přesahy se do dvou rolí po 15 m nevejde', () => {
    wire([at(0, 0), at(8, 0), at(8, 6.9), at(0, 6.9)], true);
    stock([{ mm: 15_000 }]);
    const [v] = propose().variants;
    expect(v!.cut.totals).toMatchObject({ pieces: 3, joints: 3, bought: 3 });
    expect(v!.cut.totals.usedMm).toBeCloseTo(30_400, 6);
    balanced(v!.cut);
    // s kratší smyčkou dva díly stačí a uzavírací spoj se počítá
    stock([{ mm: 15_100 }]);
    expect(propose().variants[0]!.cut.totals).toMatchObject({ pieces: 2, joints: 2 });
    stock([{ mm: 50_000 }]);
    expect(propose().variants[0]!.cut.totals).toMatchObject({ pieces: 1, joints: 1 });
    use();
    expect(earthingNetwork(p).closed).toBe(true);
    expect(earthingCut(p, FEZN).pieces[0]).toMatchObject({ closed: false, lapMm: 200 });
  });
  it('zákaz spojů na dlouhém běhu uvede chybějící délku a nic nevloží', () => {
    wire([at(0, 0), at(27, 0)]);
    stock([{ mm: 15_000 }]);
    run(setEarthNoJoint({ edgeId: Object.keys(p.routeEdges)[0] as Id, on: true }));
    expect(propose()).toMatchObject({
      variants: [],
      blocked: { code: 'reach', missingMm: 12_000, at: { x: 0 } },
    });
    expect(earthingCut(p, FEZN).issues).toEqual([{ code: 'tooLong', piece: 1, missingMm: 12_000 }]);
  });
  it('chybějící délky a přesah se ohlásí', () => {
    wire([at(0, 0), at(27, 0)]);
    expect(propose().blocked).toEqual({ code: 'stock' });
    stock([{ mm: 15_000 }]);
    run(saveEarthDetail({ id: p.earthwork!.details[0]!.id, lapMm: null }));
    expect(propose().blocked).toEqual({ code: 'lap' });
    stock([{ mm: 30_000 }]);
    expect(propose().variants[0]!.cut.totals).toMatchObject({ pieces: 1, joints: 0 });
  });
  it('jeden zbytek nespotřebují dvě větve a řez i krátký zbytek je v bilanci', () => {
    wire([at(0, 0), at(4, 0)]);
    wire([at(0, 5), at(4, 5)]);
    stock([{ mm: 4500, kind: 'rest', count: 1, name: 'Z1' }, { mm: 7000 }], {
      kerfMm: 5,
      minRestMm: 1000,
    });
    const [v] = propose().variants;
    expect(v!.cut.bins.map((b) => [b.item.kind, b.pieces.length])).toEqual(
      expect.arrayContaining([
        ['rest', 1],
        ['pack', 1],
      ]),
    );
    expect(v!.cut.totals).toMatchObject({ bought: 1, kerfMm: 10 });
    expect(v!.cut.totals.wasteMm).toBeCloseTo(495, 6);
    expect(v!.cut.totals.restMm).toBeCloseTo(2995, 6);
    balanced(v!.cut);
    // samotné zbytky nestačí
    stock([{ mm: 4500, kind: 'rest', count: 1 }]);
    expect(propose().blocked).toEqual({ code: 'rests' });
    expect(earthingCut(p, FEZN).issues).toHaveLength(1);
  });
  it('hlavní vodič prochází odbočkou vcelku a ohyb přes mez je spoj', () => {
    wire([at(0, 0), at(8, 0), at(8, 4)]);
    wire([at(3, 0), at(3, 2)]);
    run(joinRouteCrossing({ edgeIds: earthingNetwork(p).crossings[0]!.edgeIds }));
    stock([{ mm: 20_000 }]);
    expect(lengths(propose().variants[0]!.cut)).toEqual([12_000, 2000]);
    stock([{ mm: 20_000 }], { maxBendDeg: 45 });
    expect(earthingCut(p, FEZN).issues).toEqual([{ code: 'bend', piece: 1 }]);
    const [v] = propose().variants;
    expect(lengths(v!.cut)).toEqual([8200, 4000, 2000]);
    expect(v!.joints).toHaveLength(1);
  });
  it('spoj drží odstup od odbočky a ohybu', () => {
    wire([at(0, 0), at(20, 0)]);
    wire([at(10, 0), at(10, 2)]);
    run(joinRouteCrossing({ edgeIds: earthingNetwork(p).crossings[0]!.edgeIds }));
    stock([{ mm: 10_100 }], { clearMm: 500 });
    use();
    const joint = earthingNetwork(p).joints.find((x) => x.kind === 'splice')!;
    expect(Math.abs(joint.at.x - 10_000)).toBeGreaterThanOrEqual(500);
  });
  it('ruční posun spoje ho zamkne a návrh přepočítá jen volnou část', () => {
    wire([at(0, 0), at(27, 0)]);
    stock([{ mm: 10_000 }]);
    use();
    const [first] = earthingNetwork(p).joints.sort((a, b) => a.at.x - b.at.x);
    expect(first!.at.x).toBeCloseTo(10_000, 6);
    run(moveEarthJoint({ nodeId: first!.nodeId, byMm: -2000 }));
    expect(earthingCut(p, FEZN).issues).toMatchObject([{ code: 'tooLong' }]);
    stock([{ mm: 10_000 }, { mm: 20_000 }]);
    use();
    const xs = earthingNetwork(p).joints.map((x) => Math.round(x.at.x));
    expect(xs).toEqual([8000]);
    // zamčení bez posunu
    run(applyEarthCut({ material: FEZN, joints: [] }));
    expect(earthingNetwork(p).joints).toHaveLength(1);
    run(setEarthJoint({ nodeId: first!.nodeId, split: false }));
    expect(earthingNetwork(p).joints).toHaveLength(0);
  });
  it('nejnižší cena potřebuje všechny ceny, pak smí vyjít jinak než nejméně dílů', () => {
    wire([at(0, 0), at(19, 0)]);
    const rolls = [
      { mm: 20_000, priceCzk: 3000 },
      { mm: 10_000, priceCzk: 700 },
    ];
    stock(rolls);
    expect(propose().noPrice).toBe('joints');
    run(setMaterialPrice({ key: earthJointKey('clamp', 'SR 02', '', 'ks'), price: 50 }));
    const { variants, noPrice } = propose();
    expect(noPrice).toBeNull();
    expect(variants.map((v) => [v.goals, v.cut.totals.pieces])).toEqual([
      [['parts', 'buy'], 1],
      [['price'], 2],
    ]);
    expect(variants[1]!.cut.totals).toMatchObject({ priceCzk: 1400, jointCzk: 100 });
    stock([{ mm: 20_000 }]);
    expect(propose().noPrice).toBe('items');
  });
  it('dělení na míru kupuje jen skutečnou délku', () => {
    wire([at(0, 0), at(27, 0)]);
    stock([{ mm: 50_000, kind: 'metre', priceCzk: 60 }]);
    expect(propose().variants[0]!.cut.totals).toMatchObject({
      pieces: 1,
      boughtMm: 27_000,
      restMm: 0,
      priceCzk: 1620,
    });
  });
  it('malé případy odpovídají úplnému hledání po metrech', () => {
    run(saveEarthDetail({ id: p.earthwork!.details[0]!.id, lapMm: 1000 }));
    const base = p;
    const sizes = [5, 8];
    for (const [a, b] of [
      [7, 4],
      [9, 9],
      [12, 3],
      [14, 6],
      [15, 2],
      [11, 10],
    ] as const) {
      p = base;
      wire([at(0, 0), at(a, 0)]);
      wire([at(0, 5), at(b, 5)]);
      stock(sizes.map((m) => ({ mm: m * 1000 })));
      const [v] = propose().variants;
      const t = v!.cut.totals;
      expect([a, b, t.pieces, t.bought]).toEqual([a, b, ...brute([a, b], sizes)]);
      balanced(v!.cut);
    }
  });
});

/** Všechna dělení po metru s přesahem 1 m, pak všechna rozdělení dílů do rolí. */
function brute(runs: number[], sizes: number[]): [number, number] {
  const max = Math.max(...sizes);
  const splits = (len: number): number[][] => {
    const out: number[][] = len <= max ? [[len]] : [];
    for (let x = 2; x <= max && x < len; x++)
      for (const rest of splits(len - x + 1)) out.push([x, ...rest]);
    return out;
  };
  const pack = (parts: number[], bins: number[]): number => {
    const [first, ...rest] = parts;
    if (first === undefined) return bins.length;
    let best = Infinity;
    bins.forEach((b, i) => {
      if (b >= first)
        best = Math.min(
          best,
          pack(
            rest,
            bins.map((v, k) => (k === i ? v - first : v)),
          ),
        );
    });
    if (max >= first) best = Math.min(best, pack(rest, [...bins, max - first]));
    return best;
  };
  let best: [number, number] = [Infinity, Infinity];
  const all = runs.map((r) => {
    const s = splits(r);
    const n = Math.min(...s.map((x) => x.length));
    return s.filter((x) => x.length === n);
  });
  for (const x of all[0]!)
    for (const y of all[1]!) {
      const parts = [...x, ...y].sort((m, n) => n - m);
      const c: [number, number] = [parts.length, pack(parts, [])];
      if (c[0] < best[0] || (c[0] === best[0] && c[1] < best[1])) best = c;
    }
  return best;
}
