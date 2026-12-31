import {
  type Command,
  type MeshLayer,
  type MeshSheet,
  type Point,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveFoundationFeature,
  saveMeshLayer,
  saveMeshSheet,
  setFoundation,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { checkMesh, foundationMeshes, meshSetup, wireEnds } from './foundation-mesh';
import { proposeLayer, proposeMesh } from './foundation-mesh-plan';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const rect = (x: number, y: number, w: number, h: number): Point[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];
const slab = (...polygons: Point[][]) =>
  run(
    setFoundation({
      outline: { kind: 'own', polygons },
      slab: { thicknessMm: 150, overhangMm: 0, concrete: 'C20/25', mesh: 'KARI', meshLayers: 1 },
    }),
  );
const mesh = (sheet: Partial<MeshSheet> = {}, layer: Partial<MeshLayer> = {}) => {
  run(
    saveMeshSheet({
      name: 'Síť',
      lengthMm: 3000,
      widthMm: 2000,
      pitchLMm: 150,
      pitchWMm: 150,
      ...sheet,
    }),
  );
  run(
    saveMeshLayer({
      name: 'Spodní',
      sheetId: p.foundation!.sheets.at(-1)!.id,
      edgeCoverMm: 0,
      overlap: { unit: 'mesh', rule: 'edges', l: 2, w: 2 },
      ...layer,
    }),
  );
  return p.foundation!.meshes.at(-1)!;
};
const setup = () => meshSetup(p, p.foundation!.meshes.at(-1)!);
const lay = () => proposeMesh(setup());

beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  slab(rect(0, 0, 5700, 3700));
});

describe('přesahy', () => {
  it('dvě oka po 100 a 150 mm jsou 200 a 300 mm', () => {
    mesh({ pitchLMm: 100, pitchWMm: 150 });
    expect(setup().laps).toMatchObject({ l: { edgeMm: 200 }, w: { edgeMm: 300 } });
  });
  it('300 mm mezi dráty s konci 25 a 35 mm je 360 mm mezi hranami', () => {
    mesh(
      { ends: { l0: 25, l1: 35, w0: 25, w1: 25 } },
      { overlap: { unit: 'mm', rule: 'wires', l: 300, w: 300 } },
    );
    expect(setup().laps!.l).toEqual({ requiredMm: 300, edgeMm: 360, wireMm: 300 });
  });
  it('přesah větší než tabule návrh zastaví a řekne směr', () => {
    mesh({}, { overlap: { unit: 'mm', rule: 'edges', l: 300, w: 2000 } });
    expect(setup().tooBig).toEqual([{ side: 'w', lapMm: 2000, sizeMm: 2000 }]);
    expect(lay().variants).toEqual([]);
  });
  it('bez údajů neurčí nic a řekne, co chybí', () => {
    mesh({ pitchLMm: null }, { edgeCoverMm: null });
    expect(setup().missing).toEqual(['pitch', 'edgeCover']);
    run(saveMeshLayer({ name: 'Horní' }));
    expect(setup().missing).toEqual(['sheet', 'edgeCover']);
    expect(lay().variants).toEqual([]);
  });
  it('rozteče a konce musí dát rozměr tabule, dráty se počítají i po řezu', () => {
    mesh({ ends: { l0: 75, l1: 75, w0: 25, w1: 30 } });
    const { sheet, mismatch } = setup();
    expect(mismatch).toEqual([{ side: 'w', restMm: -5 }]);
    expect(wireEnds(sheet!, 'l', 0, 3000)).toEqual({ start: 75, end: 75 });
    expect(wireEnds(sheet!, 'l', 1000, 500)).toEqual({ start: 125, end: 75 });
  });
  it('plocha pokládky je bez krytí, otvorů a výluk', () => {
    run(
      saveFoundationFeature({
        kind: 'opening',
        cutsMesh: true,
        shape: { kind: 'rect', x: 2000, y: 2000, widthMm: 500, lengthMm: 500, rotationDeg: 0 },
      }),
    );
    mesh({}, { edgeCoverMm: 50, exclusions: [rect(4000, 1000, 1000, 1000)] });
    expect(setup().slabM2).toBeCloseTo(21.09 - 0.25, 6);
    expect(setup().areaM2).toBeCloseTo(5.6 * 3.6 - 0.6 * 0.6 - 1, 6);
  });
});

