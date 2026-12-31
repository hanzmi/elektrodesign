import { beforeEach, describe, expect, it } from 'vitest';
import {
  type Command,
  type Id,
  type Project,
  saveEarthDetail,
  saveEarthRule,
  setEarthJoint,
} from '../../packages/core/src/index';
import { setRouteEdgeLocked } from '../../packages/geometry/src/index';
import {
  assemblyParts,
  clampDimEdit,
  earthingCut,
  earthingPurchase,
  earthingReport,
  foundationRevision,
  projectBom,
} from '../../packages/electrical/src/index';
import {
  checkEarthJoint,
  conductorProfile,
  earthingNetwork,
  earthLaps,
  lapBearer,
  setEarthClamps,
} from '../../packages/services/src/index';
import { DEFAULT_CATALOG_CZ } from '../../packages/catalog/src/index';
import { loadEdc, saveEdc } from '../../packages/io/src/index';
import { STRIP, WIRE, buildClampHouse, nodeAt } from './clamps';

let run: (c: Command) => Project;
let p: () => Project;
let splice: Id;
let tee: Id;
beforeEach(() => {
  const x = buildClampHouse();
  [run, p] = [x.run, x.get];
  [splice, tee] = [nodeAt(p(), 2000), nodeAt(p(), 4000)];
});
const joint = (id = splice) => earthingNetwork(p()).joints.find((x) => x.nodeId === id)!;
const detailId = () => p().earthwork!.details[0]!.id;
const rule = (c: Partial<Parameters<typeof saveEarthRule>[0]> = {}) =>
  run(
    saveEarthRule({
      ...{ name: 'Dvě svorky', joints: ['splice', 'teeStrip', 'teeWire'], value: 2 },
      ...c,
    }),
  );
const lastRule = () => p().earthwork!.rules.at(-1)!;

