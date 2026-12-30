import {
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  type Command,
  type Masonry,
  type WallType,
} from '@ed/core';
import { expect, it } from 'vitest';
import { addOpening, addWalls, updateWall } from './commands';
import { blockKey, setMasonrySpec } from './masonry-order';
import { masonryQuantities } from './masonry-quantities';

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
  lintelHeight: 250,
  bearing: 250,
};

function setup(points: [number, number][], thicknessMm = 200, type: WallType = 'loadBearing') {
  const ids = createSeededIdGenerator(1);
  let p = createProject({ name: 'Zdivo' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: '1NP', elevationMm: 0, clearHeightMm: 2500 }));
  run(
    addWalls({
      floorId: p.floorOrder[0]!,
      points: points.map(([x, y]) => ({ x, y })),
      closed: false,
      thicknessMm,
      heightMm: 2500,
      type,
    }),
  );
  return {
    run,
    get p() {
      return p;
    },
    get walls() {
      return Object.values(p.walls);
    },
  };
}
const total = (p: ReturnType<typeof setup>['p'], group: string) =>
  masonryQuantities(p)
    .quantities.filter((q) => q.material.group === group)
    .reduce((sum, q) => sum + q.qty, 0);

it('přímá stěna 5 × 2,5 m: ruční výpočet tvárnic, dořezů a věnce', () => {
  const s = setup([
    [0, 0],
    [5000, 0],
  ]);
  expect(masonryQuantities(s.p)).toEqual({
    rings: [],
    quantities: [],
    orders: [],
    issues: [{ code: 'noPlan', wallId: s.walls[0]!.id }],
  });
  s.run(updateWall({ id: s.walls[0]!.id, masonry: block }));
  // 5 lichých řad po 10 kusech, 5 sudých po 9 celých a 2 polovinách
  expect(masonryQuantities(s.p).quantities).toEqual([
    {
      material: { group: 'masonry', name: 'Test 200', length: 500, height: 250, depth: 200 },
      wallId: s.walls[0]!.id,
      qty: 105,
      cuts: 10,
    },
  ]);
  s.run(updateWall({ id: s.walls[0]!.id, masonry: { ...block, ringRow: 10 } }));
  expect(total(s.p, 'masonry')).toBe(94);
  expect(total(s.p, 'ring')).toBe(5);
});

it('průběžná stěna ze dvou úseků se nezapočte dvakrát a díly se rozdělí mezi úseky', () => {
  const s = setup([
    [0, 0],
    [2000, 0],
    [5000, 0],
  ]);
  expect(s.walls).toHaveLength(2);
  for (const w of s.walls) s.run(updateWall({ id: w.id, masonry: { ...block, ringRow: 10 } }));
  expect(total(s.p, 'masonry')).toBe(94);
  const { quantities } = masonryQuantities(s.p);
  expect(quantities.filter((q) => q.material.group === 'ring').map((q) => q.qty)).toEqual([2, 3]);
  expect(new Set(quantities.map((q) => q.wallId)).size).toBe(2);
});

it('otvor odečte zdivo i izolaci, překlad patří otvoru', () => {
  const s = setup(
    [
      [0, 0],
      [5000, 0],
    ],
    350,
    'exterior',
  );
  const wallId = s.walls[0]!.id;
  s.run(updateWall({ id: wallId, masonry: block }));
  expect(total(s.p, 'insulation')).toBe(12.5);
  s.run(
    addOpening({
      wallId,
      kind: 'window',
      offsetMm: 2500,
      widthMm: 1000,
      heightMm: 1000,
      sillMm: 1000,
    }),
  );
  expect(total(s.p, 'insulation')).toBe(11.5);
  const lintels = masonryQuantities(s.p).quantities.filter((q) => q.material.group === 'lintel');
  expect(lintels).toEqual([
    {
      material: { group: 'lintel', length: 1500, height: 250, depth: 200 },
      wallId,
      openingId: Object.keys(s.p.openings)[0],
      qty: 1,
    },
  ]);
});

it('zděná vrstva skladby se nepočítá podruhé, neplatný plán se ohlásí', () => {
  const s = setup(
    [
      [0, 0],
      [4000, 0],
    ],
    350,
    'exterior',
  );
  const id = s.walls[0]!.id;
  const layers = [
    { material: 'zdivo', thicknessMm: 200 },
    { material: 'EPS', thicknessMm: 150 },
  ];
  s.run(updateWall({ id, masonry: block, layers }));
  expect(masonryQuantities(s.p).quantities.filter((q) => q.material.group !== 'masonry')).toEqual([
    { material: { group: 'layer', material: 'EPS', thickness: 150 }, wallId: id, qty: 10 },
  ]);
  s.run(updateWall({ id, masonry: { ...block, shift: 600 } }));
  const broken = masonryQuantities(s.p);
  expect(broken.issues).toMatchObject([{ code: 'invalid', wallId: id }]);
  expect(broken.quantities.every((q) => q.material.group !== 'masonry')).toBe(true);
});

