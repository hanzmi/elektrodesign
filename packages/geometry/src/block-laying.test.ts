import {
  type BlockLaying,
  type Command,
  type Project,
  addBlockWalls,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveBlockType,
  saveBlockWalls,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { type BlockLayout, blockLayout } from './block-laying';
import { foundationTakeoff } from './foundation';
import { areaM2 } from './polygon';
import { regionAreaM2 } from './region';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const normal = {
  kind: 'normal' as const,
  code: '',
  lengthMm: 500,
  cavities: null,
  groovesL: null,
  fill: null,
  perPallet: null,
  stock: 0,
};
const HALVES: BlockLaying = {
  cuts: 'marked',
  cutAtMm: [250],
  minCutMm: null,
  kerfMm: 0,
  bondMm: 250,
};
const ANY: BlockLaying = { cuts: 'any', cutAtMm: [], minCutMm: 100, kerfMm: 3, bondMm: 100 };
const type = (c: object = {}) => {
  run(
    saveBlockType({
      name: 'T',
      heightMm: 250,
      widthMm: 250,
      pieces: [normal],
      laying: HALVES,
      ...c,
    }),
  );
  return p.foundation!.blockTypes.at(-1)!.id;
};
type XY = [number, number];
const own = (a: XY, b: XY, baseMm = -800) => ({
  kind: 'own' as const,
  floorId: p.floorOrder[0]!,
  a: { x: a[0], y: a[1] },
  b: { x: b[0], y: b[1] },
  baseMm,
});
const wall = (i: number) => p.foundation!.blockWalls[i]!.id;
const codes = (l: BlockLayout) => [...new Set(l.issues.map((x) => x.code))].sort();
/** Nezávislá kontrola: kusy se nepřekrývají a mimo ohlášené mezery vyplní celý půdorys řady. */
const check = (l: BlockLayout, joints = 0) => {
  const shapes = foundationTakeoff(p).blockWalls;
  for (const z0 of new Set(l.pieces.map((x) => x.z0))) {
    const row = l.pieces.filter((x) => x.z0 === z0).map((x) => x.polygon);
    const sum = row.reduce((s, x) => s + areaM2(x), 0);
    expect(regionAreaM2(row, (v) => v.includes(true))).toBeCloseTo(sum, 6);
    if (joints) continue;
    const base = shapes
      .filter((x) => x.firstMm <= z0 + 1 && x.topMm > z0 + 1)
      .flatMap((x) => x.polygons);
    const missing = regionAreaM2([...row, ...base], (v) => v.indexOf(true) >= row.length);
    const gaps = l.issues
      .filter((x) => x.code === 'gap')
      .filter((x) => l.pieces.find((y) => y.wallId === x.wallId && y.row === x.row)?.z0 === z0)
      .reduce((s, x) => s + x.mm! * 0.25e-3, 0);
    expect(missing).toBeCloseTo(gaps, 5);
  }
  // z jedné tvárnice nejvýš dva díly a dohromady s prořezem nejsou delší než ona
  for (const s of l.sources) {
    const cuts = s.pieces.map((id) => l.pieces.find((x) => x.id === id)!);
    const kerf = p.foundation!.blockTypes.find((t) => t.id === s.typeId)!.laying.kerfMm ?? 0;
    expect(cuts.reduce((n, x) => n + x.lengthMm, 0) + kerf * (cuts.length - 1)).toBeLessThanOrEqual(
      500.01,
    );
  }
  const used = l.sources.flatMap((s) => s.pieces);
  expect(new Set(used).size).toBe(used.length);
  expect(used.length).toBe(l.pieces.filter((x) => x.cut).length);
};

beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
});

