import {
  type Command,
  type FoundationSegment,
  type Id,
  type Project,
  addFloor,
  cleanFoundationStrip,
  History,
  createProject,
  createSeededIdGenerator,
  execute,
  joinFoundationSegments,
  removeFoundationStrip,
  resetFoundationWall,
  saveFoundationSegment,
  saveFoundationStrip,
  setFoundation,
  splitFoundationSegment,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { addWalls, joinWalls, moveWall, removeWall, splitWall } from './commands';
import { foundationTakeoff } from './foundation';
import { foundationPlan, snapFoundationPoint } from './foundation-plan';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
type Pt = [number, number];
const wall = (points: Pt[], closed = false) => {
  const before = new Set(Object.keys(p.walls));
  run(
    addWalls({
      floorId: p.floorOrder[0]!,
      points: points.map(([x, y]) => ({ x, y })),
      closed,
      thicknessMm: 300,
      heightMm: 2700,
      type: 'loadBearing',
    }),
  );
  return Object.values(p.walls)
    .map((w) => w.id)
    .filter((id) => !before.has(id));
};
const type = { name: 'Pas', widthMm: 600, heightMm: 500, topMm: 0 };
const all = { left: true, right: true, start: true, end: true };
const sides = { ...all, start: false, end: false };
const stripId = () => p.foundation!.strips[0]!.id;
const segments = () => p.foundation!.strips[0]!.segments;
const takeoff = () => foundationTakeoff(p).strips[0]!;
const codes = () => foundationTakeoff(p).issues.map((x) => x.code);
const free = (a: Pt, b: Pt) => ({
  floorId: p.floorOrder[0]!,
  a: { x: a[0], y: a[1] },
  b: { x: b[0], y: b[1] },
});
const patch = (id: Id, c: Partial<FoundationSegment>) =>
  run(saveFoundationSegment({ stripId: stripId(), ...c, id }));

beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
});

describe('vlastní osa', () => {
  it('samostatný pas 10 × 0,6 × 0,5 m: beton a bednění stran a čel', () => {
    run(saveFoundationStrip({ ...type, formwork: sides, axes: [free([0, 0], [10_000, 0])] }));
    expect(takeoff().concreteM3).toBeCloseTo(3, 9);
    expect(takeoff().formworkM2).toBeCloseTo(10, 9);
    run(saveFoundationStrip({ id: stripId(), formwork: all }));
    expect(takeoff().formworkM2).toBeCloseTo(10.6, 9);
    // líc do zeminy
    run(saveFoundationStrip({ id: stripId(), formwork: { ...sides, left: false } }));
    expect(takeoff().formworkM2).toBeCloseTo(5, 9);
    run(saveFoundationStrip({ id: stripId(), formwork: null }));
    expect(takeoff().formworkM2).toBeNull();
  });
  it('u styku se neodbední skutečná styčná plocha', () => {
    run(
      saveFoundationStrip({
        ...type,
        formwork: all,
        axes: [free([0, 0], [10_000, 0]), free([5000, 0], [5000, 6000])],
      }),
    );
    // T: druhý pas začíná u líce, z boku prvního zmizí 0,6 m a z druhého čelo
    expect(takeoff().concreteM3).toBeCloseTo((6 + 5.7 * 0.6) * 0.5, 9);
    expect(takeoff().formworkM2).toBeCloseTo((20 + 1.2 - 0.6 + 2 * 5.7 + 0.6) * 0.5, 9);
  });
  it('roh dvou pasů má bednění po vnějším a vnitřním obvodu', () => {
    run(
      saveFoundationStrip({
        ...type,
        formwork: sides,
        axes: [free([0, 0], [10_000, 0]), free([10_000, 0], [10_000, 6000])],
      }),
    );
    expect(takeoff().concreteM3).toBeCloseTo(16 * 0.6 * 0.5, 9);
    expect(takeoff().formworkM2).toBeCloseTo((10.3 + 9.7 + 6.3 + 5.7) * 0.5, 9);
  });
  it('bez zdí a se smazaným podlažím', () => {
    run(saveFoundationStrip({ ...type, axes: [free([0, 0], [10_000, 0])] }));
    expect(codes()).toEqual([]);
    expect(takeoff().walls).toEqual([{ wallId: null, share: 1 }]);
    expect(() => run(saveFoundationStrip({ ...type, axes: [free([0, 0], [0, 0])] }))).toThrow();
  });
});

