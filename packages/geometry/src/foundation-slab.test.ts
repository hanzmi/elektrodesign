import {
  type Command,
  type Foundation,
  type FoundationShape,
  type Id,
  type Point,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  removeFoundationFeature,
  saveFoundationFeature,
  saveFoundationStrip,
  setFoundation,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildingModel } from './building-model';
import { addWalls } from './commands';
import { foundationTakeoff } from './foundation';
import { moveOutlineSide, offsetSides, shapePolygon } from './foundation-slab';
import { areaM2 } from './polygon';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const pts = (list: [number, number][]): Point[] => list.map(([x, y]) => ({ x, y }));
const box = (x: number, y: number, w: number, h: number) =>
  pts([
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ]);
const rect = (
  x: number,
  y: number,
  lengthMm: number,
  widthMm: number,
  rotationDeg = 0,
): FoundationShape => ({ kind: 'rect', x, y, widthMm: lengthMm, lengthMm: widthMm, rotationDeg });
const slab = (c: Partial<NonNullable<Foundation['slab']>> = {}) =>
  run(
    setFoundation({
      slab: { thicknessMm: 150, overhangMm: 0, concrete: 'C', mesh: '', meshLayers: 1, ...c },
    }),
  );
const own = (...polygons: Point[][]) => run(setFoundation({ outline: { kind: 'own', polygons } }));
const take = () => foundationTakeoff(p);
const codes = () => take().issues.map((x) => x.code);

beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  own(box(0, 0, 10_000, 8000));
  slab();
});

describe('otvory, kapsy a zesílení', () => {
  it('otvor 2 × 1 m, zesílení 4 m² a kapsa 1 m²: 12,05 m³', () => {
    run(
      saveFoundationFeature({
        kind: 'opening',
        shape: rect(2000, 2000, 2000, 1000),
        cutsLayers: false,
      }),
    );
    run(setFoundation({ layers: [{ name: 'Štěrk', thicknessMm: 200 }] }));
    expect(take().slab).toMatchObject({
      grossM2: expect.closeTo(80, 9),
      areaM2: expect.closeTo(78, 9),
      concreteM3: expect.closeTo(11.7, 9),
    });
    expect(take().layers[0]!.volumeM3).toBeCloseTo(16, 9);
    run(
      saveFoundationFeature({
        kind: 'thickening',
        shape: rect(7000, 2000, 2000, 2000),
        depthMm: 100,
      }),
    );
    expect(take().slab!.concreteM3).toBeCloseTo(12.1, 9);
    // zesílení vytlačí štěrk
    expect(take().layers[0]).toMatchObject({
      volumeM3: expect.closeTo(15.6, 9),
      displaced: { slab: expect.closeTo(0.4, 9), openings: 0, strips: 0 },
    });
    run(
      saveFoundationFeature({ kind: 'pocket', shape: rect(2000, 6000, 1000, 1000), depthMm: 50 }),
    );
    expect(take().slab!.concreteM3).toBeCloseTo(12.05, 9);
    expect(codes()).toEqual([]);
    const { id } = p.foundation!.features[2]!;
    run(removeFoundationFeature({ id }));
    expect(take().slab!.concreteM3).toBeCloseTo(12.1, 9);
  });
  it('překryv výřezů se odečte jednou, část mimo desku se ohlásí', () => {
    const cut = (shape: FoundationShape) =>
      run(saveFoundationFeature({ kind: 'opening', shape, cutsLayers: true, cutsMesh: true }));
    cut(rect(2000, 2000, 2000, 2000));
    cut(rect(3000, 2000, 2000, 2000));
    expect(take().slab!.areaM2).toBeCloseTo(80 - 6, 9);
    // výřez do okraje
    cut(rect(10_000, 4000, 1000, 1000, 90));
    expect(take().slab!.areaM2).toBeCloseTo(74 - 0.5, 9);
    expect(take().issues).toEqual([
      {
        code: 'featureOutside',
        featureId: p.foundation!.features[2]!.id,
        areaM2: expect.closeTo(0.5, 9),
      },
    ]);
  });
  it('kruh má přesnou plochu i po posunutí', () => {
    for (const [x, y] of [
      [3000, 3000],
      [4123.4, 5017.7],
    ] as const) {
      const poly = shapePolygon({ kind: 'circle', x, y, diameterMm: 1000 });
      expect(areaM2(poly)).toBeCloseTo(Math.PI / 4, 9);
      expect(
        Math.max(...poly.map((v) => Math.abs(Math.hypot(v.x - x, v.y - y) - 500))),
      ).toBeLessThan(0.4);
    }
  });
  it('neurčený dopad otvoru na vrstvy a síť se ohlásí, dokud ho uživatel neurčí', () => {
    run(saveFoundationFeature({ kind: 'opening', shape: rect(2000, 2000, 2000, 1000) }));
    expect(codes()).toEqual([]);
    slab({ mesh: 'KARI' });
    expect(codes()).toEqual(['featureImpact']);
    expect(take().slab!.meshM2).toBeCloseTo(80, 9);
    const { id } = p.foundation!.features[0]!;
    run(saveFoundationFeature({ id, cutsMesh: true }));
    expect(codes()).toEqual([]);
    expect(take().slab!.meshM2).toBeCloseTo(78, 9);
  });
  it('hloubka je povinná jen mimo otvor', () => {
    const shape = rect(2000, 2000, 1000, 1000);
    expect(() => run(saveFoundationFeature({ kind: 'pocket', shape }))).toThrow('hloubku');
    run(saveFoundationFeature({ kind: 'raise', shape, depthMm: 100 }));
    expect(take().slab!.concreteM3).toBeCloseTo(12.1, 9);
    const { id } = p.foundation!.features[0]!;
    run(saveFoundationFeature({ id, kind: 'opening' }));
    expect(p.foundation!.features[0]!.depthMm).toBeNull();
  });
  it('pas v otvoru desky zůstane, pod zesílením patří desce', () => {
    run(
      saveFoundationStrip({
        name: 'Pas',
        widthMm: 500,
        heightMm: 500,
        topMm: 0,
        axes: [{ floorId: p.floorOrder[0]!, a: { x: 1000, y: 4000 }, b: { x: 9000, y: 4000 } }],
      }),
    );
    // horních 150 mm leží v desce
    expect(take().strips[0]!.concreteM3).toBeCloseTo(8 * 0.5 * 0.35, 9);
    run(saveFoundationFeature({ kind: 'opening', shape: rect(3000, 4000, 1000, 1000) }));
    expect(take().strips[0]!.concreteM3).toBeCloseTo(8 * 0.5 * 0.35 + 0.5 * 0.15, 9);
    run(
      saveFoundationFeature({
        kind: 'thickening',
        shape: rect(7000, 4000, 1000, 1000),
        depthMm: 100,
      }),
    );
    expect(take().strips[0]!.concreteM3).toBeCloseTo(8 * 0.5 * 0.35 + 0.5 * 0.15 - 0.05, 9);
  });
  it('ve 3D má deska otvor a zesílení jako díly', () => {
    run(saveFoundationFeature({ kind: 'opening', shape: rect(2000, 2000, 2000, 1000) }));
    run(
      saveFoundationFeature({ kind: 'pocket', shape: rect(2000, 6000, 1000, 1000), depthMm: 50 }),
    );
    run(
      saveFoundationFeature({
        kind: 'thickening',
        shape: rect(7000, 2000, 2000, 2000),
        depthMm: 100,
      }),
    );
    const parts = buildingModel(p).solids.filter((s) => s.kind === 'baseSlab');
    expect(parts.map((s) => [s.z0, s.z1, s.holes.length])).toEqual([
      [-150, -50, 1],
      [-50, 0, 2],
      [-250, -150, 0],
    ]);
  });
});

