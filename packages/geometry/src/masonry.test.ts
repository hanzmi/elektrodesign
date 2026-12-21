import { masonryRun, segmentMasonry } from './masonry-run';
import { expect, it } from 'vitest';
import type { Id, Wall } from '@ed/core';
import { masonryPlan, masonryCorners } from './masonry';
const m = {
  name: 'Test',
  length: 600,
  height: 250,
  depth: 200,
  joint: 0,
  bed: 0,
  shift: 300,
  base: 0,
  top: 0,
  left: 0,
  right: 0,
  reverse: false,
};
const windowHole = {
  kind: 'window' as const,
  offsetMm: 600,
  widthMm: 400,
  sillMm: 125,
  heightMm: 250,
  swing: null,
};
it('střídá řady, respektuje spáry a dořez poslední řady', () => {
  const r = masonryPlan(1202, 450, [], { ...m, bed: 2, joint: 2 });
  expect(r.pieces.map((p) => [p.w, p.h])).toEqual([
    [600, 250],
    [600, 250],
    [300, 198],
    [600, 198],
    [298, 198],
  ]);
  expect(r.pieces.filter((p) => p.full)).toHaveLength(2);
});
it('výřezy okna nezapočítá dvakrát a oddělí samostatné díly', () => {
  const r = masonryPlan(1200, 500, [windowHole], m);
  expect(r.pieces.filter((p) => p.notches.length)).toHaveLength(3);
  expect(
    r.pieces.reduce((a, p) => a + p.w * p.h - p.notches.reduce((b, c) => b + c.w * c.h, 0), 0),
  ).toBe(500000);
  const d = masonryPlan(600, 250, [{ ...windowHole, offsetMm: 300, widthMm: 200, sillMm: 0 }], m);
  expect(d.pieces.map((p) => p.w)).toEqual([200, 200]);
});
it('zohlední pouzdro, okraje, výšku i směr', () => {
  const r = masonryPlan(
    1800,
    300,
    [{ ...windowHole, kind: 'pocketDoor', sillMm: 0, heightMm: 500 }],
    { ...m, left: 100, right: -50, base: 20, top: 30, reverse: true },
  );
  expect(r.width).toBe(1850);
  expect(r.rise).toBe(250);
  expect(r.pieces[0]?.x).toBe(1250);
  expect(r.pieces.reduce((n, p) => n + p.w, 0)).toBe(1050);
});
it('rozdělí tvárnici vodorovně a odmítne neplatné rozměry', () => {
  expect(
    masonryPlan(
      600,
      250,
      [{ ...windowHole, offsetMm: 300, widthMm: 600, sillMm: 50, heightMm: 100 }],
      m,
    ).pieces.map((p) => p.h),
  ).toEqual([50, 100]);
  expect(() => masonryPlan(600, 250, [], { ...m, length: 0 })).toThrow();
  expect(() => masonryPlan(600, 250000, [], m)).toThrow();
});
it('rozdělí roh jednou v každé řadě a zachová polohu otvoru', () => {
  const node = (id: string, x: number, y: number) => ({
    id: id as Id,
    x,
    y,
    origin: 'manual' as const,
    locked: false,
    floorId: 'f' as Id,
  });
  const a = node('a', 0, 0),
    b = node('b', 2000, 0),
    c = node('c', 0, 2000);
  const w: Wall = {
    ...a,
    id: 'w' as Id,
    type: 'partition',
    startNode: a.id,
    endNode: b.id,
    heightMm: 500,
    thicknessMm: 200,
    layers: [],
    reason: null,
    confidence: null,
    review: null,
  };
  const v: Wall = { ...w, id: 'v' as Id, startNode: c.id, endNode: a.id, thicknessMm: 300 };
  const project = { wallNodes: { a, b, c }, walls: { w, v } };
  const corners = masonryCorners(project, w, m);
  const plan = masonryPlan(2000, 500, [], m, corners);
  const other = masonryPlan(
    2000,
    500,
    [],
    { ...m, reverse: true, depth: 300 },
    masonryCorners(project, v, m),
  );
  for (const row of [1, 2]) {
    const sum = (p: typeof plan) =>
      p.pieces.filter((t) => t.row === row).reduce((s, t) => s + t.w, 0);
    expect(sum(plan)).toBe(row === 1 ? 2150 : 1850);
    expect(sum(other)).toBe(row === 1 ? 1900 : 2100);
  }
  expect(masonryPlan(2000, 500, [windowHole], m, corners).holes[0]?.x).toBe(550);
  expect(masonryCorners(project, w, { ...m, left: 50 }).left).toBeUndefined();
  expect(
    masonryCorners(
      { ...project, walls: { [w.id]: w, [v.id]: v, ['t' as Id]: { ...v, id: 't' as Id } } },
      w,
      m,
    ).left,
  ).toBeUndefined();
  c.x = 300;
  expect(masonryCorners(project, w, m).left).toBeUndefined();
});
it('složí 5500 mm z jedenácti celých kusů i mezi rohy a zachová převazbu', () => {
  const c = { half: 150, oddThrough: true };
  const config = { ...m, length: 500, shift: 250 };
  for (const reverse of [true, false]) {
    const plan = masonryPlan(
      5800,
      1000,
      [],
      { ...config, reverse, minBond: 100 },
      { left: c, right: c },
    );
    expect(plan.bond).toBe(200);
    for (const row of [2, 4]) {
      const blocks = plan.pieces.filter((p) => p.row === row);
      expect(blocks).toHaveLength(11);
      expect(blocks.every((p) => p.full)).toBe(true);
    }
    expect(plan.pieces.filter((p) => !p.full)).toHaveLength(2);
  }
  const fixed = masonryPlan(5800, 500, [], { ...config, minBond: 0 }, { left: c, right: c });
  expect(fixed.pieces.filter((p) => p.row === 2 && !p.full).map((p) => p.w)).toEqual([450, 50]);
  const strict = masonryPlan(5800, 500, [], { ...config, minBond: 250 }, { left: c, right: c });
  expect(strict.bond).toBe(250);
});
it('s otvorem sníží počet upravených dílů z 34 na 22', () => {
  const c = { half: 150, oddThrough: true };
  const config = { ...m, length: 500, shift: 250 };
  const hole = { ...windowHole, offsetMm: 1775, widthMm: 1750, sillMm: 1750, heightMm: 750 };
  const layout = (minBond: number) =>
    masonryPlan(5800, 2600, [hole], { ...config, minBond }, { left: c, right: c });
  expect(layout(0).pieces.filter((p) => !p.full)).toHaveLength(34);
  const optimized = layout(100);
  expect(optimized.holes).toEqual(layout(0).holes);
  expect(optimized.pieces.filter((p) => !p.full)).toHaveLength(22);
  expect(optimized.pieces.some((p) => p.w === 50)).toBe(false);
});
it('ponechá u obou rohů 500 mm a kontroluje spáry i u částečného otvoru', () => {
  const c = { half: 150, oddThrough: true };
  const hole = { ...windowHole, offsetMm: 1775, widthMm: 1750, sillMm: 1700, heightMm: 700 };
  for (const reverse of [false, true]) {
    const plan = masonryPlan(
      5800,
      2600,
      [hole],
      { ...m, length: 500, shift: 250, minBond: 100, reverse },
      { left: c, right: c },
    );
    expect(plan.cornerRows).toEqual([]);
    let previous: number[] = [];
    for (const [i, course] of plan.courses.entries()) {
      const row = plan.pieces.filter((p) => p.row === i + 1).sort((a, b) => a.x - b.x);
      expect(row[0]?.x).toBe(course.l);
      expect(row[0]?.w).toBe(500);
      expect(row.at(-1)?.w).toBe(500);
      expect(row.at(-1)?.x).toBe(6100 - course.r - 500);
      const joints = row
        .slice(1)
        .filter((p, j) => row[j]!.x + row[j]!.w === p.x)
        .map((p) => p.x);
      for (const x of joints) expect(previous.every((v) => Math.abs(x - v) >= 100)).toBe(true);
      previous = joints;
    }
  }
});
it('upozorní na krátkou řadu, kde by přesun poškodil protější roh', () => {
  const c = { half: 150, oddThrough: true };
  const plan = masonryPlan(
    300,
    250,
    [],
    { ...m, length: 500, shift: 250, minBond: 100 },
    { left: c, right: c },
  );
  expect(plan.cornerRows).toEqual([1]);
});
it('na obou ostěních přesune krátký díl o jednu spáru do zdiva', () => {
  for (const reverse of [false, true]) {
    const hole = { ...windowHole, offsetMm: 2000, widthMm: 900, sillMm: 0, heightMm: 250 };
    const plan = masonryPlan(4000, 250, [hole], {
      ...m,
      length: 500,
      shift: 250,
      minBond: 100,
      reverse,
    });
    expect(plan.jambRows).toEqual([]);
    expect(plan.pieces.sort((a, b) => a.x - b.x).map((p) => p.w)).toEqual([
      500, 500, 50, 500, 500, 50, 500, 500,
    ]);
    expect(plan.pieces[3]?.x).toBe(1050);
    expect(plan.pieces[4]?.x).toBe(2450);
  }
});
it('na krátkém pilíři nechá celou tvárnici v rohu a označí ostění', () => {
  const hole = { ...windowHole, offsetMm: 600, widthMm: 400, sillMm: 0, heightMm: 250 };
  const plan = masonryPlan(
    1850,
    250,
    [hole],
    { ...m, length: 500, shift: 250, minBond: 100 },
    { left: { half: 150, oddThrough: true } },
  );
  expect(plan.pieces[0]?.w).toBe(500);
  expect(plan.jambRows).toEqual([1]);
});
it('vynechá tvárnice nad každým otvorem včetně uložení překladu', () => {
  const holes = [600, 1800].map((offsetMm) => ({
    ...windowHole,
    offsetMm,
    sillMm: 0,
    heightMm: 500,
  }));
  const config = { ...m, lintelHeight: 250, bearing: 100, minBond: 100 };
  const plan = masonryPlan(2400, 1000, holes, config);
  expect(plan.lintels).toEqual([300, 1500].map((x) => ({ x, y: 500, w: 600, h: 250 })));
  expect(plan.lintelWarnings).toEqual([]);
  expect(plan.pieces.filter((p) => p.row === 3).reduce((sum, p) => sum + p.w, 0)).toBe(1200);
  expect(masonryPlan(2400, 650, holes, config).lintelWarnings).toHaveLength(2);
  expect(
    masonryPlan(2400, 1000, holes, { ...config, bearing: 450 }).lintelWarnings.join(' '),
  ).toContain('kolize');
});
it('spojí 250 a 100 mm vedle překladu a zachová celý roh', () => {
  const hole = { ...windowHole, offsetMm: 375, widthMm: 250, sillMm: 0, heightMm: 500 };
  const plan = masonryPlan(
    1450,
    2000,
    [hole],
    { ...m, length: 500, shift: 250, minBond: 100, lintelHeight: 250, bearing: 250 },
    { right: { half: 150, oddThrough: true } },
  );
  expect(plan.pieces.filter((p) => p.row === 3).map((p) => [p.x, p.w])).toEqual([
    [750, 350],
    [1100, 500],
  ]);
});
it('věnec nahrazuje vybranou řadu a hlásí kolize', () => {
  const plan = masonryPlan(2400, 830, [], { ...m, ringRow: 4, bed: 2, base: 10 });
  expect(plan.ring).toEqual({ x: 0, y: 756, w: 2400, h: 64, row: 4 });
  expect(plan.pieces.some((p) => p.row === 4)).toBe(false);
  const withOpening = (ringRow: number) =>
    masonryPlan(2400, 1000, [windowHole], { ...m, ringRow, bearing: 100, lintelHeight: 250 });
  expect(withOpening(2).ringWarnings.join()).toContain('otvor');
  expect(withOpening(3).ringWarnings.join()).toContain('P1');
  expect(withOpening(5).ringWarnings).toHaveLength(1);
});
it('vlastní překlad sleduje otvor i při změně pořadí', () => {
  const holes = [
    { ...windowHole, id: 'b', offsetMm: 1800 },
    { ...windowHole, id: 'a' },
  ];
  const config = {
    ...m,
    bearing: 150,
    lintelHeight: 250,
    lintelSizes: { a: { length: 900, height: 180 } },
  };
  expect(masonryPlan(2400, 1000, holes, config).lintels).toEqual([
    { x: 1450, y: 375, w: 700, h: 250 },
    { x: 150, y: 375, w: 900, h: 180 },
  ]);
  expect(() =>
    masonryPlan(2400, 1000, holes, { ...config, lintelSizes: { a: { length: 400, height: 180 } } }),
  ).toThrow(/P2/);
});
it.each(['loadBearing', 'partition'] as const)(
  'složí %s přes T-spoj se zpětně kresleným úsekem a otvorem',
  (type) => {
    const node = (id: string, x: number, y = 0) => ({
      id: id as Id,
      x,
      y,
      origin: 'manual' as const,
      locked: false,
      floorId: 'f' as Id,
    });
    const a = node('a', 0),
      b = node('b', 2150),
      c = node('c', 6000),
      d = node('d', 2150, 3000);
    const w: Wall = {
      ...a,
      id: 'w' as Id,
      type,
      startNode: a.id,
      endNode: b.id,
      heightMm: 2500,
      thicknessMm: 300,
      layers: [],
      reason: null,
      confidence: null,
      review: null,
    };
    const v: Wall = { ...w, id: 'v' as Id, startNode: c.id };
    const tee: Wall = { ...w, id: 'tee' as Id, startNode: d.id };
    const opening = {
      ...a,
      ...windowHole,
      id: 'o' as Id,
      wallId: v.id,
      panels: null,
      code: null,
      blindCode: null,
      reason: null,
      confidence: null,
      review: null,
    };
    const p = { walls: { w, v, tee }, wallNodes: { a, b, c, d }, openings: { o: opening } };
    const run = masonryRun(p, v);
    const context = {
      ...run.context,
      walls: { [tee.id]: { ...tee, masonry: { ...m, rightJoin: 'bond' as const } } },
    };
    const joints = masonryCorners(context, run.wall, m);
    const bonded = masonryPlan(6000, 500, [], m, joints);
    expect(bonded.pockets).toEqual([{ x: 2050, y: 250, w: 200, h: 250 }]);
    expect(bonded.pieces.reduce((sum, p) => sum + p.w, 0)).toBe(11800);
    expect(run.length).toBe(6000);
    expect(run.parts).toHaveLength(2);
    expect(run.openings[0]?.offsetMm).toBe(5400);
    expect(masonryPlan(run.length, 250, [], m).pieces.every((t) => t.full)).toBe(true);
    const draft = {
      ...m,
      ringRow: 9,
      leftJoin: 'butt' as const,
      rightJoin: 'bond' as const,
      left: 25,
      right: 50,
      lintelSizes: { o: { length: 1000, height: 200 } },
    };
    for (const entry of segmentMasonry(run.parts, draft, run.openings)) {
      if (entry.id === v.id) v.masonry = entry.masonry;
      else w.masonry = entry.masonry;
    }
    expect(masonryRun(p, w).settings).toEqual(draft);
    expect(masonryRun(p, v).settings).toEqual(draft);
    v.thicknessMm = 200;
    expect(masonryRun(p, w).length).toBe(2150);
  },
);
it('parapet i překlad od čisté podlahy, založení od desky', () => {
  const win = { ...windowHole, sillMm: 900, heightMm: 1500 };
  const cfg = { ...m, base: 50, top: 25, lintelHeight: 150, bearing: 150 };
  const plan = masonryPlan(2400, 2850, [win], cfg, {}, 230);
  expect(plan.floorY).toBe(180);
  expect(plan.rise).toBe(2775);
  expect(plan.holes[0]!.y + cfg.base).toBe(1130);
  expect(plan.lintels[0]!.y + cfg.base).toBe(2630);
  expect(plan.lintelWarnings).toEqual([]);
  const door = masonryPlan(
    2400,
    2600,
    [{ ...win, kind: 'door', sillMm: 0, heightMm: 2100 }],
    cfg,
    {},
    230,
  );
  expect(door.holes[0]).toMatchObject({ y: 0, h: 2280 });
  expect(door.lintels[0]!.y).toBe(2280);
});
it('na společné desce počítá okna domu a garáže podle místní podlahy', () => {
  const plan = masonryPlan(
    5000,
    2700,
    [
      { ...windowHole, sillMm: 900, heightMm: 1500 },
      { ...windowHole, offsetMm: 3300, sillMm: 900, heightMm: 1500, floorMm: 120 },
    ],
    { ...m, lintelHeight: 250, bearing: 150 },
    {},
    230,
  );
  expect(plan.holes.map((h) => h.y)).toEqual([1130, 1020]);
  expect(plan.lintels.map((b) => b.y)).toEqual([2630, 2520]);
  expect(plan.rise).toBe(2700);
  expect(plan.lintelWarnings).toHaveLength(2);
});