describe('poloha svorek (#304)', () => {
  it('souběh 200 mm: rozteč 100, mezera 60, odstupy těl 30 mm', () => {
    const { clamps, issues } = joint();
    expect(issues).toEqual([]);
    expect(clamps).toMatchObject({
      layout: 'along',
      lapMm: 200,
      planned: 2,
      fitted: 2,
      fits: true,
    });
    expect(clamps.gaps).toEqual([{ a: 'A', b: 'B', axisMm: 100, freeMm: 60 }]);
    expect(clamps.bodies.map((x) => [x.mark, x.startMm, x.endMm])).toEqual([
      ['A', 30, 130],
      ['B', 130, 30],
    ]);
  });
  it('zkrácení na 160 mm při pevných osách: druhá svorka vyčnívá o 10 mm', () => {
    run(setEarthClamps({ nodeId: splice, lapMm: 160 }));
    expect(joint().clamps).toMatchObject({
      fits: false,
      out: [{ mark: 'B', side: 'end', byMm: 10 }],
    });
    expect(joint().issues).toEqual(['clampOut']);
    // druhý spoj se stejným provedením se nezměnil
    expect(joint(tee).issues).toEqual([]);
  });
  it('přesah se v nářezu změní právě jednou', () => {
    const sum = () => earthingCut(p(), STRIP).pieces.reduce((s, x) => s + x.mm, 0);
    // 6 m zemniče + 1,3 m vývodu + dva souběhy
    expect(sum()).toBeCloseTo(6000 + 1300 + 400, 6);
    run(setEarthClamps({ nodeId: splice, lapMm: 160 }));
    expect(sum()).toBeCloseTo(6000 + 1300 + 360, 6);
    run(setEarthClamps({ nodeId: splice, scope: 'detail', lapMm: 260 }));
    expect(sum()).toBeCloseTo(6000 + 1300 + 520, 6);
    expect(p().earthwork!.joints[splice]!.lapMm).toBeUndefined();
  });
  it('spoj a vývod: 2 místa a 4 svorky v síti, nákupu, výkazu i na listu', () => {
    const net = earthingNetwork(p());
    expect(net.joints.map((x) => x.kind).sort()).toEqual(['splice', 'tee']);
    expect(net.joints.reduce((s, x) => s + x.clamps.fitted, 0)).toBe(4);
    const line = earthingPurchase(p()).lines.find((x) => x.kind === 'clamp')!;
    expect(line).toMatchObject({ joints: 2, qty: 4, packs: { count: 1, rest: 6 } });
    const bom = projectBom(p(), DEFAULT_CATALOG_CZ, { rows: [] } as never).lines.find((x) =>
      x.key.includes('Zkušební svorka'),
    )!;
    expect(bom.qty).toBe(4);
    const sheet = assemblyParts(p(), { groups: ['earthing'], stage: null }, (k, v) =>
      [k, ...Object.values(v ?? {})].join(' '),
    );
    const marks = sheet
      .filter((x) => x.id.startsWith('earthing-joint'))
      .flatMap((x) => x.tables[0]!.rows.map((r) => r[0]));
    expect(marks.sort()).toEqual(['U1-A', 'U1-B', 'U2-A', 'U2-B']);
  });
  it('ochrana se počítá z chráněné délky a mění se s přesahem', () => {
    const qty = () => earthingPurchase(p()).lines.find((x) => x.kind === 'protection')!.qty;
    // 2 × (200 + 2 × 50) mm × 5 m/m
    expect(qty()).toBeCloseTo(3, 9);
    run(setEarthClamps({ nodeId: splice, lapMm: 300 }));
    expect(qty()).toBeCloseTo(3.5, 9);
  });
  it('neosazená svorka zůstane prázdnou pozicí a do objednávky nejde', () => {
    run(setEarthClamps({ nodeId: splice, fitted: { B: false } }));
    expect(joint().clamps).toMatchObject({ planned: 2, fitted: 1, missing: ['B'] });
    expect(joint().clamps.bodies[1]).toMatchObject({ mark: 'B', axisMm: 150, fitted: false });
    expect(joint().issues).toEqual(['clampMissing']);
    expect(earthingPurchase(p()).lines[0]!.qty).toBe(3);
    run(setEarthClamps({ nodeId: splice, fitted: { B: true } }));
    expect(p().earthwork!.joints[splice]!.clamps).toBeUndefined();
  });
  it('posun svorky ukáže překryv a vrácení ho zruší', () => {
    run(setEarthClamps({ nodeId: splice, axes: { B: 75 } }));
    expect(joint().clamps.overlaps).toEqual([{ a: 'A', b: 'B', byMm: 15 }]);
    run(setEarthClamps({ nodeId: splice, reset: true }));
    expect(joint().issues).toEqual([]);
    expect(() => run(setEarthClamps({ nodeId: splice, axes: { C: 10 } }))).toThrow('Svorka C');
  });
  it('vodič širší než svorka má přesný rozdíl', () => {
    const { clamp } = p().earthwork!.details[0]!;
    run(saveEarthDetail({ id: detailId(), clamp: { ...clamp!, maxWidthMm: 25 } }));
    expect(joint().clamps.wide).toEqual([{ material: STRIP, widthMm: 30, maxMm: 25, byMm: 5 }]);
  });
  it('zamčený vodič přesah nezmění, převezme ho druhý', () => {
    const { edgeIds, otherId } = lapBearer(p(), splice);
    run(setRouteEdgeLocked({ id: edgeIds[0]!, locked: true }));
    expect(() => run(setEarthClamps({ nodeId: splice, lapMm: 250 }))).toThrow('zamčený');
    // polohu svorky zámek vodiče nebrzdí
    run(setEarthClamps({ nodeId: splice, axes: { A: 60 } }));
    const laps = () => earthLaps(p());
    const [first, second] = [laps().get(edgeIds[0]!)!, laps().get(otherId!) ?? 0];
    run(setEarthClamps({ nodeId: splice, lapMm: 250, other: true }));
    expect(joint().clamps.lapMm).toBe(250);
    expect(laps().get(edgeIds[0]!)).toBe(first);
    expect(laps().get(otherId!)! - second).toBe(50);
  });
  it('předvolba dvou svorek je dá do čtvrtin přesahu; jeden výrobek se dvěma šrouby je jeden kus', () => {
    const { clamp } = p().earthwork!.details[0]!;
    run(saveEarthDetail({ id: detailId(), clamp: { ...clamp!, count: 1 }, axesMm: [100] }));
    expect(joint().clamps).toMatchObject({ planned: 1, gaps: [], fits: true });
    expect(earthingPurchase(p()).lines[0]!.qty).toBe(2);
    run(setEarthClamps({ nodeId: splice, pair: true }));
    expect(joint().clamps.bodies.map((x) => x.axisMm)).toEqual([50, 150]);
  });
  it('bez přesahu u odbočky se souběh nevymýšlí a neznámá poloha je neověřená', () => {
    run(saveEarthDetail({ id: detailId(), lapMm: null, axesMm: [] }));
    expect(joint(tee).clamps).toMatchObject({ layout: 'across', fits: null, unknown: [] });
    expect(joint().clamps).toMatchObject({ layout: 'along', fits: null, unknown: ['lap', 'axis'] });
  });
  it('ohyb bez spoje svorky nemá', () => {
    run(setEarthJoint({ nodeId: splice, split: false }));
    expect(earthingNetwork(p()).joints).toHaveLength(1);
    expect(earthingPurchase(p()).lines[0]!.qty).toBe(2);
  });
  it('profil se čte jen z jednoznačného označení', () => {
    expect(conductorProfile(STRIP)).toEqual({ shape: 'strip', widthMm: 30, heightMm: 4 });
    expect(conductorProfile(WIRE)).toEqual({ shape: 'wire', widthMm: 10, heightMm: 10 });
    expect(conductorProfile('FeZn 10 mm')?.shape).toBe('wire');
    for (const v of ['CYA 1 × 16', 'CYA 16 mm²', 'CY 25', null])
      expect(conductorProfile(v)).toBeNull();
  });
});

