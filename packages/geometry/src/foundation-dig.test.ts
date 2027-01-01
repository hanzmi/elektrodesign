import {
  type Command,
  type FoundationDig,
  type FoundationShape,
  type Id,
  type Project,
  addFloor,
  adoptLostWall,
  createProject,
  createSeededIdGenerator,
  execute,
  saveFoundationSegment,
  saveFoundationStrip,
  setFoundation,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { addWalls, removeWall } from './commands';
import { foundationGaps, foundationTakeoff } from './foundation';
import { supplyOf } from './foundation-orders';
import { refineFoundationStrip } from './foundation-refine';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
const run = (c: Command) => {
  const before = p;
  const result = execute(p, c, { ids, actor: 'user' });
  p = result.state;
  return before;
};
const rect = (x: number, y: number, widthMm: number, lengthMm: number): FoundationShape => ({
  kind: 'rect',
  ...{ x, y, widthMm, lengthMm, rotationDeg: 0 },
});
const box = (w: number, h: number) => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: w, y: h },
  { x: 0, y: h },
];
const own = (w: number, h: number) => ({ kind: 'own' as const, polygons: [box(w, h)] });
const dig: FoundationDig = {
  ...{ leftMm: 0, rightMm: 0, slabMm: 0, sloped: false },
  ...{ grounds: [], pits: [] },
};
const dug = () => foundationTakeoff(p).excavationM3;

beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
});
const axis = (x0: number, y0: number, x1: number, y1: number) => ({
  floorId: p.floorOrder[0]!,
  a: { x: x0, y: y0 },
  b: { x: x1, y: y1 },
});
const strip = { name: 'Pas', widthMm: 600, heightMm: 500, topMm: -200 };

describe('výkop', () => {
  beforeEach(() => {
    run(saveFoundationStrip({ ...strip, axes: [axis(0, 0, 10_000, 0)] }));
    run(setFoundation({ groundMm: 0 }));
  });
  it('pracovní prostor rozšíří rýhu na každé straně zvlášť', () => {
    expect(dug()).toBeCloseTo(10 * 0.6 * 0.7, 9);
    run(setFoundation({ dig: { ...dig, leftMm: 300, rightMm: 100 } }));
    expect(dug()).toBeCloseTo(10 * 1 * 0.7, 9);
    // beton se nezmění
    expect(foundationTakeoff(p).strips[0]!.concreteM3).toBeCloseTo(3, 9);
  });
  it('strana rozšíření odpovídá směru osy', () => {
    // místní terén o metr výš jen vpravo od osy (osa vede ve směru +x, vpravo je +y)
    const grounds = [{ name: '', shape: rect(5000, 1300, 20_000, 2000), levelMm: 1000 }];
    run(setFoundation({ dig: { ...dig, rightMm: 500, grounds } }));
    const right = dug()!;
    run(setFoundation({ dig: { ...dig, leftMm: 500, grounds } }));
    expect(right - dug()!).toBeCloseTo(10 * 0.5 * 1, 9);
  });
  it('místní úroveň terénu platí jen ve svém místě', () => {
    run(
      setFoundation({
        dig: {
          ...dig,
          grounds: [{ name: 'Svah', shape: rect(2500, 0, 5000, 4000), levelMm: 400 }],
        },
      }),
    );
    expect(dug()).toBeCloseTo(0.6 * (5 * 1.1 + 5 * 0.7), 9);
    // snížený terén pod dno rýhy: tam se nekope
    run(
      setFoundation({
        dig: {
          ...dig,
          grounds: [{ name: '', shape: rect(2500, 0, 5000, 4000), levelMm: -900 }],
        },
      }),
    );
    expect(dug()).toBeCloseTo(0.6 * 5 * 0.7, 9);
  });
  it('vlastní jáma se s rýhou sjednotí', () => {
    const pits = [{ name: 'Jáma', shape: rect(5000, 0, 10_000, 8000), bottomMm: -200 }];
    run(setFoundation({ dig: { ...dig, pits } }));
    // odkop 10 × 8 × 0,2 m a rýha do 0,7 m
    expect(dug()).toBeCloseTo(19, 9);
  });
  it('svahování bez tvaru označí výkop jako neúplný a beton nechá', () => {
    run(setFoundation({ dig: { ...dig, sloped: true } }));
    const t = foundationTakeoff(p);
    expect(t.issues).toContainEqual({ code: 'slopedPit' });
    expect(t.excavationM3).toBeCloseTo(4.2, 9);
    expect(foundationGaps(p)).toContainEqual({ part: 'strips', field: 'slope' });
    run(setFoundation({ dig: null }));
    expect(p.foundation!.dig).toBeUndefined();
  });
});