describe('pokládka', () => {
  it('5,7 × 3,7 m pokryjí čtyři celé tabule 3 × 2 m bez prořezu', () => {
    mesh();
    const { variants, lowerBound } = lay();
    expect(lowerBound).toBe(4);
    expect(variants).toHaveLength(1);
    expect(variants[0]).toMatchObject({
      cuts: 0,
      check: {
        issues: [],
        sheets: 4,
        sheetM2: 24,
        wasteM2: expect.closeTo(0, 6),
        lapM2: expect.closeTo(2.91, 6),
      },
    });
    // po uložení je vrstva hotová a chybějící milimetr ji zneplatní
    const { id } = p.foundation!.meshes[0]!;
    run(saveMeshLayer({ id, pieces: variants[0]!.pieces }));
    expect(foundationMeshes(p)[0]!.done).toBe(true);
    slab(rect(0, 0, 5701, 3700));
    expect(foundationMeshes(p)[0]).toMatchObject({
      done: false,
      check: { issues: [{ code: 'missing', sizeMm: expect.closeTo(1, 6) }] },
    });
  });
  it('mezi dráty vyjde požadavek i po kontrole skutečných poloh drátů', () => {
    slab(rect(0, 0, 7000, 4600));
    mesh(
      { ends: { l0: 25, l1: 125, w0: 25, w1: 25 }, pitchWMm: 150 },
      { overlap: { unit: 'mesh', rule: 'wires', l: 2, w: 2 }, allowRotate: true },
    );
    const { variants } = lay();
    expect(variants[0]!.check.issues).toEqual([]);
    // odříznutý začátek posune první drát a styk nevyhoví, i když se hrany kryjí stejně
    const { pieces } = variants[0]!;
    const right = pieces.findIndex((x) => !x.rotated && x.u > 0);
    const cut = pieces.map((x, i) => (i === right ? { ...x, sx: 60, l: x.l - 60 } : x));
    expect(checkMesh(setup(), pieces).issues).toEqual([]);
    expect(checkMesh(setup(), cut).issues).toContainEqual(
      expect.objectContaining({ code: 'lap', needMm: 300, haveMm: expect.closeTo(210, 6) }),
    );
  });
  it('dva obdélníky 1,5 × 2 m jsou z jedné tabule; jiný směr drátů to vyloučí', () => {
    slab(rect(0, 0, 1500, 2000), rect(5000, 0, 1500, 2000));
    mesh();
    expect(lay().variants[0]).toMatchObject({
      cuts: 1,
      check: { sheets: 1, issues: [], wasteM2: expect.closeTo(0, 6) },
    });
    slab(rect(0, 0, 1500, 2000), rect(5000, 0, 2000, 1500));
    expect(lay().variants[0]!.check.sheets).toBe(2);
    const { id } = p.foundation!.meshes[0]!;
    run(saveMeshLayer({ id, allowRotate: true }));
    expect(lay().variants[0]!.check).toMatchObject({ sheets: 1, issues: [] });
    // zbytek ze skladu nahradí nákup
    const sheetId = p.foundation!.sheets[0]!.id;
    run(saveMeshSheet({ id: sheetId, stock: [{ lengthMm: 1500, widthMm: 2000, count: 1 }] }));
    slab(rect(0, 0, 1500, 2000));
    expect(lay().variants[0]!.check).toMatchObject({ sheets: 0, stock: 1, issues: [] });
  });
  it('půdorys L s otvorem projde kontrolou a opakovaný běh dá totéž', () => {
    slab([
      { x: 0, y: 0 },
      { x: 11_000, y: 0 },
      { x: 11_000, y: 5000 },
      { x: 6000, y: 5000 },
      { x: 6000, y: 9000 },
      { x: 0, y: 9000 },
    ]);
    run(
      saveFoundationFeature({
        kind: 'opening',
        cutsMesh: true,
        shape: { kind: 'circle', x: 3000, y: 3000, diameterMm: 600 },
      }),
    );
    mesh({}, { edgeCoverMm: 40, allowRotate: true, minCutMm: 300 });
    const started = performance.now();
    const one = lay();
    expect(performance.now() - started).toBeLessThan(3000);
    for (const v of one.variants) expect(v.check.issues).toEqual([]);
    expect(one.variants[0]!.check.sheets).toBeGreaterThanOrEqual(one.lowerBound);
    expect(one.variants[0]!.check.sheets).toBeLessThanOrEqual(18);
    expect(lay()).toEqual(one);
  });
  it('druhá vrstva má styky posunuté a natočená deska vyjde stejně', () => {
    slab(rect(0, 0, 9000, 6000));
    const first = mesh({}, { angleDeg: 0 });
    run(saveMeshLayer({ id: first.id, pieces: lay().variants[0]!.pieces }));
    run(saveMeshLayer({ ...first, id: undefined, name: 'Horní', pieces: [], jointShiftMm: 300 }));
    const joints = foundationMeshes(p)[0]!.check!.joints;
    expect(joints.length).toBeGreaterThan(0);
    const same = checkMesh(setup(), p.foundation!.meshes[0]!.pieces, joints);
    expect(same.issues).toMatchObject([{ code: 'shift', haveMm: 0 }]);
    expect(proposeMesh(setup(), joints).variants[0]!.check.issues).toEqual([]);

    const c = Math.cos(Math.PI / 6);
    const turned = rect(0, 0, 9000, 6000).map(({ x, y }) => ({
      x: x * c - y / 2,
      y: x / 2 + y * c,
    }));
    slab(turned);
    run(saveMeshLayer({ ...first, id: undefined, name: 'Šikmo', angleDeg: 30 }));
    expect(lay().variants[0]!.check.issues).toEqual([]);
  });
  it('zbytek ze skladu použije jen jedna vrstva', () => {
    const first = mesh({ stock: [{ lengthMm: 3000, widthMm: 2000, count: 3 }] });
    run(saveMeshLayer({ id: first.id, pieces: proposeLayer(p, first.id).variants[0]!.pieces }));
    expect(foundationMeshes(p)[0]!.check).toMatchObject({ sheets: 1, stock: 3, issues: [] });
    run(saveMeshLayer({ ...first, id: undefined, name: 'Horní', pieces: [] }));
    const top = p.foundation!.meshes[1]!.id;
    const next = proposeLayer(p, top).variants[0]!;
    expect(next.check).toMatchObject({ sheets: 4, stock: 0, issues: [] });
    // zkopírovaná pokládka by tři zbytky použila podruhé
    run(saveMeshLayer({ id: top, pieces: p.foundation!.meshes[0]!.pieces }));
    const [lower, upper] = foundationMeshes(p);
    expect(lower!.done).toBe(true);
    expect(upper!.done).toBe(false);
    expect(upper!.check!.issues.map((x) => x.code)).toEqual(['stock', 'stock', 'stock']);
  });
  it('zamčený díl zůstane na místě, krátký přesah se ohlásí', () => {
    slab(rect(0, 0, 9000, 5000));
    const { id } = mesh();
    const piece = {
      sheet: 1,
      stock: null,
      sx: 0,
      sy: 0,
      l: 3000,
      w: 2000,
      u: 3000,
      v: 1500,
      rotated: false,
      locked: true,
    };
    run(saveMeshLayer({ id, pieces: [piece] }));
    const [v] = lay().variants;
    expect(v!.check.issues).toEqual([]);
    expect(v!.pieces[0]).toEqual(piece);
    // jen dva díly vedle sebe s přesahem 100 místo 300 mm
    slab(rect(0, 0, 5900, 2000));
    const two = [0, 2900].map((u, i) => ({ ...piece, u, v: 0, sheet: i + 1 }));
    expect(checkMesh(setup(), two).issues).toMatchObject([
      { code: 'lap', piece: 0, haveMm: 100, needMm: 300 },
      { code: 'lap', piece: 1, haveMm: 100, needMm: 300 },
    ]);
    // tentýž kus tabule nejde použít dvakrát
    const twice = two.map((x) => ({ ...x, sheet: 1 }));
    expect(checkMesh(setup(), twice).issues.map((x) => x.code)).toContain('source');
  });
  it('po zmenšení desky díl přes okraj ohlásí, výřez u otvoru ne', () => {
    slab(rect(0, 0, 5700, 3700));
    mesh();
    const pieces = lay().variants[0]!.pieces;
    slab(rect(0, 0, 5700, 3000));
    const { issues } = checkMesh(setup(), pieces);
    expect(issues.map((x) => x.code)).toEqual(['over', 'over']);
    expect(issues[0]).toMatchObject({ sizeMm: expect.closeTo(700, 6) });
    expect(checkMesh(setup(), lay().variants[0]!.pieces).issues).toEqual([]);
  });
  it('bez řezání navrhne jen to, co vyjde z celých tabulí', () => {
    mesh({}, { allowCuts: false });
    expect(lay().variants[0]!.check).toMatchObject({ sheets: 4, issues: [] });
    slab(rect(0, 0, 2500, 1500));
    expect(lay().variants).toEqual([]);
  });
});
