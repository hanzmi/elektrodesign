import { createSeededIdGenerator, execute, savePipeProfile, savePipeRules } from '@ed/core';
import { describe, expect, it } from 'vitest';
import {
  addPipeParts,
  insertPipePart,
  layPipeRun,
  markPipeEnd,
  pipeProductImpact,
  pipeChoices,
  previewPipeParts,
  removePipePart,
  savePipePassage,
  savePipeRun,
  setPipePart,
} from './pipe-commands';
import { pipeKit as kit } from './pipe-kit';
import { pipeAssemblies } from './pipes';

type Kit = ReturnType<typeof kit>;
const reducer = (k: Kit) =>
  k.product({
    name: 'Přechod 160/110',
    family: 'reducer',
    dims: { lengthMm: 150, offsetMm: 20 },
    ends: [k.spigot(k.b), k.socket(k.a)],
  });
const branch = (k: Kit) =>
  k.product({
    name: 'Odbočka 160/110',
    family: 'branch',
    dims: { angleDeg: 45, z0Mm: 160, z1Mm: 190, z2Mm: 200 },
    ends: [k.spigot(k.b), k.socket(k.b), k.socket(k.a)],
  });

describe('díly a jejich konce', () => {
  it('kus 1 000 mm se zasunutím 60 i stavební délka 940 přidají 940 mm', () => {
    const k = kit();
    const [total, laid] = [k.pipe(1000), k.pipe(940, 'laid')];
    const runId = k.begin();
    const ends = [total, laid, total, laid].map((productId) => {
      const on = k.list[0]!.parts.at(-1);
      return k.add(runId, on ? { partId: on.part.id, end: 1 } : null, { productId });
    });
    expect(ends.map((id) => k.part(id).gainMm)).toEqual([940, 940, 940, 940]);
    expect(ends.map((id) => k.part(id).ends[1]!.at[0])).toEqual([940, 1880, 2820, 3760]);
    // celková délka kusu je u stavební délky neznámá
    expect(ends.map((id) => k.part(id).lengthMm)).toEqual([1000, null, 1000, null]);
  });

  it('přechod má dva konce a odsazenou osu, odbočka tři; otočení zachová návaznost i typ konců', () => {
    const k = kit();
    const [red, tee, pipe] = [reducer(k), branch(k), k.pipe(1000)];
    const runId = k.begin({ startEnd: { joint: 'socket', profileId: k.b } });
    const t = k.add(runId, null, { productId: tee });
    const r = k.add(runId, { partId: t, end: 1 }, { productId: red });
    const side = k.add(runId, { partId: t, end: 2 }, { productId: pipe });
    expect(k.part(t).ends.map((e) => [e.spec.joint, e.odMm])).toEqual([
      ['spigot', 160],
      ['socket', 160],
      ['socket', 110],
    ]);
    // osa odbočky: 160 + 190 minus zasunutí 80, přechod dál 150 a osa o 20 výš
    const [x, , z] = k.part(r).ends[1]!.at;
    expect(x).toBeCloseTo(270 - 80 + 150);
    expect(z).toBeCloseTo(-1000 + 20);
    expect(k.part(r).ends).toHaveLength(2);
    const before = k.part(t).ends.map((e) => e.spec);
    k.run(setPipePart({ id: t, side: 'up' }));
    expect(k.part(t).ends.map((e) => e.spec)).toEqual(before);
    expect(k.part(side).ends[0]!.mate).toEqual({ partId: t, end: 2 });
    // boční vývod teď stoupá pod 45°
    const [from, to] = k.part(side).ends.map((e) => e.at);
    expect(to![2] - from![2]).toBeCloseTo(1000 * Math.SQRT1_2);
    expect(to![1]).toBeCloseTo(0);
  });

  it('dvě hrdla, dva hladké konce ani jiný profil nespojí', () => {
    const k = kit();
    const pipe = k.pipe(1000);
    const big = k.pipe(1000, 'total', k.b);
    const runId = k.begin();
    expect(() => k.add(runId, null, { productId: pipe, own: 1 })).toThrow('Dvě hrdla');
    const first = k.add(runId, null, { productId: pipe });
    expect(() => k.add(runId, { partId: first, end: 1 }, { productId: big })).toThrow('přechodka');
    expect(() => k.add(runId, { partId: first, end: 0 }, { productId: pipe })).toThrow('už díl');
  });

  it('neznámá hloubka hrdla dovolí náhled a ohlásí se', () => {
    const k = kit();
    k.run(savePipeProfile({ id: k.a, depthMm: null }));
    const pipe = k.pipe(1000);
    const runId = k.begin();
    k.add(runId, null, { productId: pipe }, { productId: pipe });
    expect(k.list[0]!.parts[1]!.ends[1]!.at[0]).toBe(2000);
    expect(k.codes().filter((c) => c === 'depth')).toHaveLength(2);
  });

  it('změna výrobku předem ukáže dopad a nepohne zamčeným dílem', () => {
    const k = kit();
    const pipe = k.pipe(1000);
    const runId = k.begin();
    const x = k.add(runId, null, { productId: pipe }, { productId: pipe });
    const change = { id: pipe, dims: { lengthMm: 1500 } };
    expect(pipeProductImpact(k.p, change)).toEqual({
      ...{ parts: 2, shiftMm: 1000, issues: 0, blocked: null },
    });
    k.run(setPipePart({ id: x, locked: true }));
    expect(pipeProductImpact(k.p, change).blocked).toBe('K1.2');
    const first = k.p.pipework!.runs[0]!.parts[0]!.id;
    expect(() => k.run(setPipePart({ id: first, trimMm: 100 }))).toThrow('zamčený díl K1.2');
    expect(() => k.run(setPipePart({ id: x, trimMm: 100 }))).toThrow('zamčený');
  });
});