describe('rozdělení a odchylky', () => {
  it('8 m na 3 + 5 m, druhá část o 200 mm níž; vrácení obnoví původní pas', () => {
    const [w] = wall([
      [0, 0],
      [8000, 0],
    ]);
    const history = new History(p);
    const step = (c: Command) => (p = history.execute(c, { ids, actor: 'user' }));
    step(saveFoundationStrip({ ...type, formwork: all, wallIds: [w!] }));
    const before = p;
    const whole = takeoff();
    step(splitFoundationSegment({ stripId: stripId(), wallId: w!, atMm: 3000 }));
    // samotné rozdělení nic nemění
    expect(takeoff().concreteM3).toBeCloseTo(whole.concreteM3!, 9);
    expect(takeoff().formworkM2).toBeCloseTo(whole.formworkM2!, 9);
    expect(takeoff().lengthM).toBeCloseTo(8, 9);
    step(saveFoundationSegment({ stripId: stripId(), id: segments()[1]!.id, topMm: -200 }));
    expect(takeoff().runs).toMatchObject([
      { wallId: w, axisM: 3, topMm: 0, bottomMm: -500, b: { x: 3000, y: 0 } },
      { wallId: w, axisM: 5, topMm: -200, bottomMm: -700, a: { x: 3000, y: 0 } },
    ]);
    expect(takeoff().concreteM3).toBeCloseTo(2.4, 9);
    // stupeň odkryje 200 mm z obou čel
    expect(takeoff().formworkM2).toBeCloseTo(whole.formworkM2! + 2 * 0.6 * 0.2, 9);
    history.undo();
    history.undo();
    expect(history.state.foundation).toEqual(before.foundation);
  });
  it('změna typu zachová místní odchylku', () => {
    const [w] = wall([
      [0, 0],
      [8000, 0],
    ]);
    run(saveFoundationStrip({ ...type, wallIds: [w!] }));
    run(splitFoundationSegment({ stripId: stripId(), wallId: w!, atMm: 3000 }));
    patch(segments()[1]!.id, { widthMm: 800 });
    run(saveFoundationStrip({ id: stripId(), widthMm: 500 }));
    expect(takeoff().runs.map((r) => r.widthMm)).toEqual([500, 800]);
    expect(takeoff().concreteM3).toBeCloseTo((3 * 0.5 + 5 * 0.8) * 0.5, 9);
    // odchylku nelze ztratit spojením, po jejím zrušení se úseky spojí
    const join = () =>
      run(joinFoundationSegments({ stripId: stripId(), ids: segments().map((s) => s.id) }));
    expect(join).toThrow('různé rozměry');
    patch(segments()[1]!.id, { widthMm: null });
    const [first] = segments();
    join();
    expect(segments()).toEqual([{ ...first, toMm: null }]);
    run(resetFoundationWall({ stripId: stripId(), wallId: w! }));
    expect(p.foundation!.strips[0]).toMatchObject({ wallIds: [w], segments: [] });
  });
  it('rozdělí a spojí i pas s vlastní osou', () => {
    run(saveFoundationStrip({ ...type, axes: [free([0, 0], [0, 8000])] }));
    const [s] = segments();
    run(splitFoundationSegment({ stripId: stripId(), id: s!.id, atMm: 3000 }));
    expect(segments().map((x) => x.axis!.a.y)).toEqual([0, 3000]);
    run(
      joinFoundationSegments({
        stripId: stripId(),
        ids: [segments()[1]!.id, segments()[0]!.id],
      }),
    );
    expect(segments()).toEqual([s]);
    expect(() =>
      run(splitFoundationSegment({ stripId: stripId(), id: s!.id, atMm: 8000 })),
    ).toThrow();
  });
  it('odsazení posune roh i oba líce, přesah prodlouží konec', () => {
    const [a, b] = wall([
      [0, 0],
      [10_000, 0],
      [10_000, 6000],
    ]);
    run(saveFoundationStrip({ ...type, wallIds: [a!, b!] }));
    // kladné odsazení = vpravo ve směru osy, tedy dovnitř rohu
    run(saveFoundationSegment({ stripId: stripId(), wallId: a!, offsetMm: 100 }));
    expect(p.foundation!.strips[0]!.wallIds).toEqual([b]);
    expect(takeoff().concreteM3).toBeCloseTo((16 - 0.1) * 0.6 * 0.5, 9);
    const id = segments()[0]!.id;
    patch(id, { offsetMm: 0, endExtMm: 1000 });
    // pas a jde o metr za roh, pas b se opře o jeho líc
    expect(takeoff().concreteM3).toBeCloseTo((11 + 5.7) * 0.6 * 0.5, 9);
    patch(id, { endExtMm: 0, startExtMm: -500 });
    expect(takeoff().concreteM3).toBeCloseTo(15.5 * 0.6 * 0.5, 9);
  });
  it('T-styk navazuje na líc odsazeného pasu', () => {
    const [a] = wall([
      [0, 0],
      [10_000, 0],
    ]);
    run(saveFoundationStrip({ ...type, wallIds: [a!], axes: [free([5000, 0], [5000, 6000])] }));
    for (const [offsetMm, rest] of [
      [200, 5.5],
      [-500, 6.2],
    ] as const) {
      const s = segments().find((x) => x.wallId);
      run(
        saveFoundationSegment({
          stripId: stripId(),
          ...(s ? { id: s.id } : { wallId: a! }),
          offsetMm,
        }),
      );
      expect(takeoff().concreteM3).toBeCloseTo((10 + rest) * 0.6 * 0.5, 9);
    }
  });
  it('dvojí pas na části stěny se počítá jednou', () => {
    const [w] = wall([
      [0, 0],
      [8000, 0],
    ]);
    run(saveFoundationStrip({ ...type, wallIds: [w!] }));
    run(saveFoundationSegment({ stripId: stripId(), wallId: w!, toMm: 5000 }));
    run(saveFoundationSegment({ stripId: stripId(), wallId: w!, fromMm: 3000 }));
    expect(codes()).toEqual(['duplicate']);
    expect(takeoff().runs).toHaveLength(2);
    expect(takeoff().lengthM).toBeCloseTo(8, 9);
    expect(takeoff().concreteM3).toBeCloseTo(2.4, 9);
  });
});

