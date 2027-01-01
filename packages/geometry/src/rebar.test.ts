import {
  type BarGroup,
  type BarPlacing,
  type Command,
  type Id,
  type Project,
  addBlockWalls,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  removeBarType,
  removeBars,
  saveBarType,
  saveBars,
  saveBlockType,
  saveBlockWalls,
  saveFoundationStrip,
  setFoundation,
  saveFoundationFeature,
  joinFoundationSegments,
  splitFoundationSegment,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { foundationTakeoff } from './foundation';
import { barLength, blockRebarKg, foundationRebar, splitBar, zonePositions } from './rebar';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const f = () => p.foundation!;
const result = () => foundationRebar(p);
const codes = () => result().issues.map((x) => x.code);
const item = (mark: string) => result().items.find((x) => x.group.mark === mark)!;
const wall = (x0: number, y0: number, x1: number, y1: number) => {
  run(
    addBlockWalls({
      typeId: f().blockTypes[0]!.id,
      rows: 2,
      places: [
        {
          kind: 'own',
          floorId: p.floorOrder[0]!,
          baseMm: -800,
          a: { x: x0, y: y0 },
          b: { x: x1, y: y1 },
        },
      ],
    }),
  );
  return f().blockWalls.at(-1)!.id;
};
const straight = (mm: number): NonNullable<BarGroup['shape']> => ({
  kind: 'straight',
  developedMm: mm,
  legsMm: [],
  ref: 'sum',
  radiusMm: null,
  bends: 0,
  hooksMm: 0,
});
const along = (c: Partial<Extract<BarPlacing, { kind: 'along' }>> = {}): BarPlacing => ({
  kind: 'along',
  levels: [],
  rows: [{ row: 1, count: 2 }],
  startAddMm: 0,
  endAddMm: 0,
  lapZones: null,
  staggerMm: null,
  ...c,
});
const bars = (mark: string, wallIds: Id[], c: Partial<BarGroup>) =>
  run(
    saveBars({
      mark,
      typeId: f().barTypes[0]!.id,
      targets: wallIds.map((wallId) => ({ kind: 'blocks', wallId })),
      placing: along(),
      ...c,
    }),
  );
const steel = (c: Parameters<typeof saveBarType>[0]) =>
  run(saveBarType({ ...c, id: f().barTypes[0]!.id }));

beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  run(saveBarType({ name: 'B500B', diameterMm: 10, kgPerM: 0.617, lengthsMm: [6000] }));
  run(
    saveBlockType({
      name: 'T25',
      heightMm: 250,
      widthMm: 250,
      pieces: [
        {
          kind: 'normal',
          code: '',
          lengthMm: 500,
          cavities: [
            { atMm: 40, lengthMm: 180, widthMm: 150 },
            { atMm: 280, lengthMm: 180, widthMm: 150 },
          ],
          groovesL: null,
          fill: null,
          perPallet: null,
          stock: 0,
        },
      ],
      laying: { cuts: 'any', cutAtMm: [], minCutMm: null, kerfMm: 0, bondMm: 250 },
    }),
  );
});

