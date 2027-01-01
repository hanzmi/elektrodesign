import { type Id, createSeededIdGenerator, execute } from '../../packages/core/src/index';
import { DEFAULT_CATALOG_CZ } from '../../packages/catalog/src/index';
import {
  assemblyParts,
  foundationReport,
  foundationRevision,
  markedParts,
  pipePartKey,
  projectBom,
} from '../../packages/electrical/src/index';
import {
  pipeAssemblies,
  radonReport,
  radonBranch,
  savePipeRun,
  pipeBill,
  pipeClashes,
  pipeProfiles,
  removeRouteEdge,
  setPipePart,
  splitRouteEdge,
  splitPipeRoute,
} from '../../packages/geometry/src/index';
import { loadEdc, saveEdc } from '../../packages/io/src/index';
import { serviceQuantities } from '../../packages/services/src/index';
import { describe, expect, it } from 'vitest';
import { buildHouseA } from '../foundation/house-a';
import { houseRadon, radonRun } from '../radon/house-radon';
import { buildHouseKg } from './house-kg';

const p = buildHouseKg();
const [a] = pipeAssemblies(p);
const product = (name: string) => p.pipework!.products.find((x) => x.name === name)!;
const rows = (q = p) => foundationReport(q).rows.filter((x) => x.line.spec.group === 'pipePart');

