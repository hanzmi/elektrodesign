import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  isBomKey,
  removeEarthDetail,
  saveEarthDetail,
  saveEarthStock,
  saveFoundationSegment,
  saveFoundationStrip,
  setEarthJoint,
  setFoundation,
} from '@ed/core';
import {
  type RoutePoint,
  addRoutePath,
  joinRouteCrossing,
  splitRouteEdge,
  stripPaths,
} from '@ed/geometry';
import { loadBuiltinProfile } from '@ed/rules';
import { earthingNetwork, earthingQuantities, saveUnit } from '@ed/services';
import { beforeEach, describe, expect, it } from 'vitest';
import { earthingReport } from './earthing';
import { earthingPurchase } from './earthing-purchase';
import { projectBom } from './project-bom';
import { cableTable } from './routing';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
let floorId: Id;
const FEZN = 'FeZn 30 × 4';
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const wire = (points: RoutePoint[], c: { closed?: boolean; material?: string } = {}) =>
  run(
    addRoutePath({
      floorId,
      points,
      laying: 'floorConduit',
      zMm: -600,
      ...(c.closed && { closed: true }),
      pipe: { discipline: 'earthing', medium: 'electrode', material: c.material ?? FEZN },
    }),
  );
const at = (x: number, y: number, zMm?: number) => ({ x, y, ...(zMm !== undefined && { zMm }) });
const net = () => earthingNetwork(p);
const lengthM = () =>
  earthingQuantities(p).reduce((s, x) => s + (x.item === 'pipe' ? x.qty : 0), 0);
const node = (x: number, y: number) =>
  Object.values(p.routeNodes).find((n) => n.x === x && n.y === y)!.id;

beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  floorId = p.floorOrder[0]!;
});