describe('místní vrstvy', () => {
  const slab = { thicknessMm: 150, overhangMm: 0, concrete: '', mesh: '', meshLayers: 1 };
  const base = () => run(setFoundation({ outline: own(10_000, 8000), slab }));
  it('vrstva jen v části plochy a vrstva pod ní bez mezery', () => {
    base();
    run(
      setFoundation({
        layers: [
          { name: 'Jemný', thicknessMm: 100, area: [rect(2000, 4000, 4000, 8000)] },
          { name: 'Hrubý', thicknessMm: 200 },
        ],
      }),
    );
    const [fine, rough] = foundationTakeoff(p).layers;
    expect(fine!.volumeM3).toBeCloseTo(32 * 0.1, 9);
    expect(rough!.volumeM3).toBeCloseTo(80 * 0.2, 9);
    // mimo garáž začíná hrubý štěrk hned pod deskou
    expect(rough!.parts.map(({ z1, areaM2 }) => [z1, Math.round(areaM2)])).toEqual([
      [-150, 48],
      [-250, 32],
    ]);
    run(setFoundation({ groundMm: 0 }));
    expect(dug()).toBeCloseTo(48 * 0.35 + 32 * 0.45, 9);
  });
  it('zóna změní tloušťku, nula vrstvu vynechá a střet se ohlásí', () => {
    base();
    const zones = [
      { name: 'Silnější', shape: rect(2000, 4000, 4000, 8000), thicknessMm: 300 },
      { name: 'Bez', shape: rect(9000, 4000, 2000, 8000), thicknessMm: 0 },
    ];
    run(setFoundation({ layers: [{ name: 'Štěrk', thicknessMm: 200, zones }] }));
    expect(foundationTakeoff(p).layers[0]!.volumeM3).toBeCloseTo(32 * 0.3 + 32 * 0.2, 9);
    expect(foundationTakeoff(p).issues).toEqual([]);
    zones[1]!.shape = rect(4000, 4000, 2000, 8000);
    run(setFoundation({ layers: [{ name: 'Štěrk', thicknessMm: 200, zones }] }));
    expect(foundationTakeoff(p).issues).toContainEqual({ code: 'zoneOverlap', layer: 0 });
  });
  it('odečte jen skutečný průnik: 80 × 0,2 − 4 × 0,1 = 15,6 m³', () => {
    base();
    run(
      saveFoundationStrip({
        ...strip,
        ...{ widthMm: 1000, heightMm: 400, topMm: -250 },
        axes: [axis(3000, 4000, 7000, 4000)],
      }),
    );
    run(setFoundation({ layers: [{ name: 'Štěrk', thicknessMm: 200 }] }));
    const [l] = foundationTakeoff(p).layers;
    expect(l!.volumeM3).toBeCloseTo(15.6, 9);
    expect(l!.parts).toEqual([]);
  });
  it('zaokrouhlení dodavatele na sypané m³', () => {
    const supply = {
      ...{ basis: 'factor' as const, value: 1.2, densityTm3: 1.6, note: '', reservePct: 0 },
      ...{ stepT: null, stepM3: 1, truckM3: 10, truckT: 14 },
    };
    expect(supplyOf(15.6, supply)).toMatchObject({ orderM3: 19, trips: { count: 3 } });
    expect(supplyOf(15.6, supply).orderT).toBeCloseTo(30.4, 9);
    expect(supplyOf(15.6, { ...supply, densityTm3: null })).toMatchObject({
      orderM3: 19,
      orderT: null,
    });
  });
});