describe('etapy', () => {
  it('styk dvou etap se bední jen u dřívější, společné místo se ohlásí', () => {
    run(
      saveFoundationStrip({
        ...type,
        formwork: all,
        axes: [free([0, 0], [3000, 0]), free([3000, 0], [8000, 0])],
      }),
    );
    const base = takeoff().formworkM2!;
    patch(segments()[0]!.id, { stage: 1 });
    patch(segments()[1]!.id, { stage: 2 });
    expect(takeoff().formworkM2).toBeCloseTo(base + 0.3, 9);
    expect(codes()).toEqual([]);
    patch(segments()[1]!.id, { startExtMm: 1000 });
    const { issues } = foundationTakeoff(p);
    expect(issues).toMatchObject([{ code: 'overlap', volumeM3: expect.closeTo(0.3, 9) }]);
  });
});

describe('změny stěn', () => {
  const total = () => [takeoff().axisM, takeoff().concreteM3];
  const perimeter: Pt[] = [
    [0, 0],
    [8000, 0],
    [8000, 6000],
    [0, 6000],
  ];
  it('posun stěny posune navázané úseky, volný pas zůstane', () => {
    const walls = wall(perimeter, true);
    run(
      saveFoundationStrip({ ...type, wallIds: walls, axes: [free([20_000, 0], [20_000, 5000])] }),
    );
    const side = Object.values(p.walls).find(
      (w) => p.wallNodes[w.startNode]!.x === 0 && p.wallNodes[w.endNode]!.x === 0,
    )!;
    const top = Object.values(p.walls).find(
      (w) => p.wallNodes[w.startNode]!.y === 0 && p.wallNodes[w.endNode]!.y === 0,
    )!;
    run(splitFoundationSegment({ stripId: stripId(), wallId: top.id, atMm: 3000 }));
    const at = () => takeoff().runs.find((r) => r.wallId === top.id)!.b;
    const step = at();
    const fixed = segments().find((s) => s.axis);
    run(moveWall({ id: side.id, offsetMm: 1000 }));
    expect(Math.abs(p.wallNodes[side.startNode]!.x)).toBe(1000);
    // stupeň zůstal na místě, délka obvodu se změnila
    expect(at()).toEqual(step);
    expect(segments().find((s) => s.axis)).toEqual(fixed);
    expect(takeoff().axisM).toBeCloseTo(28 + 5 - (2 * p.wallNodes[side.startNode]!.x) / 1000, 9);
    expect(codes()).toEqual([]);
  });
  it('rozdělení a spojení stěny pas nezmění ani na obrácené stěně', () => {
    const [a, b] = wall([
      [0, 0],
      [3000, 0],
      [8000, 0],
    ]);
    const node = p.walls[a!]!.endNode;
    // druhá stěna v opačném směru
    p = {
      ...p,
      walls: {
        ...p.walls,
        [b!]: {
          ...p.walls[b!]!,
          startNode: p.walls[b!]!.endNode,
          endNode: p.walls[b!]!.startNode,
        },
      },
    };
    run(saveFoundationStrip({ ...type, wallIds: [a!] }));
    run(
      saveFoundationSegment({
        stripId: stripId(),
        wallId: b!,
        toMm: 4000,
        offsetMm: 100,
        startExtMm: 200,
        formwork: { ...all, left: false, end: false },
      }),
    );
    const before = total();
    const forms = takeoff().formworkM2;
    run(joinWalls({ nodeId: node }));
    expect(Object.keys(p.walls)).toEqual([a]);
    expect(total()).toEqual(before.map((v) => expect.closeTo(v!, 9)));
    expect(takeoff().formworkM2).toBeCloseTo(forms!, 9);
    expect(segments()).toMatchObject([
      { fromMm: 4000, toMm: null, offsetMm: -100, endExtMm: 200, startExtMm: 0 },
      { fromMm: 0, toMm: 3000 },
    ]);
    run(splitWall({ id: a!, t: 0.75 }));
    expect(total()).toEqual(before.map((v) => expect.closeTo(v!, 9)));
    expect(codes()).toEqual([]);
  });
  it('pas podle typu zůstane pod oběma částmi rozdělené stěny', () => {
    const [w] = wall([
      [0, 0],
      [8000, 0],
    ]);
    run(saveFoundationStrip({ ...type, wallIds: [w!] }));
    run(splitWall({ id: w!, t: 0.5 }));
    expect(p.foundation!.strips[0]!.wallIds).toHaveLength(2);
    expect(takeoff().lengthM).toBeCloseTo(8, 9);
    run(joinWalls({ nodeId: p.walls[w!]!.endNode }));
    expect(p.foundation!.strips[0]).toMatchObject({ wallIds: [w], segments: [] });
  });
  it('smazaná stěna, úsek mimo stěnu a vědomě vynechaná stěna', () => {
    const [a, b, c] = wall([
      [0, 0],
      [4000, 0],
      [4000, 4000],
      [0, 4000],
    ]);
    run(saveFoundationStrip({ ...type, wallIds: [a!, b!] }));
    run(saveFoundationSegment({ stripId: stripId(), wallId: b!, fromMm: 5000 }));
    run(removeWall({ id: a! }));
    expect(foundationTakeoff(p).issues).toMatchObject([
      { code: 'lostWall', wallIds: [a] },
      { code: 'zeroLength', runId: segments()[0]!.id },
      { code: 'uncovered', wallIds: [c] },
    ]);
    run(cleanFoundationStrip({ id: stripId() }));
    run(setFoundation({ skippedWallIds: [c!] }));
    expect(codes()).toEqual(['zeroLength']);
    run(removeFoundationStrip({ id: stripId() }));
    expect(p.foundation).toMatchObject({ skippedWallIds: [c] });
    run(setFoundation({ skippedWallIds: [] }));
    expect(p.foundation).toBeUndefined();
  });
});

it('kreslená osa se chytá konců, průsečíku, osy a pravého úhlu', () => {
  wall([
    [0, 0],
    [8000, 0],
  ]);
  run(saveFoundationStrip({ ...type, axes: [free([3000, 2000], [3000, 6000])] }));
  const plan = foundationPlan(p);
  expect(plan.runs).toMatchObject([{ a: { x: 3000, y: 2000 }, b: { x: 3000, y: 6000 } }]);
  const snap = (x: number, y: number, from: Pt | null = null) =>
    snapFoundationPoint(plan, p.floorOrder[0]!, { x, y }, from && { x: from[0], y: from[1] }, 100);
  expect(snap(7950, 40)).toEqual({ x: 8000, y: 0 });
  expect(snap(3040, 1960)).toEqual({ x: 3000, y: 2000 });
  expect(snap(5043, 60)).toEqual({ x: 5043, y: 0 });
  expect(snap(5043, 60, [5000, 4000])).toEqual({ x: 5000, y: 0 });
  expect(snap(6004, 4030, [5000, 4000])).toEqual({ x: 6000, y: 4000 });
  expect(snap(6004, 4996)).toEqual({ x: 6000, y: 5000 });
});