it('garáž 3250 mm končí věncem ve 13. řadě i při rozdílné skladbě domu a garáže', () => {
  const window = {
    ...windowHole,
    offsetMm: 3000,
    widthMm: 1750,
    sillMm: 900,
    heightMm: 1500,
    floorMm: 200,
  };
  const c = { half: 150, oddThrough: true };
  const cfg = {
    ...m,
    length: 500,
    depth: 300,
    shift: 250,
    ringRow: 13,
    lintelHeight: 250,
    bearing: 325,
    minBond: 100,
  };
  for (const floor of [0, 200, 250]) {
    const plan = masonryPlan(5800, 3250, [window], cfg, { left: c, right: c }, floor);
    expect(plan.rise).toBe(3250);
    expect(plan.rows).toBe(13);
    expect(plan.ring).toMatchObject({ row: 13, y: 3000, h: 250 });
    expect(plan.pieces.every((p) => p.row < 13)).toBe(true);
    expect(plan.holes[0]?.y).toBe(1100);
    expect(plan.lintels[0]?.y).toBe(2600);
  }
  expect(masonryPlan(5800, 3251, [], cfg, {}, 250).rows).toBe(14);
});
it('váže obě stěny přes zdivo bez vnější izolace a zachová polohu otvoru', () => {
  const node = (id: string, x: number, y: number) => ({ id: id as Id, x, y, floorId: 'f' as Id });
  const a = node('a', 0, 0),
    b = node('b', 0, 9190),
    c = node('c', 2000, 0),
    d = node('d', 2000, 9190);
  const w: Wall = {
    origin: 'manual',
    locked: false,
    ...a,
    id: 'w' as Id,
    type: 'exterior',
    startNode: a.id,
    endNode: b.id,
    heightMm: 3500,
    thicknessMm: 440,
    layers: [],
    reason: null,
    confidence: null,
    review: null,
  };
  const v = { ...w, id: 'v' as Id, endNode: c.id };
  const u = { ...w, id: 'u' as Id, startNode: b.id, endNode: d.id };
  const settings = {
    ...m,
    length: 500,
    shift: 250,
    depth: 300,
    minBond: 100,
    lintelHeight: 250,
    bearing: 250,
  };
  const project = { wallNodes: { a, b, c, d }, walls: { w: { ...w, masonry: settings }, v, u } };
  const inside: Wall = { ...w, type: 'loadBearing', thicknessMm: 199 };
  const e = node('e', -2000, 0),
    f = node('f', -2000, 9190);
  const t = {
    wallNodes: { a, b, c, d, e, f },
    walls: {
      inside,
      v: { ...v, masonry: settings },
      u: { ...u, masonry: settings },
      v2: { ...v, id: 'v2' as Id, endNode: e.id },
      u2: { ...u, id: 'u2' as Id, endNode: f.id },
    },
  };
  for (const leftJoin of [undefined, 'butt', 'bond'] as const)
    for (const rightJoin of [undefined, 'butt', 'bond'] as const) {
      const cfg = { ...settings, depth: 199, leftJoin, rightJoin };
      const plan = masonryPlan(9190, 3500, [windowHole], cfg, masonryCorners(t, inside, cfg));
      expect(plan.courses[0]?.length).toBe(8750);
      expect(plan.courses[1]?.length).toBe(
        8750 + (leftJoin === 'bond' ? 300 : 0) + (rightJoin === 'bond' ? 300 : 0),
      );
      expect(plan.holes[0]!.x - plan.left).toBe(400);
    }
  const corners = masonryCorners(project, w, settings);
  const openings = [1810, 6560].map((offsetMm) => ({
    ...windowHole,
    offsetMm,
    widthMm: 1000,
    sillMm: 1400,
    heightMm: 1250,
  }));
  for (const reverse of [true, false]) {
    const plan = masonryPlan(9190, 3500, openings, { ...settings, reverse }, corners);
    expect(plan.width).toBe(9350);
    expect(plan.holes[0]?.x).toBe(1390);
    expect(plan.courses.map((r) => r.length)).toEqual(Array(7).fill([8750, 9350]).flat());
    for (const [i, row] of plan.courses.entries()) {
      const pieces = plan.pieces.filter((p) => p.row === i + 1);
      expect(pieces.find((p) => p.x === row.l)?.w).toBe(500);
      expect(pieces.find((p) => p.x + p.w === plan.width - row.r)?.w).toBe(500);
    }
    expect(plan.cornerRows).toEqual([]);
  }
  const adjacent = masonryCorners(project, v, settings);
  expect(
    masonryPlan(2000, 3500, [], settings, adjacent)
      .courses.slice(0, 2)
      .map((r) => r.length),
  ).toEqual([2080, 1780]);
  const different = masonryCorners(
    {
      ...project,
      walls: { ...project.walls, [v.id]: { ...v, masonry: { ...settings, depth: 250 } } },
    },
    w,
    settings,
  );
  expect(different.left?.half).toBe(125);
  expect(different.left?.extension).toBe(30);
});
it('příčka 6125 mm mezi líci s dveřmi 800 mm zachová převazbu i po vyrovnání', () => {
  for (const reverse of [true, false]) {
    const layout = (balanceEnds: boolean) =>
      masonryPlan(
        6250,
        3500,
        [
          {
            ...windowHole,
            kind: 'door',
            offsetMm: 1162.5,
            widthMm: 800,
            sillMm: 0,
            heightMm: 1970,
          },
        ],
        { ...m, depth: 125, minBond: 100, bearing: 250, lintelHeight: 250, balanceEnds, reverse },
        { fixed: { left: -62.5, right: -62.5 } },
        250,
      );
    const plan = layout(true),
      base = layout(false);
    expect(plan.width).toBe(6125);
    expect(plan.lintels).toEqual(base.lintels);
    expect(plan.holes).toEqual(base.holes);
    let previous: number[] = [];
    for (let i = 1; i <= 8; i++) {
      const row = plan.pieces.filter((p) => p.row === i).sort((a, b) => a.x - b.x);
      expect(row.reduce((n, p) => n + p.w, 0)).toBe(5325);
      expect(row[0]!.w).toBeGreaterThanOrEqual(150);
      expect(row.at(-1)!.w).toBeGreaterThanOrEqual(150);
      const joints = row
        .filter((p, j) => j > 0 && row[j - 1]!.x + row[j - 1]!.w === p.x)
        .map((p) => p.x);
      for (const x of joints) expect(previous.every((y) => Math.abs(x - y) >= 100)).toBe(true);
      previous = joints;
    }
  }
});
const aku = {
  ...m,
  name: 'PORFIX AKU P20/1,8 PD 125',
  length: 248,
  height: 249,
  depth: 125,
  shift: 125,
  joint: 2,
  bed: 1,
  minBond: 100,
};
it('AKU drží osy otvorů po 125 mm i přes dořezy v obou směrech', () => {
  for (const reverse of [true, false]) {
    const plan = masonryPlan(
      6250,
      1999,
      [],
      { ...aku, reverse, balanceEnds: true },
      { fixed: { left: -62.5, right: -62.5 } },
    );
    expect(plan.bond).toBe(125);
    const axes = (row: number) =>
      plan.pieces
        .filter((p) => p.row === row)
        .flatMap((p) => p.channels ?? [])
        .sort((a, b) => a - b);
    expect(axes(1)).toHaveLength(49);
    for (let row = 2; row <= 8; row++) expect(axes(row)).toEqual(axes(1));
    for (const p of plan.pieces)
      for (const x of p.channels!) {
        expect([61.5, 186.5]).toContain(x - p.x + p.cutLeft!);
        expect(x - p.x).toBeGreaterThanOrEqual(20);
        expect(p.x + p.w - x).toBeGreaterThanOrEqual(20);
      }
  }
});
it('AKU nekreslí průchod přes okno, překlad, věnec ani pro jiný modul', () => {
  const plan = masonryPlan(3000, 1999, [windowHole], {
    ...aku,
    ringRow: 7,
    lintelHeight: 249,
    bearing: 150,
  });
  expect(plan.pieces.some((p) => p.row === 7)).toBe(false);
  for (const p of plan.pieces)
    for (const x of p.channels!)
      for (const v of [...plan.holes, ...plan.lintels]) {
        if (v.y < p.y + p.h && v.y + v.h > p.y)
          expect(x + 20 <= v.x || x - 20 >= v.x + v.w).toBe(true);
      }
  for (const config of [
    { ...aku, joint: 0 },
    { ...aku, name: 'PORFIX AKU P20/1,8 PDK 248', depth: 248 },
    { ...aku, name: 'Vlastní' },
  ]) {
    expect(masonryPlan(3000, 1999, [], config).pieces.every((p) => !p.channels)).toBe(true);
  }
});
it('zakládací spára posune jen řady, vynechá dveře a zachová výšku otvorů od desky', () => {
  const cfg = { ...m, base: 10, top: 15, bed: 2, lintelHeight: 150, bearing: 150 };
  const layout = (baseJoint: number) =>
    masonryPlan(
      4000,
      2563,
      [
        { ...windowHole, kind: 'door', heightMm: 1900, sillMm: 0 },
        { ...windowHole, offsetMm: 2200, sillMm: 900 },
      ],
      { ...cfg, baseJoint },
      undefined,
      200,
    );
  const p = layout(20);
  expect(p.rows).toBe(10);
  expect(p.courses.map((c) => c.y)).toEqual(Array.from({ length: 10 }, (_, i) => 20 + i * 252));
  expect(p.courses.at(-1)?.h).toBe(250);
  expect(p.foundation.map((b) => [b.x, b.w, b.h])).toEqual([
    [0, 400, 20],
    [800, 3200, 20],
  ]);
  expect(p.holes).toEqual(layout(0).holes);
  expect(p.lintels).toEqual(layout(0).lintels);
  expect(layout(30).courses.at(-1)?.h).toBe(240);
  expect(() => layout(-1)).toThrow(/Zakládací/);
  expect(() => layout(2538)).toThrow(/Zakládací/);
});
