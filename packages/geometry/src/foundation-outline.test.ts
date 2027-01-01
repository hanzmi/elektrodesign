import {
  type Command,
  type Point,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveBlockType,
  saveFoundationFeature,
  saveMeshLayer,
  saveMeshSheet,
  setFoundation,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildingModel } from './building-model';
import { addWalls } from './commands';
import { foundationTakeoff } from './foundation';
import { foundationMeshes, meshSetup, snapMeshPiece } from './foundation-mesh';
import {
  closeFoundationOutline,
  moveFoundationSide,
  outlineDiagonals,
  outlineGaps,
} from './foundation-outline';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const rect = (x: number, y: number, w: number, h: number): Point[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];
const walls = (points: Point[], closed: boolean) =>
  run(
    addWalls({
      ...{ floorId: p.floorOrder[0]!, points, closed },
      ...{ thicknessMm: 300, heightMm: 2700, type: 'exterior' },
    }),
  );
const slab = { thicknessMm: 200, overhangMm: 0, concrete: '', mesh: 'KARI', meshLayers: 1 };

beforeEach(() => {
  ids = createSeededIdGenerator(3);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
});

describe('obrys desky', () => {
  it('neuzavřený půdorys ukáže dva volné konce a spojnice uzavře jen obrys', () => {
    walls(rect(0, 0, 10_000, 8000), false);
    run(setFoundation({ slab }));
    const { ends, gaps } = outlineGaps(p);
    expect(ends).toHaveLength(2);
    expect(gaps).toMatchObject([{ mm: 8000 }]);
    run(closeFoundationOutline({}));
    expect(Object.keys(p.walls)).toHaveLength(3);
    const t = foundationTakeoff(p);
    expect(t.issues.some((x) => x.code === 'noOutline')).toBe(false);
    expect(t.slab!.areaM2).toBeCloseTo(10.3 * 8.3, 3);
    expect(outlineGaps(p).ends).toHaveLength(0);
    expect(() => run(closeFoundationOutline({}))).toThrow('volné konce');
  });
  it('posun strany změní přesah u stěny, u vlastního obrysu jeho tvar', () => {
    walls(rect(150, 150, 9700, 7700), true);
    run(setFoundation({ slab }));
    expect(foundationTakeoff(p).slab!.areaM2).toBeCloseTo(80, 6);
    run(moveFoundationSide({ side: 0, byMm: 100 }));
    const length = foundationTakeoff(p).slab!.areaM2;
    expect([80.8, 81]).toContain(Math.round(length * 1000) / 1000);
    expect(p.foundation!.slab!.overhangs).toHaveLength(1);
    run(moveFoundationSide({ side: 0, byMm: -100 }));
    expect(p.foundation!.slab!.overhangs).toHaveLength(0);
    run(setFoundation({ outline: { kind: 'own', polygons: [rect(0, 0, 10_000, 8000)] } }));
    run(moveFoundationSide({ side: 1, byMm: 500 }));
    expect(foundationTakeoff(p).slab!.areaM2).toBeCloseTo(84, 6);
    expect(() => run(moveFoundationSide({ side: 1, byMm: -20_000 }))).toThrow('zrušil');
    expect(() => run(moveFoundationSide({ side: 9, byMm: 1 }))).toThrow('neexistuje');
  });
  it('úhlopříčky obdélníku jsou dvě stejné, jinde jen nejdelší', () => {
    expect(outlineDiagonals(rect(0, 0, 4000, 3000)).map((x) => x.mm)).toEqual([5000, 5000]);
    const l = [...rect(0, 0, 4000, 3000).slice(0, 3), { x: 2000, y: 3000 }, { x: 0, y: 1000 }];
    expect(outlineDiagonals(l)).toMatchObject([{ mm: 5000 }]);
  });
  it('otvor u okraje je vidět i ve 3D a řezu', () => {
    run(setFoundation({ outline: { kind: 'own', polygons: [rect(0, 0, 10_000, 8000)] }, slab }));
    run(
      saveFoundationFeature({
        kind: 'opening',
        name: 'Šachta',
        shape: { kind: 'rect', x: 0, y: 4000, widthMm: 2000, lengthMm: 1000, rotationDeg: 0 },
      }),
    );
    const [plate] = buildingModel(p).solids.filter((x) => x.kind === 'baseSlab');
    expect(plate!.polygon).toHaveLength(8);
    expect(plate!.holes).toHaveLength(0);
  });
});