describe('pravidla pro svorky (#305)', () => {
  it('projekt 2 ks: chybějící, přesný a nadbytečný počet normu nepotvrdí', () => {
    rule();
    const { clamp } = p().earthwork!.details[0]!;
    const count = (n: number) =>
      run(saveEarthDetail({ id: detailId(), clamp: { ...clamp!, count: n } }));
    const seen = [1, 2, 3].map((n) => {
      count(n);
      const { results, norm } = joint().rules;
      return [results[0]!.state, results[0]!.have, norm];
    });
    expect(seen).toEqual([
      ['under', 1, 'unverified'],
      ['ok', 2, 'unverified'],
      ['over', 3, 'unverified'],
    ]);
    count(1);
    expect(joint().issues).toContain('ruleUnder');
  });
  it('normové pravidlo se použije až s úplným podkladem a pro správné provedení', () => {
    rule({ origin: 'norm', name: 'Zkušební norma' });
    expect(joint().rules).toMatchObject({ results: [], norm: 'unverified' });
    expect(joint().rules.idle[0]!.gaps).toEqual(
      expect.arrayContaining(['document', 'edition', 'article', 'verifiedOn', 'places', 'lps']),
    );
    const source = {
      ...{ document: 'Zkušební norma', edition: '1. vydání', changes: 'bez změn', article: '1.2' },
      ...{ effective: '2026-01-01', scope: 'zkouška', author: 'Technik', verifiedOn: '2026-12-31' },
    };
    run(saveEarthRule({ id: lastRule().id, source, places: ['soil'], lps: false }));
    expect(joint().rules.norm).toBe('ok');
    // jiné prostředí nebo druh spoje pravidlo nekryje
    run(saveEarthRule({ id: lastRule().id, places: ['concrete'] }));
    expect(joint().rules.norm).toBe('unverified');
    run(saveEarthRule({ id: lastRule().id, places: ['soil'], joints: ['cross'] }));
    expect(joint().rules.norm).toBe('unverified');
  });
  it('rozdílné počty se ohlásí jako rozpor, žádný se nevybere', () => {
    rule();
    rule({ origin: 'maker', name: 'Výrobce', value: 1, source: { document: 'List ZK 1' } });
    expect(joint().rules.conflict.map((x) => x.value)).toEqual([2, 1]);
    expect(joint().issues).toEqual(['ruleConflict']);
    run(saveEarthRule({ id: lastRule().id, on: false }));
    expect(joint().issues).toEqual([]);
  });
  it('neznámá rozteč závazný požadavek neověří', () => {
    rule({ param: 'gapMm', value: 50, name: 'Mezera' });
    expect(joint().rules.results[0]).toMatchObject({ have: 60, state: 'ok' });
    run(setEarthClamps({ nodeId: splice, axes: { B: null } }));
    expect(joint().rules.results[0]).toMatchObject({ have: null, state: 'unknown' });
    expect(joint().issues).toEqual(['ruleUnknown']);
  });
  it('jiné provedení má výjimku, jen když je doložené', () => {
    rule();
    run(saveEarthDetail({ ...single, source: '' }));
    const other = p().earthwork!.details.at(-1)!.id;
    run(saveEarthRule({ id: lastRule().id, except: [other] }));
    run(setEarthJoint({ nodeId: splice, detailId: other }));
    expect(joint().issues).toContain('ruleUnder');
    run(saveEarthDetail({ id: other, source: 'Statický posudek 7' }));
    expect(joint().issues).not.toContain('ruleUnder');
    expect(joint().rules.except).toHaveLength(1);
    // svařený spoj není spoj ze svorek
    run(saveEarthDetail({ id: other, source: '', clamp: null }));
    expect(joint().rules.case.joints).toEqual(['welded']);
    expect(joint().rules.results).toEqual([]);
  });
  it('změna vodiče na drát změní druh odbočky', () => {
    expect(joint(tee).rules.case).toMatchObject({ joints: ['teeStrip'], lps: false });
    expect(joint(tee).rules.case.places).toEqual(['soil', 'change']);
  });
  it('zapsaná kontrola pozná pozdější změnu', () => {
    run(checkEarthJoint({ nodeId: splice, on: '2026-12-31', by: 'Technik' }));
    expect(joint().checked).toEqual({ on: '2026-12-31', by: 'Technik', changed: [] });
    const { clamp } = p().earthwork!.details[0]!;
    run(saveEarthDetail({ id: detailId(), clamp: { ...clamp!, code: 'ZK 2' } }));
    expect(joint().checked!.changed).toEqual(['product']);
    expect(joint().issues).toEqual(['stale']);
    run(checkEarthJoint({ nodeId: splice, on: '2027-01-02' }));
    expect(joint().issues).toEqual([]);
    run(setEarthClamps({ nodeId: splice, lapMm: 160 }));
    expect(() => run(checkEarthJoint({ nodeId: splice, on: '2027-01-03' }))).toThrow('nálezy');
  });
});
const single = {
  ...{ name: 'Jedna svorka', kinds: ['splice' as const], lapMm: 100, materials: [STRIP] },
  clamp: { name: 'Jiná', code: '', count: 1, packSize: null },
  ...{ protection: { kind: 'none' as const }, environments: ['soil' as const] },
};