describe('kanalizace z dílů pod domem A (#299 až #301)', () => {
  it('hlavní svod dojde přesně do zadaného místa ve spádu 2 %', () => {
    expect(a!.issues).toEqual([]);
    const riser = a!.parts.find((x) => x.product.name === 'Koleno 110 90°')!;
    // líc hrdla předchozí trubky
    const before = a!.parts.find((x) => x.part.id === riser.part.on!.partId)!;
    const [x, y, z] = before.ends[1]!.at;
    expect([x, y, z].map((v) => Math.round(v * 10) / 10)).toEqual([3000, 6000, -740]);
    for (const v of a!.parts) if (v.product.family === 'pipe') expect(v.slopePct).toBeCloseTo(2, 6);
    expect(riser.slopePct).toBeNull();
  });
  it('společný dům KG a radon: zkrácení za odbočkou a odpojení druhého pole', () => {
    const ctx = { ids: createSeededIdGenerator(302), actor: 'user' as const };
    let house = p;
    for (const c of houseRadon(() => house)) house = execute(house, c, ctx).state;
    const kg = (q: typeof p) => pipeAssemblies(q).find((x) => x.run.id === a!.run.id)!;
    const end = (q: typeof p, mark: string) => kg(q).parts.find((x) => x.mark === mark)!.ends[1]!;
    const vent = radonReport(house);
    expect(vent).toMatchObject({
      connected: 2,
      total: 2,
      outlets: [{ mark: 'R1.6' }],
      proof: { effect: 'unverified' },
    });
    const pipe = kg(house).parts.find((x) => x.mark === 'K1.4')!.part;
    const short = execute(
      house,
      setPipePart({ id: pipe.id, trimMm: pipe.trimMm + 500 }),
      ctx,
    ).state;
    // 500 mm po ose, spád 2 % vůči vodorovné vzdálenosti.
    const dy = 500 / Math.hypot(1, 0.02);
    for (const mark of ['K1.4', 'K1.5', 'K1.6']) {
      const old = end(house, mark),
        next = end(short, mark);
      expect(old.at[1] - next.at[1]).toBeCloseTo(dy, 6);
      expect(old.invertMm! - next.invertMm!).toBeCloseTo(dy * 0.02, 6);
    }
    for (const mark of ['K1.3', 'K1.8']) expect(end(short, mark)).toEqual(end(house, mark));
    expect(radonReport(short)).toEqual(vent);
    const before = pipeBill(house),
      after = pipeBill(short);
    expect(before.lengths.fittedMm - after.lengths.fittedMm).toBeCloseTo(500, 6);
    expect(after.rows).toEqual(before.rows);
    const sockets = after.cuts.filter((bar) => bar.product.name === 'Trubka 160 × 3000');
    expect(after.rows.find((r) => r.product.name === 'Trubka 160 × 3000')).toMatchObject({
      count: 3,
      orderedCount: 3,
    });
    // První trubka je celá, pouze dvě další patří do nářezu.
    expect(sockets).toHaveLength(2);
    for (const bar of sockets)
      expect(bar).toMatchObject({ source: 'new', uses: [{ kind: 'main' }] });
    const rest = (bill: typeof before) => bill.cuts.find((bar) => bar.id === pipe.id)!.leftMm!;
    expect(rest(after) - rest(before)).toBeCloseTo(500, 6);
    expect(after.lengths.boughtMm).toEqual(before.lengths.boughtMm);
    const cut = execute(
      short,
      savePipeRun({ id: radonRun(short, 'Druhé pole'), startTarget: null }),
      ctx,
    ).state;
    const report = radonReport(cut);
    expect(report).toMatchObject({
      connected: 1,
      total: 2,
      fields: [{ state: 'connected' }, { state: 'blocked' }],
      proof: { effect: 'unverified' },
    });
    const drain = pipeAssemblies(cut)
      .flatMap((x) => x.parts)
      .find((x) => x.mark === 'R2.1')!.part.id;
    expect(radonBranch(cut, drain)).toEqual({
      parts: [drain],
      fields: [cut.radon!.fields[1]!.id],
      out: false,
    });
    expect(kg(cut)).toEqual(kg(short));
    expect(pipeBill(cut)).toEqual(after);
    expect(loadEdc(saveEdc(cut)).project).toEqual(cut);
  });
  it('prostup pasem je potvrzený, výztuž v místě zůstane hlášená', () => {
    expect(pipeClashes(p)).toMatchObject([
      { kind: 'strip', mark: 'K1.1', other: 'Obvodový pas', steel: true, passage: { done: false } },
    ]);
  });
  it('nakupují se skutečné kusy: jeden řádek výkazu, cena a těsnění zvlášť', () => {
    const line = rows().find((x) => x.line.key === pipePartKey(product('Trubka 160 × 3000').id))!;
    expect(line.line).toMatchObject({ qty: 3, unit: 'ks', trade: 'services' });
    expect(line.cost.costCents).toBe(270_000);
    const seal = rows().find((x) => x.line.key.startsWith('pipePart:seal/'))!;
    expect(seal.line.qty).toBe(3);
    // stejné řádky má celý rozpočet
    const all = projectBom(p, DEFAULT_CATALOG_CZ, { rows: [] } as never).lines.filter(
      (x) => x.spec.group === 'pipePart',
    );
    expect(all.map((x) => [x.key, x.qty])).toEqual(rows().map((x) => [x.line.key, x.line.qty]));
  });
  it('sestava nahradí odhad v metrech, bez ní se vrátí', () => {
    const waste = (q: typeof p) =>
      serviceQuantities(q).filter((x) => x.medium === 'sewage' && x.item === 'pipe');
    expect(waste(p)).toEqual([]);
    const none = { ...p, pipework: { ...p.pipework!, runs: [] } };
    expect(waste(none)[0]!.sources[0]!.qty).toBeCloseTo(8, 6);
  });
  it('délka trubky se bilancuje: kusy, řezy a zbytky', () => {
    const { cuts, lengths } = pipeBill(p);
    for (const x of cuts) {
      const used = x.uses.reduce((n, v) => n + v.lengthMm, 0);
      expect(used + x.cuts * x.kerfMm + x.leftMm!).toBeCloseTo(x.lengthMm!, 6);
    }
    expect(lengths.boughtMm).toBe(3 * 3000 + 3000 + 1000);
  });
  it('profil jde po dně a odbočka má vlastní', () => {
    const lines = pipeProfiles(a!);
    expect(lines).toHaveLength(2);
    const [main, side] = lines;
    expect(main!.taps.map((x) => x.mark)).toEqual([side!.pieces[0]!.mark]);
    for (const [i, x] of main!.pieces.entries()) {
      const next = main!.pieces[i + 1];
      if (next) expect(next.s0).toBeLessThanOrEqual(x.s1);
    }
  });
  it('listy mají půdorys, profily, nářez a kontrolu, značky jdou najít', () => {
    const list = assemblyParts(p, { groups: ['pipes'], stage: null }, (k) => k);
    expect(list.map((x) => x.id)).toEqual([
      'pipes-K1',
      'pipes-K1-profile-1',
      'pipes-K1-profile-2',
      'pipes-K1-cuts',
    ]);
    expect(list[0]!.tables[0]!.rows).toHaveLength(a!.parts.length);
    const found = markedParts(p).find((x) => x.mark === 'K1.3')!;
    expect(found).toMatchObject({ what: 'pipe', part: { kind: 'pipe', id: found.id } });
  });
  it('značka stavu se změnou dílu změní, dům bez potrubí ji má jako dřív', () => {
    const ids = createSeededIdGenerator(1);
    const id: Id = a!.parts.at(-1)!.part.id;
    const next = execute(p, setPipePart({ id, trimMm: 10 }), { ids, actor: 'user' }).state;
    expect(foundationRevision(next)).not.toBe(foundationRevision(p));
    const base = buildHouseA(false);
    const empty = { ...base, pipework: { ...p.pipework!, runs: [] } };
    expect(foundationRevision(empty)).toBe(foundationRevision(base));
  });
  it('po uložení a načtení je stejná', async () => {
    const back = await loadEdc(await saveEdc(p));
    expect(back.project.pipework).toEqual(p.pipework);
    expect(rows(back.project).map((x) => x.line.qty)).toEqual(rows().map((x) => x.line.qty));
  });
  it('rozdělený úsek trasy zůstane nahrazený, smazaný ze seznamu zmizí', () => {
    const [edge] = p.pipework!.runs[0]!.replaces;
    const ids = createSeededIdGenerator(1);
    const run = (q: typeof p, c: Parameters<typeof execute>[1]) =>
      execute(q, c, { ids, actor: 'user' }).state;
    const halved = run(p, splitRouteEdge({ edgeId: edge!, x: 3000, y: 1000 }));
    expect(halved.pipework!.runs[0]!.replaces).toHaveLength(2);
    expect(serviceQuantities(halved).filter((x) => x.item === 'pipe')).toEqual([]);
    const next = run(halved, removeRouteEdge({ id: edge! }));
    expect(next.pipework!.runs[0]!.replaces).toHaveLength(1);
  });
  it('nakreslená osa se rozloží na stejné trubky', () => {
    const [edge] = p.pipework!.runs[0]!.replaces;
    const e = p.routeEdges[edge!]!;
    const free = { ...p, pipework: { ...p.pipework!, runs: [] } };
    const profileId = p.pipework!.profiles.find((x) => x.name === 'Zkušební 160')!.id;
    const split = splitPipeRoute(free, {
      ...{ routeId: e.routeId, fromNodeId: e.a, profileId, joint: 'socket' as const },
    })!;
    expect(split.stop).toBeNull();
    // 8000 mm = dvakrát 2920 a zkrácený kus
    expect(split.parts.map((x) => x.trimMm ?? 0).filter(Boolean)).toHaveLength(1);
    expect(split.parts).toHaveLength(3);
  });
});