describe('výztuž podle prutů', () => {
  it('13 svislých po 1,4 m a dvě řady po dvou prutech 6 m dají 42,2 m a 26,0374 kg', () => {
    const w = wall(0, 0, 6000, 0);
    bars('1', [w], {
      placing: {
        kind: 'across',
        perPosition: 1,
        rule: { kind: 'spacing', firstMm: 0, lastMm: 0, spacingMm: 500 },
      },
      shape: straight(1400),
    });
    bars('2', [w], {
      placing: along({
        rows: [
          { row: 1, count: 2 },
          { row: 2, count: 2 },
        ],
      }),
    });
    expect(item('1')).toMatchObject({ positions: 13, pieces: [{ mm: 1400, count: 13 }] });
    expect(item('1').metres).toBeCloseTo(18.2);
    expect(item('2').metres).toBeCloseTo(24);
    expect(item('1').metres + item('2').metres).toBeCloseTo(42.2);
    expect(item('1').kg! + item('2').kg!).toBeCloseTo(26.0374);
    // 13 kusů po 4 z tyče a 4 celé tyče
    expect(result().cuts).toMatchObject([{ stockMm: 6000, plan: { units: 8 } }]);
    // bez hmotnosti na metr zůstanou metry
    steel({ kgPerM: null });
    expect(item('1')).toMatchObject({ kg: null });
    expect(item('1').metres).toBeCloseTo(18.2);
  });

  it('průběžných 9 m ze dvou kusů s jedním přesahem 0,5 m je 9,5 m', () => {
    const w = wall(0, 0, 9000, 0);
    bars('1', [w], { placing: along({ rows: [{ row: 1, count: 1 }] }) });
    // bez schváleného přesahu se prut sám nenastaví
    expect(codes()).toEqual(['lapMissing']);
    expect(item('1').metres).toBe(9);
    steel({ lapMm: 500 });
    expect(codes()).toEqual([]);
    expect(item('1')).toMatchObject({
      laps: 1,
      pieces: [
        { mm: 6000, count: 1 },
        { mm: 3500, count: 1 },
      ],
    });
    expect(item('1').metres).toBe(9.5);
  });

  it('styk mimo povolené místo, krátký díl a posun sousedních styků se hlásí', () => {
    const w = wall(0, 0, 9000, 0);
    steel({ lapMm: 500 });
    bars('1', [w], { placing: along({ lapZones: [{ fromMm: 4000, toMm: 5000 }] }) });
    expect(codes()).toEqual([]);
    expect(item('1').pieces).toEqual([
      { mm: 5000, count: 2 },
      { mm: 4500, count: 2 },
    ]);
    const id = f().bars[0]!.id;
    run(saveBars({ id, placing: along({ lapZones: [{ fromMm: 7000, toMm: 8000 }] }) }));
    expect(codes()).toEqual(['lapPlace']);
    run(saveBars({ id, placing: along({ staggerMm: 1000 }) }));
    expect(codes()).toEqual([]);
    expect(item('1').pieces).toEqual([
      { mm: 6000, count: 1 },
      { mm: 5000, count: 1 },
      { mm: 4500, count: 1 },
      { mm: 3500, count: 1 },
    ]);
    run(
      saveBars({
        id,
        placing: along({ staggerMm: 1000, lapZones: [{ fromMm: 5000, toMm: 6000 }] }),
      }),
    );
    expect(codes()).toEqual(['lapPlace']);
    run(saveBars({ id, placing: along({ staggerMm: 5800 }) }));
    expect(codes()).toEqual(['stagger']);
  });

  it('chybějící ukončení se hlásí a délka se nedomýšlí', () => {
    const w = wall(0, 0, 5000, 0);
    bars('1', [w], { placing: along({ startAddMm: null }) });
    expect(codes()).toEqual(['anchorage']);
    run(saveBars({ id: f().bars[0]!.id, placing: along({ startAddMm: 300, endAddMm: -50 }) }));
    expect(codes()).toEqual([]);
    expect(item('1').pieces).toEqual([{ mm: 5250, count: 2 }]);
  });

  it('dvě zóny se společnou hranicí mají na hranici jednu polohu', () => {
    const zones = [
      { fromMm: 0, toMm: 1000, spacingMm: 250 },
      { fromMm: 1000, toMm: 3000, spacingMm: 500 },
    ];
    expect(zonePositions(zones)).toEqual([0, 250, 500, 750, 1000, 1500, 2000, 2500, 3000]);
    const w = wall(0, 0, 2500, 0);
    bars('1', [w], {
      placing: { kind: 'across', perPosition: 1, rule: { kind: 'zones', zones } },
      shape: straight(900),
    });
    expect(item('1').positions).toBe(8);
    expect(result().issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'outside', n: 1 })]),
    );
  });

  it('společný roh dvou stěn je jednou, navazující úseky jsou jeden běh', () => {
    const a = wall(0, 0, 3000, 0);
    const b = wall(3000, 0, 5500, 0);
    const c = wall(5500, 0, 5500, 4000);
    bars('R', [a, b, c], {
      placing: { kind: 'corner', perCorner: 4 },
      shape: { ...straight(0), kind: 'l', developedMm: null, legsMm: [600, 600], bends: 1 },
    });
    expect(item('R')).toMatchObject({ positions: 1, pieces: [{ mm: 1200, count: 4 }] });
    expect(item('R').points).toEqual([{ floorId: p.floorOrder[0], x: 5500, y: 0 }]);
    // svislý prut ve společném rohu se nepočítá dvakrát
    bars('S', [a, b, c], {
      placing: {
        kind: 'across',
        perPosition: 1,
        rule: { kind: 'spacing', firstMm: 0, lastMm: 0, spacingMm: 500 },
      },
      shape: straight(900),
    });
    expect(item('S').positions).toBe(12 + 9 - 1);
    bars('P', [a, b], {});
    expect(item('P').pieces).toEqual([{ mm: 5500, count: 2 }]);
    run(saveBars({ id: f().bars[0]!.id, targets: [{ kind: 'blocks', wallId: a }] }));
    expect(codes()).toContain('noCorner');
  });

  it('otočený nesymetrický kus posune dutiny na druhou stranu', () => {
    const w = wall(0, 0, 500, 0);
    const [type] = f().blockTypes;
    const cavities = [{ atMm: 50, lengthMm: 100, widthMm: 150 }];
    run(saveBlockType({ id: type!.id, pieces: type!.pieces.map((x) => ({ ...x, cavities })) }));
    bars('O', [w], {
      placing: { kind: 'across', perPosition: 1, rule: { kind: 'cavities', every: 1 } },
      shape: straight(900),
    });
    expect(item('O').allowed).toEqual([100]);
    const rows = f().blockWalls[0]!.rows;
    const turned = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        ...{ row: i + 1, atMm: 0, lengthMm: 500, kind: 'normal' as const, code: '', turned: true },
      }));
    run(saveBlockWalls({ ids: [w], fixed: turned(rows) }));
    expect(item('O').allowed).toEqual([400]);
    // jen jedna otočená řada: společná dutina nezbude
    if (rows > 1) {
      run(saveBlockWalls({ ids: [w], fixed: turned(1) }));
      expect(item('O').allowed).toEqual([]);
    }
  });

  it('svislé pruty jdou jen dutinami společnými všem řadám', () => {
    const w = wall(0, 0, 3000, 0);
    const place = (rule: Extract<BarPlacing, { kind: 'across' }>['rule']): BarPlacing => ({
      kind: 'across',
      perPosition: 1,
      rule,
    });
    bars('1', [w], { placing: place({ kind: 'cavities', every: 1 }), shape: straight(900) });
    expect(item('1').positions).toBe(12);
    expect(item('1').allowed).toHaveLength(12);
    const id = f().bars[0]!.id;
    run(saveBars({ id, placing: place({ kind: 'cavities', every: 4 }) }));
    expect(item('1').positions).toBe(3);
    // 250 je stojina mezi dutinami
    run(saveBars({ id, placing: place({ kind: 'manual', atMm: [130, 250] }) }));
    expect(result().issues).toEqual([{ code: 'cavity', groupId: id, n: 1 }]);
    expect(item('1').moved).toEqual([130, 375]);
    run(saveBars({ id, placing: place({ kind: 'manual', atMm: [130, 375] }) }));
    expect(item('1').moved).toBeNull();
    run(
      saveBlockWalls({
        ids: [w],
        openings: [{ name: 'KG', fromMm: 100, toMm: 200, bottomMm: 0, topMm: 200 }],
      }),
    );
    expect(codes()).toContain('opening');
    run(
      saveBlockType({
        id: f().blockTypes[0]!.id,
        pieces: [{ ...f().blockTypes[0]!.pieces[0]!, cavities: null }],
      }),
    );
    run(saveBars({ id, placing: place({ kind: 'cavities', every: 1 }) }));
    expect(codes()).toEqual(['cavityData']);
  });

  it('odhad kg/m se s pruty nesčítá', () => {
    const [a, b] = [wall(0, 0, 3000, 0), wall(0, 5000, 3000, 5000)];
    run(saveBlockWalls({ ids: [a, b], rebarKgPerM: 2 }));
    bars('1', [a], {});
    expect([...blockRebarKg(p)]).toEqual([[b, 6]]);
  });

  it('výztuž zůstane na pasu i po rozdělení a spojení úseku', () => {
    const at = { floorId: p.floorOrder[0]!, a: { x: 0, y: 0 }, b: { x: 5000, y: 0 } };
    run(saveFoundationStrip({ name: 'Pas', widthMm: 500, heightMm: 500, axes: [at] }));
    const strip = () => f().strips[0]!;
    const stripId = strip().id;
    const { id: runId } = strip().segments[0]!;
    bars('1', [], {
      targets: [{ kind: 'strip', stripId, runId }],
      placing: along({ rows: [], levels: [{ fromBottomMm: 50, count: 2 }] }),
    });
    run(splitFoundationSegment({ stripId, id: runId, atMm: 2000 }));
    expect(strip().segments).toHaveLength(2);
    expect(f().bars[0]!.targets).toHaveLength(2);
    expect(item('1').pieces).toEqual([{ mm: 5000, count: 2 }]);
    const [a, b] = strip().segments;
    run(joinFoundationSegments({ stripId, ids: [a!.id, b!.id] }));
    expect(f().bars[0]!.targets).toHaveLength(1);
    expect(item('1').pieces).toEqual([{ mm: 5000, count: 2 }]);
    expect(codes()).toEqual([]);
  });

  it('nezadané polohy a tvar se hlásí, nic se nedomýšlí', () => {
    const w = wall(0, 0, 3000, 0);
    bars('1', [w], {
      placing: {
        kind: 'across',
        perPosition: 1,
        rule: { kind: 'spacing', firstMm: null, lastMm: null, spacingMm: null },
      },
      shape: { ...straight(1), developedMm: null },
    });
    expect(codes()).toEqual(['positions', 'shape']);
    expect(item('1')).toMatchObject({ positions: 0, metres: 0, pieces: [] });
  });

  it('značka je jen jednou a používaná ocel nejde smazat', () => {
    const w = wall(0, 0, 3000, 0);
    bars('1', [w], {});
    expect(() => bars('1', [w], {})).toThrow(/Značka/);
    const type = f().barTypes[0]!.id;
    expect(() => run(removeBarType({ id: type }))).toThrow(/používá/);
    run(removeBars({ id: f().bars[0]!.id }));
    run(removeBarType({ id: type }));
    expect(f().barTypes).toEqual([]);
  });
});