describe('síť zemniče', () => {
  it('uzavřený obvod 10 × 8 m má 36 m a uzel uprostřed nic nepřidá', () => {
    wire([at(0, 0), at(10_000, 0), at(10_000, 8000), at(0, 8000)], { closed: true });
    expect(lengthM()).toBeCloseTo(36, 9);
    expect(net()).toMatchObject({ joints: [], openEnds: [], closed: true });
    expect(net().bends).toHaveLength(4);
    run(splitRouteEdge({ edgeId: net().edges[0]!.id, x: 5000, y: 0 }));
    expect(lengthM()).toBeCloseTo(36, 9);
    expect(net().joints).toEqual([]);
    expect(net().bends).toHaveLength(4);
  });
  it('4 a 3 m se svislým stupněm 0,4 m mají 7,4 m', () => {
    wire([at(0, 0), at(4000, 0), at(4000, 0, -1000), at(7000, 0, -1000)]);
    expect(lengthM()).toBeCloseTo(7.4, 9);
    expect(net().closed).toBe(false);
    expect(net().openEnds).toHaveLength(2);
  });
  it('křížení nic nespojí, dokud ho uživatel nespojí, a v různé výšce to nejde', () => {
    wire([at(0, 0), at(4000, 0)]);
    wire([at(2000, -1000), at(2000, 1000)]);
    wire([at(3000, -1000, -900), at(3000, 1000, -900)]);
    expect(net().joints).toEqual([]);
    expect(net().crossings.map((x) => x.gapMm)).toEqual([0, 300]);
    const [flat, deep] = net().crossings;
    expect(() => run(joinRouteCrossing({ edgeIds: deep!.edgeIds }))).toThrow('výškách');
    run(joinRouteCrossing({ edgeIds: flat!.edgeIds }));
    expect(net().joints).toMatchObject([{ kind: 'cross', at: { x: 2000, y: 0 } }]);
    expect(lengthM()).toBeCloseTo(8, 9);
  });
  it('odbočka na průběžném vodiči je T a hlavní vodič zůstane jeden', () => {
    wire([at(0, 0), at(4000, 0)]);
    wire([at(1000, 0), at(1000, 2000)]);
    run(joinRouteCrossing({ edgeIds: net().crossings[0]!.edgeIds }));
    const [tee] = net().joints;
    expect(tee).toMatchObject({ kind: 'tee', issues: ['detail'] });
    const main = net().edges.filter((e) => tee!.edgeIds.slice(0, 2).includes(e.id));
    expect(new Set(main.map((e) => e.routeId)).size).toBe(1);
    expect(net().crossings).toEqual([]);
  });
  it('podle pasů: obvod po ose, od líce i se stupněm', () => {
    const corner = [at(0, 0), at(10_000, 0), at(10_000, 8000), at(0, 8000)];
    const axes = corner.map((a, i) => ({ floorId, a, b: corner[(i + 1) % 4]! }));
    run(saveFoundationStrip({ name: 'Pas', widthMm: 500, heightMm: 800, topMm: -200, axes }));
    const [axis] = stripPaths(p, { from: 'axis', insetMm: 0, aboveMm: 100 });
    expect(axis).toMatchObject({ closed: true, floorId });
    expect(axis!.points.map((v) => v.zMm)).toEqual([-900, -900, -900, -900]);
    wire(axis!.points, { closed: true });
    expect(lengthM()).toBeCloseTo(36, 9);
    // 50 mm od vnějšího líce: obdélník 10,4 × 8,4 m
    const [face] = stripPaths(p, { from: 'face', insetMm: 50, aboveMm: 100 });
    const xs = face!.points.map((v) => v.x);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([-200, 10_200]);
    // jeden pas o 400 mm hlubší: dva svislé přechody
    const strip = p.foundation!.strips[0]!;
    const [first] = strip.segments;
    run(saveFoundationSegment({ stripId: strip.id, id: first!.id, heightMm: 1200 }));
    const [step] = stripPaths(p, { from: 'axis', insetMm: 0, aboveMm: 100 });
    expect(step!.points).toHaveLength(6);
    expect(new Set(step!.points.map((v) => v.zMm))).toEqual(new Set([-900, -1300]));
    const [one] = stripPaths(p, { from: 'axis', insetMm: 0, aboveMm: 0, runId: first!.id });
    expect(one).toMatchObject({ closed: false, points: [{ zMm: -1400 }, { zMm: -1400 }] });
  });
  it('prostředí spoje vychází ze základů, bez úrovně terénu není známé', () => {
    wire([at(0, 0), at(4000, 0)]);
    wire([at(2000, 0), at(2000, 2000)]);
    run(joinRouteCrossing({ edgeIds: net().crossings[0]!.edgeIds }));
    expect(net().joints[0]!.environment).toBeNull();
    run(setFoundation({ groundMm: 0 }));
    expect(net().joints[0]!.environment).toBe('soil');
    run(
      saveFoundationStrip({
        name: 'Pas',
        widthMm: 500,
        heightMm: 800,
        topMm: -100,
        axes: [{ floorId, a: at(-1000, 0), b: at(5000, 0) }],
      }),
    );
    expect(net().joints[0]!.environment).toBe('concrete');
  });
});