describe('pas po smazané stěně', () => {
  const stripId = () => p.foundation!.strips[0]!.id;
  let wallId: Id;
  beforeEach(() => {
    const points = box(10_000, 8000);
    run(
      addWalls({
        floorId: p.floorOrder[0]!,
        points,
        closed: true,
        ...{ thicknessMm: 300, heightMm: 2700, type: 'exterior' },
      }),
    );
    const wallIds = Object.values(p.walls).map((w) => w.id);
    wallId = wallIds[0]!;
    run(saveFoundationStrip({ name: 'Pas', widthMm: 500, heightMm: 800, wallIds }));
  });
  it('převezme poslední tvar a výkaz zůstane', () => {
    const before = foundationTakeoff(p).strips[0]!.concreteM3!;
    run(removeWall({ id: wallId }));
    expect(foundationTakeoff(p).issues[0]).toMatchObject({ code: 'lostWall', wallIds: [wallId] });
    expect(p.foundation!.lostWalls).toHaveLength(1);
    run(adoptLostWall({ id: stripId(), wallId }));
    expect(foundationTakeoff(p).strips[0]!.concreteM3).toBeCloseTo(before, 9);
    expect(foundationTakeoff(p).issues).toEqual([]);
    expect(p.foundation!.lostWalls).toBeUndefined();
  });
  it('úsek na části stěny si nechá délku i odchylku', () => {
    run(
      saveFoundationSegment({
        ...{ stripId: stripId(), wallId, fromMm: 2000, toMm: 5000, widthMm: 700 },
      }),
    );
    run(removeWall({ id: wallId }));
    run(adoptLostWall({ id: stripId(), wallId }));
    const [s] = p.foundation!.strips[0]!.segments;
    expect(s).toMatchObject({ wallId: null, widthMm: 700, fromMm: 0, toMm: null });
    expect(foundationTakeoff(p).strips[0]!.runs.at(-1)!.axisM).toBeCloseTo(3, 9);
  });
  it('přiváže se k jiné stěně', () => {
    run(removeWall({ id: wallId }));
    run(
      addWalls({
        floorId: p.floorOrder[0]!,
        points: [
          { x: 0, y: 0 },
          { x: 10_000, y: 0 },
        ],
        ...{ thicknessMm: 300, heightMm: 2700, type: 'exterior' },
      }),
    );
    const next = Object.values(p.walls).at(-1)!.id;
    run(adoptLostWall({ id: stripId(), wallId, toWallId: next }));
    expect(p.foundation!.strips[0]!.wallIds).toContain(next);
    expect(foundationTakeoff(p).issues).toEqual([]);
  });
  it('bez uloženého tvaru převzít nejde', () => {
    expect(() => run(adoptLostWall({ id: stripId(), wallId }))).toThrow('stále je');
  });
});

it('upřesnění skladby: tvárnice zůstanou na místě a pod nimi vznikne litý pas', () => {
  const blocks = { name: 'ZB 50', lengthMm: 500, heightMm: 250, concreteM3: 0.06 };
  run(
    saveFoundationStrip({
      ...{ name: 'Pas', widthMm: 500, heightMm: 500, topMm: -150, blocks, concrete: 'C20/25' },
      axes: [axis(0, 0, 10_000, 0)],
    }),
  );
  const old = foundationTakeoff(p).strips[0]!;
  expect([old.blocks, old.concreteM3]).toEqual([40, 2.4]);
  const stripId = p.foundation!.strips[0]!.id;
  const before = run(refineFoundationStrip({ id: stripId, castMm: 600 }));
  const t = foundationTakeoff(p);
  expect(t.strips[0]).toMatchObject({ blocks: 0, topMm: -650 });
  expect(t.strips[0]!.concreteM3).toBeCloseTo(10 * 0.5 * 0.6, 9);
  expect(t.blockWalls).toHaveLength(1);
  expect(t.blockWalls[0]).toMatchObject({ baseMm: -650, topMm: -150 });
  // výplň se dopočítá až s pravidly kladení, starý odhad se už nepřičítá
  expect(foundationGaps(p)).toContainEqual({ part: 'strips', field: 'blockRules' });
  expect(() => run(refineFoundationStrip({ id: stripId, castMm: 600 }))).toThrow('není zadaný');
  expect(before.foundation!.strips[0]!.blocks).toEqual(blocks);
});