describe('rozvin', () => {
  const l = { ...straight(0)!, developedMm: null, legsMm: [500, 500], bends: 1, radiusMm: 20 };
  it('schválený rozvin se nemění, kóty k lícům odečtou oblouk', () => {
    expect(barLength({ ...l, developedMm: 1000, hooksMm: 100 }, 10)).toBe(1000);
    expect(barLength({ ...l, hooksMm: 100 }, 10)).toBe(1100);
    // 1000 − 2·(20 + 10) + π/2 · 25
    expect(barLength({ ...l, ref: 'outer' }, 10)).toBeCloseTo(1000 - 60 + 39.27, 1);
    expect(barLength({ ...l, ref: 'axis' }, 10)).toBeCloseTo(1000 - 50 + 39.27, 1);
    expect(barLength({ ...l, ref: 'outer', radiusMm: null }, 10)).toBeNull();
    expect(barLength({ ...l, legsMm: [] }, 10)).toBeNull();
  });
  it('poslední díl nesmí vyjít kratší než dovolené minimum', () => {
    const rule = { stockMm: 6000, lapMm: 500, minPieceMm: 1000, zones: null };
    expect(splitBar(6100, rule)).toEqual({
      pieces: [
        { from: 0, to: 5600 },
        { from: 5100, to: 6100 },
      ],
      issues: [],
    });
  });
});