describe('svorky a ochrana', () => {
  /** Vodič se dvěma podélnými spoji a jednou odbočkou. */
  const three = () => {
    wire([at(0, 0), at(3000, 0), at(6000, 0), at(9000, 0)]);
    wire([at(4000, 0), at(4000, 2000)]);
    run(joinRouteCrossing({ edgeIds: net().crossings[0]!.edgeIds }));
    run(setEarthJoint({ nodeId: node(3000, 0), split: true }));
    run(setEarthJoint({ nodeId: node(6000, 0), split: true }));
  };
  const tape = (perJoint: number | null, packSize: number | null = 2) =>
    ({ kind: 'product', name: 'Páska', unit: 'm', perJoint, packSize }) as const;
  const detail = { materials: [FEZN], environments: ['concrete', 'soil'] as const };
  const save = (perJoint: number | null) => {
    run(
      saveEarthDetail({
        ...detail,
        environments: [...detail.environments],
        name: 'Podélný',
        kinds: ['splice'],
        clamp: { name: 'SR 02', code: '', count: 2, packSize: null },
        protection: tape(perJoint),
        asDefault: true,
      }),
    );
    run(
      saveEarthDetail({
        ...detail,
        environments: [...detail.environments],
        name: 'Odbočka',
        kinds: ['tee'],
        clamp: { name: 'SR 03', code: '', count: 1, packSize: 25 },
        protection: tape(perJoint),
        asDefault: true,
      }),
    );
  };

  it('dva podélné spoje a jedno T: 3 místa, 4 + 1 svorka, páska 2,4 m ze dvou rolí', () => {
    three();
    save(0.8);
    expect(
      net()
        .joints.map((x) => x.kind)
        .sort(),
    ).toEqual(['splice', 'splice', 'tee']);
    expect(net().joints.flatMap((x) => x.issues)).toEqual([]);
    const { lines, counts } = earthingPurchase(p);
    expect(counts.reduce((s, x) => s + x.ready, 0)).toBe(3);
    expect(lines).toMatchObject([
      { name: 'SR 02', qty: 4, joints: 2, packs: null },
      {
        name: 'Páska',
        qty: expect.closeTo(2.4, 9),
        joints: 3,
        packs: { count: 2, rest: expect.closeTo(1.6, 9) },
      },
      { name: 'SR 03', qty: 1, packs: { count: 1, rest: 24 } },
    ]);
    const catalog = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
    const profile = loadBuiltinProfile(p.rulesProfile);
    const bom = projectBom(p, DEFAULT_CATALOG_CZ, cableTable(p, { catalog, profile } as never));
    expect(bom.lines.every((l) => isBomKey(l.key))).toBe(true);
    expect(
      bom.lines.flatMap((l) =>
        l.spec.group === 'earthJoint' ? [[l.spec.name, l.unit, l.qty]] : [],
      ),
    ).toEqual([
      ['SR 02', 'ks', 4],
      ['Páska', 'm', expect.closeTo(2.4, 9)],
      ['SR 03', 'ks', 1],
    ]);
  });
  it('nepřerušitelné kusy 3 × 1,2 m z rolí po 2 m potřebují 3 role', () => {
    three();
    save(1.2);
    expect(earthingPurchase(p).lines[1]).toMatchObject({ packs: { count: 3 }, tooLong: false });
    // bez spotřeby zůstane počet spojů a nákup je neúplný
    for (const x of p.earthwork!.details)
      run(saveEarthDetail({ id: x.id, protection: tape(null) }));
    expect(earthingPurchase(p).lines[1]).toMatchObject({ joints: 3, qty: null, packs: null });
    expect(net().joints[0]!.issues).toEqual(['amount']);
  });
  it('výjimka u spoje, neověřený detail a jiný vodič se ohlásí', () => {
    three();
    save(0.8);
    run(saveEarthDetail({ name: 'Svar', kinds: ['splice'], protection: { kind: 'none' } }));
    const weld = p.earthwork!.details.at(-1)!.id;
    const nodeId = node(3000, 0);
    run(setEarthJoint({ nodeId, detailId: weld }));
    const own = () => net().joints.find((x) => x.nodeId === nodeId)!;
    expect(own()).toMatchObject({ own: true, issues: ['unverified'] });
    // svařený detail svorku nepřidá
    expect(earthingPurchase(p).lines[0]).toMatchObject({ name: 'SR 02', qty: 2 });
    run(removeEarthDetail({ id: weld }));
    expect(own()).toMatchObject({ own: false, kind: 'splice', issues: [] });
    run(saveEarthDetail({ id: own().detail!.id, materials: ['Cu 25'] }));
    expect(own().issues).toEqual(['material']);
  });
  it('zkušební svorka se nepočítá podruhé, tyč potřebuje vlastní spoj', () => {
    run(
      addRoutePath({
        floorId,
        points: [at(0, 0), at(0, 3000)],
        laying: 'floorConduit',
        zMm: 500,
        pipe: { discipline: 'earthing', medium: 'downConductor', material: 'FeZn 10' },
      }),
    );
    const unit = (kind: 'testJoint' | 'earthRod', y: number) =>
      run(saveUnit({ floorId, x: 0, y, kind, name: '' }));
    unit('testJoint', 3000);
    unit('earthRod', 0);
    expect(net().joints.map((x) => x.kind)).toEqual(['rod']);
    expect(net().openEnds).toEqual([]);
  });
});