describe('přímý běh', () => {
  it('10 m, dvě řady: 20 celých, 19 celých a dvě poloviny z jednoho kusu', () => {
    run(addBlockWalls({ typeId: type(), rows: 2, places: [own([0, 0], [10_000, 0])] }));
    const l = blockLayout(p);
    expect(l.issues).toEqual([]);
    expect(l.missing).toEqual([]);
    expect(l.pieces).toHaveLength(41);
    const rows = [0, 1].map((c) => l.pieces.filter((x) => x.course === c));
    expect(
      rows.map((r) => [r.filter((x) => !x.cut).length, r.filter((x) => x.cut).length]),
    ).toEqual([
      [20, 0],
      [19, 2],
    ]);
    expect(l.products).toEqual([expect.objectContaining({ full: 39, cuts: 2, bought: 40 })]);
    expect(l.sources).toEqual([expect.objectContaining({ leftMm: 0 })]);
    check(l);
  });

  it('s prořezem 3 mm dvě poloviny z jednoho kusu nevyjdou', () => {
    run(
      addBlockWalls({
        typeId: type({ laying: { ...HALVES, kerfMm: 3 } }),
        rows: 2,
        places: [own([0, 0], [10_000, 0])],
      }),
    );
    const l = blockLayout(p);
    expect(l.issues).toEqual([]);
    expect(l.products[0]).toMatchObject({ full: 39, cuts: 2, bought: 41 });
    check(l);
  });

  it('bez povoleného řezu nepoloží neexistující dořez, ale ukáže konflikt', () => {
    run(
      addBlockWalls({
        typeId: type({ laying: { ...HALVES, cuts: null, kerfMm: null } }),
        rows: 2,
        places: [own([0, 0], [10_200, 0])],
      }),
    );
    const l = blockLayout(p);
    expect(l.pieces.every((x) => !x.cut)).toBe(true);
    expect(l.issues.filter((x) => x.code === 'gap').map((x) => x.mm)).toEqual([200, 200]);
    expect(l.missing[0]!.fields).toEqual(['cuts', 'kerfMm']);
    check(l);
  });

  it('počítá se styčnou spárou a krátký zbytek rozdělí na dva dořezy', () => {
    run(
      addBlockWalls({
        typeId: type({ headJointMm: 10, laying: ANY }),
        rows: 3,
        places: [own([0, 0], [5130, 0])],
      }),
    );
    const l = blockLayout(p);
    expect(l.issues).toEqual([]);
    for (const c of [0, 1, 2]) {
      const row = l.pieces.filter((x) => x.course === c);
      expect(row.reduce((s, x) => s + x.lengthMm, 0) + (row.length - 1) * 10).toBeCloseTo(5130, 3);
      expect(Math.min(...row.map((x) => x.lengthMm))).toBeGreaterThanOrEqual(100);
    }
    check(l, 10);
  });

  it('vyráběný poloviční kus má přednost před řezem', () => {
    run(
      addBlockWalls({
        typeId: type({
          pieces: [normal, { ...normal, kind: 'half', lengthMm: 250 }],
          laying: { ...HALVES, cuts: 'none' },
        }),
        rows: 2,
        places: [own([0, 0], [10_000, 0])],
      }),
    );
    const l = blockLayout(p);
    expect(l.issues).toEqual([]);
    expect(l.products.map((x) => [x.kind, x.bought])).toEqual([
      ['normal', 39],
      ['half', 2],
    ]);
  });
});

describe('styky', () => {
  it('L: rohy se střídají a nic se nepřekrývá', () => {
    run(
      addBlockWalls({
        typeId: type(),
        rows: 4,
        places: [
          own([125, 125], [4875, 125]),
          own([4875, 125], [4875, 3875]),
          own([4875, 3875], [125, 3875]),
          own([125, 3875], [125, 125]),
        ],
      }),
    );
    const l = blockLayout(p);
    expect(l.lines).toHaveLength(4);
    expect(codes(l)).toEqual([]);
    check(l);
    const reach = [0, 1].map((c) =>
      Math.min(
        ...l.pieces.filter((x) => x.course === c && x.wallId === wall(0)).map((x) => x.atMm),
      ),
    );
    expect(reach.sort((a, b) => a - b)).toEqual([-125, 125]);
  });

  it('T a X s různou šířkou', () => {
    const wide = type({ laying: ANY });
    const slim = type({ widthMm: 200, laying: ANY });
    run(addBlockWalls({ typeId: wide, rows: 3, places: [own([0, 0], [8000, 0])] }));
    run(
      addBlockWalls({
        typeId: slim,
        rows: 3,
        places: [own([3000, 0], [3000, 3000]), own([6000, -2000], [6000, 2000])],
      }),
    );
    const l = blockLayout(p);
    expect(l.lines).toHaveLength(3);
    expect(codes(l).filter((x) => x !== 'bond')).toEqual([]);
    // T se provazuje: v jedné řadě prochází příčka až k líci
    const t = [0, 1].map((c) =>
      Math.min(
        ...l.pieces.filter((x) => x.course === c && x.wallId === wall(1)).map((x) => x.atMm),
      ),
    );
    expect(t.sort((a, b) => a - b)).toEqual([-125, 125]);
    check(l, 1);
    // na tupo průběžnou stěnu nepřeruší
    run(saveBlockWalls({ ids: [wall(1)], startJoin: 'butt' }));
    const butt = blockLayout(p);
    expect(butt.pieces.filter((x) => x.wallId === wall(1)).every((x) => x.atMm >= 125 - 1e-6)).toBe(
      true,
    );
    check(butt, 1);
  });

  it('navazující úseky jsou jeden běh a schod drží vazbu', () => {
    const id = type();
    run(addBlockWalls({ typeId: id, rows: 2, places: [own([0, 0], [5000, 0])] }));
    run(addBlockWalls({ typeId: id, rows: 3, places: [own([10_000, 0], [5000, 0], -1050)] }));
    const l = blockLayout(p);
    expect(l.lines).toHaveLength(1);
    expect(l.lines[0]!.wallIds).toEqual([wall(0), wall(1)]);
    expect(codes(l)).toEqual([]);
    check(l);
    // spodní řada stojí jen pod druhým úsekem
    expect(l.pieces.filter((x) => x.course === 0).every((x) => x.wallId === wall(1))).toBe(true);
    // poloha se měří od začátku úseku, i když vede proti běhu
    expect(Math.min(...l.pieces.filter((x) => x.wallId === wall(1)).map((x) => x.atMm))).toBe(0);
  });

  it('nesouhlasné výšky a šikmý roh ohlásí a nepřekryje', () => {
    const id = type({ laying: ANY });
    run(
      addBlockWalls({
        typeId: id,
        rows: 2,
        places: [own([0, 0], [4000, 0]), own([4000, 0], [6000, 2000])],
      }),
    );
    let l = blockLayout(p);
    expect(codes(l)).toContain('angle');
    check(l, 1);
    run(addBlockWalls({ typeId: id, rows: 2, places: [own([0, 0], [0, 3000], -700)] }));
    l = blockLayout(p);
    expect(codes(l)).toContain('mismatch');
    for (const x of l.pieces)
      for (const y of l.pieces)
        if (x.id < y.id && x.z0 < y.z1 && y.z0 < x.z1)
          expect(regionAreaM2([x.polygon, y.polygon], (v) => v.every(Boolean))).toBeLessThan(1e-6);
  });
});