it('svislý dosah podle místního zesílení, otvoru a kapsy bez změny nářezu', () => {
  const id = wall(0, 0, 3000, 0);
  run(
    setFoundation({
      outline: {
        kind: 'own',
        polygons: [
          [
            { x: -100, y: -500 },
            { x: 2800, y: -500 },
            { x: 2800, y: 500 },
            { x: -100, y: 500 },
          ],
        ],
      },
      slab: { thicknessMm: 150, overhangMm: 0, concrete: '', mesh: '', meshLayers: 1 },
    }),
  );
  const { z0 } = foundationTakeoff(p).slab!;
  bars('V', [id], {
    placing: {
      kind: 'across',
      perPosition: 1,
      rule: { kind: 'spacing', firstMm: 0, lastMm: 0, spacingMm: 1000 },
    },
    shape: straight(800),
  });
  const group = item('V').group.id;
  expect(item('V').vertical).toBeNull();
  const original = item('V').pieces;
  run(saveBars({ id: group, verticalStartMm: z0 - 700 }));
  expect(item('V').vertical).toMatchObject({
    endMm: z0 + 100,
    zones: [
      { positions: 3, wallDeltaMm: z0 + 400, insideMm: 100 },
      { slab: 'outside', insideMm: null },
    ],
  });
  for (const [x, kind] of [
    [0, 'thickening'],
    [1000, 'opening'],
    [2000, 'pocket'],
  ] as const) {
    run(
      saveFoundationFeature({
        kind,
        shape: { kind: 'rect', x, y: 0, widthMm: 300, lengthMm: 300, rotationDeg: 0 },
        ...(kind === 'opening' ? {} : { depthMm: 80 }),
      }),
    );
  }
  expect(item('V').vertical!.zones).toMatchObject([
    { insideMm: 180 },
    { slab: 'opening', insideMm: null },
    { insideMm: 70, aboveMm: 30 },
    { slab: 'outside' },
  ]);
  run(saveBars({ id: group, verticalStartMm: z0 - 900 }));
  expect(item('V').vertical!.zones[0]).toMatchObject({ gapMm: 20, insideMm: 0 });
  expect(item('V').pieces).toEqual(original);
  run(saveBars({ id: group, shape: { ...straight(800), kind: 'l' } }));
  expect(item('V').vertical).toBeNull();
});