describe('spád', () => {
  it('3 m vodorovně při 2 % dají mezi dny 60 mm a proti toku kóta roste', () => {
    const k = kit();
    const slope = Math.hypot(1, 0.02);
    const pipe = k.pipe(3000 * slope, 'laid');
    const runId = k.begin({ start: { ...k.start, risePct: 2 } });
    const id = k.add(runId, null, { productId: pipe });
    const x = k.part(id);
    expect(x.fallMm).toBeCloseTo(60);
    expect(x.slopePct).toBeCloseTo(2);
    expect(x.ends[1]!.invertMm! - x.ends[0]!.invertMm!).toBeCloseTo(60);
  });

  it('svislá část procento nemá, jen rozdíl výšky', () => {
    const k = kit();
    const [bend, pipe] = [k.elbow(90), k.pipe(1000)];
    const runId = k.begin({ start: { ...k.start, risePct: 0 } });
    k.add(runId, null, { productId: bend, side: 'up' }, { productId: pipe });
    const riser = k.list[0]!.parts[1]!;
    expect(riser.slopePct).toBeNull();
    expect(riser.fallMm).toBeCloseTo(1000);
  });

  it('koleno se natočí tak, aby spád za ním pokračoval; vlevo je vlevo ve výkresu', () => {
    const k = kit();
    const [bend, pipe] = [k.elbow(45), k.pipe(1000)];
    const runId = k.begin({ start: { ...k.start, risePct: 2 } });
    k.add(runId, null, { productId: bend, side: 'left', risePct: 2 }, { productId: pipe });
    expect(k.list[0]!.parts[1]!.slopePct).toBeCloseTo(2);
    expect(k.list[0]!.parts[1]!.ends[1]!.at[1]).toBeLessThan(-600);
    const other = k.list[0]!.parts[0]!.part.id;
    k.run(setPipePart({ id: other, side: 'right', risePct: 2 }));
    expect(k.list[0]!.parts[1]!.slopePct).toBeCloseTo(2);
    expect(k.list[0]!.parts[1]!.ends[1]!.at[1]).toBeGreaterThan(600);
  });

  it('ze svislé trubky míří koleno na stranu podle začátku', () => {
    const k = kit();
    const bend = k.elbow(90);
    const runId = k.begin({ start: { ...k.start, risePct: null, vertical: 'up' } });
    const id = k.add(runId, null, { productId: bend, side: 'up' });
    const dir = () => k.part(id).ends[1]!.dir.map((v) => Math.round(v) + 0);
    // začátek míří po ose x, ve výkresu doprava; vlevo od něj je nahoru
    const seen = (['up', 'left', 'down', 'right'] as const).map((side) => {
      k.run(setPipePart({ id, side }));
      return dir();
    });
    expect(seen).toEqual([
      [1, 0, 0],
      [0, -1, 0],
      [-1, 0, 0],
      [0, 1, 0],
    ]);
  });

  it('protispád, malý spád a otevřený konec se ohlásí', () => {
    const k = kit();
    const pipe = k.pipe(1000);
    const runId = k.begin({ start: { ...k.start, risePct: -1 } });
    const id = k.add(runId, null, { productId: pipe });
    expect(k.codes()).toEqual(['backfall', 'open']);
    k.run(savePipeRun({ id: runId, minSlopePct: 2, start: { ...k.start, risePct: 1 } }));
    expect(k.list[0]!.issues[0]).toMatchObject({ code: 'lowSlope', partId: id, limit: 2 });
    k.run(markPipeEnd({ partId: id, end: 1, state: 'closed' }));
    expect(k.codes()).toEqual(['lowSlope']);
  });

  it('od spotřebiče po toku se odtok určí koncem a boční přítok proti toku je nález', () => {
    const k = kit();
    const pipe = k.pipe(1000);
    const runId = k.begin({
      from: 'inlet',
      start: { ...k.start, risePct: -2 },
      startEnd: { joint: 'spigot', profileId: k.a },
    });
    const id = k.add(runId, null, { productId: pipe }, { productId: pipe });
    expect(k.codes()).toEqual(['noOutlet', 'open']);
    k.run(markPipeEnd({ partId: id, end: 0, state: 'outlet' }));
    expect(k.codes()).toEqual([]);
    expect(k.part(id).slopePct).toBeCloseTo(2);
  });
});