describe('zakulacení, rozsah svorky a vrstvy ochrany', () => {
  const ring = [at(0, 0), at(10000, 0), at(10000, 8000), at(0, 8000)];
  it('bez poloměru platí lomená čára, s poloměrem ubude v každém rohu rozdíl tečen a oblouku', () => {
    wire(ring, { closed: true });
    expect(lengthM()).toBeCloseTo(36, 6);
    expect(net().bends[0]!.arc).toBeNull();
    run(saveEarthStock({ material: FEZN, bendRadiusMm: 200, bendSource: 'list výrobce' }));
    // 2·200 − 200·π/2 = 85,84 mm na roh
    expect(net().bends[0]!.arc).toMatchObject({ radiusMm: 200, fits: true });
    expect(net().bends[0]!.arc!.savedMm).toBeCloseTo(85.8407, 3);
    expect(lengthM()).toBeCloseTo(36 - 0.343363, 5);
    expect(earthingReport(p, () => null).lengthsM.electrode).toBeCloseTo(lengthM(), 9);
    run(saveEarthStock({ material: FEZN, bendRadiusMm: null }));
    expect(lengthM()).toBeCloseTo(36, 6);
  });
  it('oblouk, který se nevejde, délku nemění a ohlásí se', () => {
    wire([at(0, 0), at(4000, 0), at(4000, 300), at(9000, 300)]);
    run(saveEarthStock({ material: FEZN, bendRadiusMm: 200 }));
    expect(net().bends.map((x) => x.arc?.fits)).toEqual([false, false]);
    expect(lengthM()).toBeCloseTo(9.3, 6);
  });
  const clamp = { name: 'SR 02', code: '', count: 2, packSize: null };
  const split = () => {
    wire([at(0, 0), at(5000, 0), at(5000, 5000)]);
    run(setEarthJoint({ nodeId: node(5000, 0), split: true }));
  };
  const save = (c: Partial<Parameters<typeof saveEarthDetail>[0]>) =>
    run(saveEarthDetail({ name: 'Spoj', kinds: ['splice'], asDefault: true, clamp, ...c }));
  it('vodič mimo rozsah profilů svorky neprojde s konkrétním důvodem', () => {
    split();
    save({ clamp: { ...clamp, profile: { stripMinMm: 20, stripMaxMm: 25, thickMaxMm: 5 } } });
    const j = net().joints[0]!;
    expect(j.issues).toContain('clampProfile');
    expect(j.clamps.outside).toEqual([
      { material: FEZN, what: 'strip', haveMm: 30, want: { min: 20, max: 25 } },
    ]);
    run(
      saveEarthDetail({
        id: j.detail!.id,
        clamp: { ...clamp, profile: { stripMinMm: 20, stripMaxMm: 40, thickMaxMm: 5 } },
      }),
    );
    expect(net().joints[0]!.clamps.outside).toEqual([]);
    run(saveEarthDetail({ id: j.detail!.id, clamp: { ...clamp, profile: { wireMaxMm: 10 } } }));
    expect(net().joints[0]!.clamps.outside).toMatchObject([{ what: 'strip', want: null }]);
  });
  it('kombinace vrstev se nakoupí po výrobcích a chybějící spotřeba nákup neuzavře', () => {
    split();
    save({
      lapMm: 200,
      protection: {
        ...{ kind: 'product', name: 'Tmel', unit: 'g', perJoint: 50, packSize: 400, overMm: 50 },
        layers: [
          {
            ...{ name: 'Páska', unit: 'm', perJoint: null, packSize: 10 },
            wrap: { girthMm: 120, widthMm: 50, overlapMm: 25, layers: 1 },
          },
          { name: 'Kryt', unit: 'ks', perJoint: null, packSize: null },
        ],
      },
    });
    expect(net().joints[0]!.issues).toContain('amount');
    const rows = earthingPurchase(p).lines.filter((x) => x.kind === 'protection');
    expect(rows.map((x) => [x.name, x.joints])).toEqual([
      ['Tmel', 1],
      ['Páska', 1],
      ['Kryt', 1],
    ]);
    // chráněno 300 mm, závit po 25 mm: 12 × √(120² + 25²)
    expect(rows[1]!.qty).toBeCloseTo((12 * Math.hypot(120, 25)) / 1000, 5);
    expect(rows[2]!.qty).toBeNull();
  });
});