it('svislé pruty: překryv přes hranici buňky, dotyk, oddělené výšky a neurčený svazek', () => {
  const id = wall(0, 0, 2000, 0);
  const place = (mark: string, at: number, start: number, perPosition = 1) =>
    bars(mark, [id], {
      verticalStartMm: start,
      shape: straight(500),
      placing: { kind: 'across', perPosition, rule: { kind: 'manual', atMm: [at] } },
    });
  place('A', 98, -700);
  place('B', 102, -300);
  place('C', 112, -300);
  place('D', 102, 200);
  place('E', 102, -300, 2);
  const model = result().verticalModel;
  expect(model.conflicts).toEqual([
    {
      a: item('A').group.id,
      b: item('B').group.id,
      count: 1,
      first: {
        floorId: p.floorOrder[0],
        x: 98,
        y: 0,
        z0: -300,
        z1: -200,
        axisDistanceMm: 4,
        requiredMm: 10,
      },
    },
  ]);
  expect(model.bars.map((x) => [x.mark, x.conflict])).toEqual([
    ['A', true],
    ['B', true],
    ['C', false],
    ['D', false],
  ]);
  expect(model.omitted).toEqual([item('E').group.id]);
  run(saveBars({ id: item('B').group.id, verticalStartMm: 700 }));
  expect(result().verticalModel.conflicts).toEqual([]);
});