describe('cíl a úpravy', () => {
  it('u cíle ukáže chybějící délku, výšku a jiný průměr, nic nenatáhne', () => {
    const k = kit();
    const pipe = k.pipe(1000);
    const runId = k.begin();
    const id = k.add(runId, null, { productId: pipe });
    const target = { kind: 'place' as const, floorId: k.floorId, x: 1200, y: 0, zMm: -950 };
    k.run(markPipeEnd({ partId: id, end: 1, state: 'inlet', target, profileId: k.b }));
    expect(k.codes()).toEqual(['backfall', 'targetProfile', 'target']);
    expect(k.list[0]!.issues[2]!.gap).toEqual({ alongMm: 260, sideMm: 0, upMm: 50 });
    expect(k.part(id).gainMm).toBe(940);
  });

  it('dvě větve s přechodem, kolenem a odbočkou; krok zpět vazby přesně obnoví', () => {
    const k = kit();
    const [red, tee, pipe, bend] = [reducer(k), branch(k), k.pipe(1000), k.elbow(45)];
    const runId = k.begin({ startEnd: { joint: 'socket', profileId: k.b } });
    const t = k.add(runId, null, { productId: tee });
    k.add(runId, { partId: t, end: 1 }, { productId: red }, { productId: pipe });
    const side = { productId: bend, side: 'left' as const, risePct: 0 };
    const last = k.add(runId, { partId: t, end: 2 }, side);
    const before = k.p;
    const c = addPipeParts({
      runId,
      on: { partId: last, end: 1 },
      parts: [{ productId: pipe }],
    });
    const r = execute(before, c, { ids: createSeededIdGenerator(5), actor: 'user' });
    expect(r.state.pipework!.runs[0]!.parts).toHaveLength(5);
    expect(pipeAssemblies(r.state)[0]!.parts.map((x) => x.mark)).toEqual(
      ['1', '2', '3', '4', '5'].map((n) => `K1.${n}`),
    );
    // koleno za odbočkou vrátí směr do původní osy
    expect(k.part(last).ends[1]!.dir[0]).toBeCloseTo(1);
    expect(k.p.pipework).toEqual(before.pipework);
  });

  it('odbočka uprostřed trubky nechá zbytek trasy na místě, s novou trubkou i se spojkou', () => {
    for (const rest of ['new', 'offcut'] as const) {
      const k = kit();
      const [long, pipe] = [k.pipe(3000), k.pipe(1000)];
      const tee = k.product({
        name: 'Odbočka 110',
        family: 'branch',
        dims: { angleDeg: 45, z0Mm: 110, z1Mm: 130, z2Mm: 140 },
        ends: [k.spigot(k.a), k.socket(k.a), k.socket(k.a)],
      });
      const sleeve = k.product({
        name: 'Spojka',
        family: 'coupling',
        dims: { lengthMm: 125 },
        ends: [k.socket(k.a), k.socket(k.a)],
      });
      k.run(savePipeRules({ kerfMm: 5 }));
      const runId = k.begin({ start: { ...k.start, risePct: 2 } });
      const first = k.add(runId, null, { productId: long });
      const last = k.add(runId, { partId: first, end: 1 }, { productId: pipe });
      const old = k.part(last).ends.map((e) => e.at);
      k.run(setPipePart({ id: last, locked: true }));
      k.run(
        insertPipePart({
          ...{ partId: first, productId: tee, atMm: 1200, side: 'left', risePct: 2, rest },
          ...(rest === 'offcut' && { couplingId: sleeve }),
        }),
      );
      k.part(last).ends.forEach((e, i) =>
        e.at.forEach((v, j) => expect(v).toBeCloseTo(old[i]![j]!)),
      );
      const parts = k.list[0]!.parts;
      expect(parts.map((x) => x.product.family)).toEqual(
        rest === 'new'
          ? ['pipe', 'branch', 'pipe', 'pipe']
          : ['pipe', 'branch', 'pipe', 'coupling', 'pipe'],
      );
      const [cut, , bit] = parts;
      // trubka: osa odbočky v 1 200 mm, tedy 110 mm za jejím hladkým koncem zasunutým 60 mm
      expect(cut!.lengthMm).toBeCloseTo(1200 - 110 + 60);
      if (rest === 'offcut') {
        expect(bit!.part.from).toEqual({ kind: 'part', id: first });
        expect(bit!.part.plainMm!).toBeLessThan(cut!.part.trimMm - 5);
      }
      // boční větev stoupá zadaným spádem
      expect(parts[1]!.ends[2]!.dir[2]).toBeCloseTo(Math.sin(Math.atan(0.02)));
    }
  });

  it('odebraný díl jde vynechat i s větví za ním', () => {
    const k = kit();
    const pipe = k.pipe(1000);
    const runId = k.begin();
    const list = [{ productId: pipe }, { productId: pipe }, { productId: pipe }];
    k.add(runId, null, ...list);
    const [first, second] = k.p.pipework!.runs[0]!.parts;
    k.run(removePipePart({ id: second!.id, rest: 'join' }));
    expect(k.list[0]!.parts.at(-1)!.ends[1]!.at[0]).toBe(1880);
    k.run(removePipePart({ id: first!.id, rest: 'all' }));
    expect(k.list[0]!.parts).toEqual([]);
  });

  it('automatika nesáhne na ručně položený ani zamčený díl', () => {
    const k = kit();
    const pipe = k.pipe(1000);
    const runId = k.begin();
    const id = k.add(runId, null, { productId: pipe });
    const auto = { ids: createSeededIdGenerator(3), actor: 'automation' as const };
    expect(() => execute(k.p, setPipePart({ id, trimMm: 50 }), auto)).toThrow('Automatika');
    const c = addPipeParts({ runId, on: { partId: id, end: 1 }, parts: [{ productId: pipe }] });
    const { state } = execute(k.p, c, auto);
    expect(state.pipework!.runs[0]!.parts.map((x) => x.origin)).toEqual(['manual', 'auto']);
  });
});