it('změna ceny výměry nepřepočítává, SDK příčka zdivo nemá', () => {
  const s = setup(
    [
      [0, 0],
      [4000, 0],
    ],
    100,
    'drywall',
  );
  const first = masonryQuantities(s.p);
  expect(first).toEqual({ rings: [], quantities: [], orders: [], issues: [] });
  expect(masonryQuantities({ ...s.p, materialPricesCzk: { 'work:hole': 1 } })).toBe(first);
});

it('sdílení dořezů mezi stěnami sníží nákup, plán i počet dořezů zůstanou', () => {
  const s = setup([
    [0, 0],
    [2150, 0],
  ]);
  s.run(
    addWalls({
      floorId: s.p.floorOrder[0]!,
      points: [
        { x: 0, y: 5000 },
        { x: 2150, y: 5000 },
      ],
      closed: false,
      thicknessMm: 200,
      heightMm: 2500,
      type: 'loadBearing',
    }),
  );
  for (const w of s.walls) s.run(updateWall({ id: w.id, masonry: block }));
  const before = masonryQuantities(s.p);
  const [order] = before.orders;
  expect(order!.saved).toBeGreaterThan(0);
  expect(order!.total).toBe(total(s.p, 'masonry'));

  s.run(setMasonrySpec({ block: blockKey(block), spec: { shareCuts: true, reservePct: 10 } }));
  const after = masonryQuantities(s.p);
  expect(total(s.p, 'masonry')).toBe(total2(before) - order!.saved);
  expect(after.orders[0]!.full + after.orders[0]!.cutBlocks).toBe(total(s.p, 'masonry'));
  expect(after.orders[0]!.reserve).toBe(Math.ceil(total(s.p, 'masonry') / 10));
  expect(after.orders[0]!.cuts).toBe(order!.cuts);
  // některá tvárnice opravdu slouží dvěma stěnám nebo řadám
  expect(after.orders[0]!.shared.some((b) => b.pieces.length === 2)).toBe(true);
  // objem spotřebovaných tvárnic = zdivo + odpad
  const o = after.orders[0]!;
  expect(o.netM3 + o.wasteM3).toBeCloseTo((o.full + o.cutBlocks) * 0.5 * 0.25 * 0.2, 6);
  expect(() => s.run(setMasonrySpec({ block: 'x', spec: { palletPcs: 0 } }))).toThrow('Neplatné');
});
const total2 = (x: ReturnType<typeof masonryQuantities>) =>
  x.quantities.reduce((sum, q) => sum + (q.material.group === 'masonry' ? q.qty : 0), 0);

it('věnec přes rozdělenou stěnu, jeden roh a jednostranné bednění', () => {
  const s = setup([
    [0, 0],
    [2000, 0],
    [5000, 0],
    [5000, 3000],
  ]);
  for (const w of s.walls) s.run(updateWall({ id: w.id, masonry: { ...block, ringRow: 10 } }));
  const spec = {
    ringBars: 4,
    ringBarMm: 12,
    cornerBars: 4,
    cornerLengthMm: 1200,
    cornerDiameterMm: 12,
    stirrupStepMm: 250,
    stirrupLengthMm: 800,
    ringFaces: 1 as const,
    ringBlockDepthMm: 50,
  };
  s.run(setMasonrySpec({ block: blockKey(block), spec }));
  const { rings } = masonryQuantities(s.p);
  expect(rings).toHaveLength(2);
  expect(rings.reduce((n, r) => n + r.corners, 0)).toBe(1);
  expect(rings.reduce((n, r) => n + r.cornerM!, 0)).toBeCloseTo(4.8);
  for (const r of rings) {
    expect(r.concreteM3).toBeCloseTo(r.lengthM * 0.15 * 0.25);
    expect(r.formworkM2).toBeCloseTo(r.lengthM * 0.25);
    expect(r.barsM).toBeCloseTo(r.lengthM * 4);
    expect(r.stirrupsM).toBeCloseTo(r.stirrups! * 0.8);
  }
  s.run(setMasonrySpec({ block: blockKey(block), spec: { uProfileMm: 500 } }));
  expect(masonryQuantities(s.p).rings[0]).toMatchObject({
    formworkM2: 0,
    concreteM3: null,
    barsM: null,
  });
});