describe('otvory a ruční zásahy', () => {
  const opening = (fromMm: number, toMm: number, bottomMm: number, topMm: number) => ({
    name: '',
    fromMm,
    toMm,
    bottomMm,
    topMm,
  });
  it('otvor přes dvě řady je vynechá, malý prostup jen označí kus', () => {
    run(
      addBlockWalls({
        typeId: type(),
        rows: 4,
        places: [own([0, 0], [6000, 0])],
        openings: [opening(2000, 3000, -550, -50), opening(4100, 4200, -750, -650)],
      }),
    );
    const l = blockLayout(p);
    expect(codes(l)).toEqual(['opening']);
    const over = (c: number) =>
      l.pieces.filter((x) => x.course === c && x.x0 < 3000 && x.x1 > 2000).length;
    expect([over(0) > 0, over(1), over(2), over(3) > 0]).toEqual([true, 0, 0, true]);
    expect(l.pieces.filter((x) => x.detail)).toHaveLength(1);
  });

  it('zamčený roh a kus zůstanou, přepočítají se jen volná místa', () => {
    run(
      addBlockWalls({
        typeId: type({ laying: { ...ANY, kerfMm: 0 } }),
        rows: 2,
        places: [own([0, 0], [5000, 0])],
        fixed: [
          { row: 1, atMm: 0, lengthMm: 300, kind: 'normal', code: '' },
          { row: 2, atMm: 2000, lengthMm: 500, kind: 'normal', code: '' },
        ],
      }),
    );
    const l = blockLayout(p);
    expect(codes(l)).toEqual([]);
    expect(l.pieces.filter((x) => x.fixed).map((x) => [x.row, x.atMm, x.lengthMm])).toEqual([
      [1, 0, 300],
      [2, 2000, 500],
    ]);
    check(l);
    // kus mimo stěnu a překryv dvou zamčených se přizná
    run(
      saveBlockWalls({
        ids: [wall(0)],
        fixed: [
          { row: 1, atMm: -200, lengthMm: 500, kind: 'normal', code: '' },
          { row: 2, atMm: 2000, lengthMm: 500, kind: 'normal', code: '' },
          { row: 2, atMm: 2400, lengthMm: 500, kind: 'normal', code: '' },
        ],
      }),
    );
    expect(
      blockLayout(p)
        .issues.filter((x) => x.code === 'fixed')
        .map((x) => [x.row, x.mm]),
    ).toEqual([
      [1, 200],
      [2, 100],
    ]);
  });

  it('ručně zvolený první kus posune celou řadu', () => {
    run(
      addBlockWalls({
        typeId: type(),
        rows: 1,
        places: [own([0, 0], [5000, 0])],
        starts: [{ row: 1, lengthMm: 250 }],
      }),
    );
    const l = blockLayout(p);
    expect(l.pieces[0]!.lengthMm).toBe(250);
    expect(l.pieces).toHaveLength(11);
    check(l);
  });

  it('zbytky se sdílejí jen v jedné etapě', () => {
    const id = type();
    run(addBlockWalls({ typeId: id, rows: 1, stage: 1, places: [own([0, 0], [1250, 0])] }));
    run(addBlockWalls({ typeId: id, rows: 1, stage: 2, places: [own([0, 3000], [1250, 3000])] }));
    expect(blockLayout(p).products[0]).toMatchObject({ full: 4, cuts: 2, bought: 6 });
    run(saveBlockWalls({ ids: [wall(1)], stage: 1 }));
    expect(blockLayout(p).products[0]).toMatchObject({ full: 4, cuts: 2, bought: 5 });
  });
});