describe('sestava najednou, prostupy a náhled', () => {
  it('založí sestavu s díly jedním krokem a náhled projekt nemění', () => {
    const k = kit();
    const pipe = k.pipe(1000);
    k.run(
      layPipeRun({
        run: { floorId: k.floorId, start: k.start, startEnd: { joint: 'socket', profileId: k.a } },
        parts: [{ productId: pipe }, { productId: pipe }],
      }),
    );
    const [a] = k.list;
    expect(a!.parts.map((x) => x.mark)).toEqual(['K1.1', 'K1.2']);
    const last = a!.ends.at(-1)!;
    const elbow = k.elbow(45);
    const real = previewPipeParts(k.p, {
      runId: a!.run.id,
      on: last,
      parts: [{ productId: elbow, side: 'left' }],
    });
    if (!('added' in real)) throw new Error(real.error);
    expect(real.added.map((x) => x.mark)).toEqual(['K1.3']);
    expect(k.list[0]!.parts).toHaveLength(2);
    const taken = { runId: a!.run.id, on: null, parts: [{ productId: elbow }] };
    expect(previewPipeParts(k.p, taken)).toEqual({ error: 'Na tento konec už díl navazuje.' });
  });
  it('potvrzený prostup zmizí s dílem', () => {
    const k = kit();
    const runId = k.begin();
    const partId = k.add(runId, null, { productId: k.pipe(1000) });
    const at = { partId, kind: 'slab' as const, stripId: null };
    k.run(savePipePassage({ ...at, solution: 'Pouzdro podle detailu D1' }));
    k.run(savePipePassage({ ...at, solution: 'Pouzdro podle detailu D2', done: true }));
    expect(k.p.pipework!.passages).toMatchObject([
      { solution: 'Pouzdro podle detailu D2', done: true },
    ]);
    k.run(removePipePart({ id: partId, rest: 'all' }));
    expect(k.p.pipework!.passages).toEqual([]);
  });
});

it('filtr katalogu rozlišuje opačný konec, profil a obsazený spoj', () => {
  const k = kit();
  const pipe = k.pipe(1000);
  reducer(k);
  k.pipe(1500, 'total', k.b);
  const id = k.begin();
  const choices = () => pipeChoices(k.p, k.list[0], null);
  expect(choices().map((x) => x.reason)).toEqual([null, 'joint', 'profile']);
  expect(pipeChoices(k.p, k.list[0], null, { compatibleOnly: true })).toMatchObject([
    { product: { id: pipe }, own: 0 },
  ]);
  expect(pipeChoices(k.p, undefined, null, { profileId: k.b, search: 'prechod' })).toHaveLength(1);
  const partId = k.add(id, null, { productId: pipe });
  expect(() => pipeChoices(k.p, k.list[0], { partId, end: 0 })).toThrow('obsazený');
  expect(pipeChoices(k.p, k.list[0], { partId, end: 1 })[0]?.own).toBe(0);
});