const report = () => earthingReport(p(), () => null);
describe('kóty, kontrola uzemnění a soubor (#304, #305)', () => {
  it('oprava kterékoli kóty dá stejnou geometrii jako zápis osy', () => {
    const j = joint();
    expect(clampDimEdit(j, 'lap', 180)).toEqual({ lapMm: 180 });
    const axes = (id: string, mm: number) => clampDimEdit(j, id, mm)?.axes;
    expect(axes('axis:A', 60)).toEqual({ A: 60 });
    expect(axes('edge:A:start', 40)).toEqual({ A: 60 });
    expect(axes('edge:B:end', 20)).toEqual({ B: 160 });
    expect(axes('step:A-B', 110)).toEqual({ B: 160 });
    expect(axes('gap:A-B', 70)).toEqual({ B: 160 });
    expect(clampDimEdit(j, 'axis:C', 60)).toBeNull();
  });
  it('kontrola uzemnění má stejný stav jako spoj a vadný spoj zastaví cenu nářezu', () => {
    const codes = () => report().issues.map((x) => x.code);
    expect(report().clamps).toMatchObject({ joints: 2, planned: 4, fitted: 4 });
    expect(codes()).not.toContain('clampFit');
    run(setEarthClamps({ nodeId: splice, lapMm: 160 }));
    expect(codes()).toContain('clampFit');
    expect(report().issues.find((x) => x.code === 'clampFit')).toMatchObject({
      nodeId: splice,
    });
  });
  it('soubor .edc vrátí svorky, požadavky i zápis kontroly; zápis nemění revizi výkresu', () => {
    rule();
    run(setEarthClamps({ nodeId: splice, axes: { B: 145 } }));
    const before = foundationRevision(p());
    run(checkEarthJoint({ nodeId: splice, on: '2026-06-01', by: 'Revizní technik' }));
    expect(foundationRevision(p())).toBe(before);
    const again = loadEdc(saveEdc(p())).project;
    expect(again).toEqual(p());
    expect(earthingNetwork(again).joints.map((x) => x.clamps)).toEqual(
      earthingNetwork(p()).joints.map((x) => x.clamps),
    );
    run(setEarthClamps({ nodeId: splice, axes: { B: 150 } }));
    expect(foundationRevision(p())).not.toBe(before);
  });
});