describe('obrys', () => {
  it('přesah 100 mm na všech stranách dá 83,64 m²', () => {
    slab({ overhangMm: 100 });
    expect(take().slab!.areaM2).toBeCloseTo(83.64, 9);
    own(box(0, 0, 10_000, 8000).reverse());
    expect(take().slab!.areaM2).toBeCloseTo(83.64, 9);
  });
  it('dům a garáž zvlášť, tvar L a posun jedné strany', () => {
    const L = pts([
      [0, 0],
      [10_000, 0],
      [10_000, 4000],
      [4000, 4000],
      [4000, 8000],
      [0, 8000],
    ]);
    own(L, box(20_000, 0, 6000, 3000));
    expect(take().slab!.areaM2).toBeCloseTo(56 + 18, 9);
    // pravá strana L o 500 mm ven
    expect(areaM2(moveOutlineSide(L, 1, 500)!)).toBeCloseTo(56 + 4 * 0.5, 9);
    expect(offsetSides(L, () => -2500)).toBeNull();
  });
  it('překřížený nebo zaniklý obrys zastaví výpočet desky', () => {
    own(
      pts([
        [0, 0],
        [4000, 4000],
        [4000, 0],
        [0, 4000],
      ]),
    );
    expect(take()).toMatchObject({ slab: null, issues: [{ code: 'outlineBroken' }] });
    own(box(0, 0, 3000, 3000));
    slab({ overhangMm: -1600 });
    expect(take()).toMatchObject({ slab: null, issues: [{ code: 'outlineBroken' }] });
  });
  it('převezme vnější hranici pasů a přesah u jedné stěny', () => {
    run(
      addWalls({
        floorId: p.floorOrder[0]!,
        points: box(0, 0, 10_000, 8000),
        closed: true,
        thicknessMm: 300,
        heightMm: 2700,
        type: 'exterior',
      }),
    );
    const walls = Object.values(p.walls);
    run(setFoundation({ outline: { kind: 'strips' } }));
    expect(take().issues).toMatchObject([{ code: 'noStripOutline' }]);
    run(
      saveFoundationStrip({
        name: 'Pas',
        widthMm: 600,
        heightMm: 500,
        wallIds: walls.map((w) => w.id),
      }),
    );
    expect(take().slab!.areaM2).toBeCloseTo(10.6 * 8.6, 9);
    run(setFoundation({ outline: null }));
    expect(take().slab!.areaM2).toBeCloseTo(10.3 * 8.3, 9);
    const top = walls.find((w) => {
      const [a, b] = [p.wallNodes[w.startNode]!, p.wallNodes[w.endNode]!];
      return a.y === 0 && b.y === 0;
    })!.id as Id;
    slab({ overhangMm: 100, overhangs: [{ wallId: top, overhangMm: 400 }] });
    expect(take().slab!.areaM2).toBeCloseTo(10.5 * (8.3 + 0.1 + 0.4), 9);
    expect(take().sides.filter((s) => s.overhangMm === 400)).toMatchObject([{ wallId: top }]);
    expect(take().sides.every((s) => s.wallId)).toBe(true);
  });
});