describe('detaily sítě', () => {
  beforeEach(() => {
    run(setFoundation({ outline: { kind: 'own', polygons: [rect(0, 0, 4000, 2000)] }, slab }));
    for (const name of ['Dům', 'Garáž'])
      run(
        saveMeshSheet({
          ...{ name, lengthMm: 3000, widthMm: 2000, pitchLMm: 150, pitchWMm: 150 },
          ends: { l0: 75, l1: 75, w0: 100, w1: 100 },
        }),
      );
  });
  const layer = (sheet: number, extent: Point[] | null) => {
    run(
      saveMeshLayer({
        ...{ name: `V${sheet}`, sheetId: p.foundation!.sheets[sheet]!.id, edgeCoverMm: 0, extent },
        overlap: { unit: 'mesh', rule: 'edges', l: 2, w: 2 },
      }),
    );
    return p.foundation!.meshes.at(-1)!.id;
  };
  const piece = (u: number, c: object = {}) => ({
    ...{ sheet: u ? 2 : 1, stock: null, sx: 0, sy: 0, l: 3000, w: 2000, u, v: 0, rotated: false },
    ...c,
  });
  it('dvě různé sítě vedle sebe čekají na potvrzený detail', () => {
    const a = layer(0, rect(0, 0, 3000, 2000));
    const b = layer(1, rect(3000, 0, 1000, 2000));
    run(saveMeshLayer({ id: a, pieces: [piece(0)] }));
    const state = () => foundationMeshes(p).find((x) => x.layer.id === a)!;
    expect(state().check!.issues).toEqual([]);
    expect(state().joins).toMatchObject([{ layerId: b, differs: true, gapMm: 0, note: null }]);
    expect(state().done).toBe(false);
    // detail stačí u jedné z vrstev
    run(saveMeshLayer({ id: b, joins: [{ layerId: a, note: 'Přesah 2 oka podle D.1.2' }] }));
    expect(state().done).toBe(true);
    expect(() => run(saveMeshLayer({ id: b, joins: [{ layerId: b, note: 'x' }] }))).toThrow(
      'Sousední',
    );
  });
  it('styk mimo povolenou oblast se ohlásí i s délkou', () => {
    const a = layer(0, null);
    run(saveMeshLayer({ id: a, pieces: [piece(0), piece(2700, { l: 1300 })] }));
    const issues = () => foundationMeshes(p)[0]!.check!.issues;
    expect(issues()).toEqual([]);
    run(saveMeshLayer({ id: a, jointAreas: [rect(2000, 0, 1500, 1500)] }));
    expect(issues()).toMatchObject([{ code: 'area', mm: 500 }]);
    run(saveMeshLayer({ id: a, jointAreas: [rect(2000, 0, 1500, 2000)] }));
    expect(issues()).toEqual([]);
    run(saveMeshLayer({ id: a, jointAreas: [] }));
    expect(p.foundation!.meshes[0]!.jointAreas).toBeUndefined();
  });
  it('síť prochází malým prostupem: dráty se spočítají a nic se nevyřeže', () => {
    const a = layer(0, rect(0, 0, 3000, 2000));
    run(saveMeshLayer({ id: a, pieces: [piece(0)] }));
    run(
      saveFoundationFeature({
        ...{ kind: 'opening', name: 'Kanalizace', cutsMesh: false },
        shape: { kind: 'rect', x: 1050, y: 1000, widthMm: 200, lengthMm: 200, rotationDeg: 0 },
      }),
    );
    const [x] = foundationMeshes(p);
    // podélně dráty po 150 mm od 75 (975 a 1125), napříč od 100 (1000)
    expect(x!.openings).toMatchObject([{ name: 'Kanalizace', wires: 3, note: null }]);
    expect(x!.areaM2).toBeCloseTo(6, 6);
    expect(x!.done).toBe(true);
    const f = p.foundation!.features[0]!;
    run(saveFoundationFeature({ id: f.id, meshDetail: 'Přidat 2 × ø 10' }));
    expect(foundationMeshes(p)[0]!.openings[0]!.note).toBe('Přidat 2 × ø 10');
  });
  it('tažený díl se přichytí k přesahu dvou ok', () => {
    layer(0, null);
    const s = meshSetup(p, p.foundation!.meshes[0]!);
    const pieces = [
      { ...piece(0), locked: false },
      { ...piece(2000), locked: false },
    ];
    expect(snapMeshPiece(s, pieces, 1, { u: 2690, v: 7 }, 30)).toEqual({ u: 2700, v: 0 });
    expect(snapMeshPiece(s, pieces, 1, { u: 2444, v: 704 }, 30)).toEqual({ u: 2440, v: 700 });
  });
});
it('typ tvárnice převzatý bez id je nová kopie', () => {
  const type = { name: 'ZB', heightMm: 250, widthMm: 300 };
  const normal = { kind: 'normal' as const, code: '', lengthMm: 500, cavities: null };
  const pieces = [{ ...normal, groovesL: null, fill: null, perPallet: null, stock: 0 }];
  run(saveBlockType({ ...type, pieces }));
  const { id, ...copy } = p.foundation!.blockTypes[0]!;
  run(saveBlockType({ ...copy, name: 'Kopie' }));
  expect(p.foundation!.blockTypes.map((x) => x.name)).toEqual(['ZB', 'Kopie']);
  expect(p.foundation!.blockTypes[1]!.id).not.toBe(id);
});
