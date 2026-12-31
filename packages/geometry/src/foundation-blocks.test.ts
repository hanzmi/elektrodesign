import {
  type Command,
  type FormBlockType,
  type Project,
  addBlockWalls,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  joinFoundationSegments,
  removeBlockType,
  removeFoundationStrip,
  saveBlockType,
  saveBlockWalls,
  saveFoundationStrip,
  setFoundation,
  splitFoundationSegment,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { addWalls } from './commands';
import { foundationTakeoff } from './foundation';
import { blockRise, blockRowsTo, foundationBlocks } from './foundation-blocks';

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
const types = () => p.foundation!.blockTypes;
const strip = () => p.foundation!.strips[0]!;
const places = () =>
  strip().wallIds.map((runId) => ({ kind: 'strip' as const, stripId: strip().id, runId }));
const blocks = () => foundationBlocks(p);
const codes = () => [...new Set(blocks().issues.map((x) => x.code))];

beforeEach(() => {
  ids = createSeededIdGenerator(1);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  run(
    addWalls({
      floorId: p.floorOrder[0]!,
      points: [
        { x: 0, y: 0 },
        { x: 10_000, y: 0 },
        { x: 10_000, y: 8000 },
        { x: 0, y: 8000 },
      ],
      closed: true,
      thicknessMm: 300,
      heightMm: 2700,
      type: 'exterior',
    }),
  );
  const wallIds = Object.values(p.walls).map((w) => w.id);
  run(saveFoundationStrip({ name: 'Pas', widthMm: 600, heightMm: 500, topMm: -800, wallIds }));
  run(saveBlockType({ name: 'T30', heightMm: 250, widthMm: 300, pieces: [normal] }));
});

describe('výška řad', () => {
  const t = (c: Partial<FormBlockType> = {}) => ({ ...types()[0]!, ...c });
  it('tři řady bez spár a se spárami a zakládací vrstvou', () => {
    expect(-800 + blockRise(t(), 3)).toBe(-50);
    expect(-800 + blockRise(t({ beddingMm: 20, bedJointMm: 2 }), 3)).toBe(-26);
  });
  it('do cíle 640 mm se vejdou dvě celé řady a zbývá 140 mm', () => {
    expect(blockRowsTo(t(), 640)).toEqual({ rows: 2, leftMm: 140 });
    expect(blockRowsTo(t(), 750)).toEqual({ rows: 3, leftMm: 0 });
    expect(blockRowsTo(t({ beddingMm: 20, bedJointMm: 2 }), 774)).toEqual({ rows: 3, leftMm: 0 });
    expect(blockRowsTo(t(), 200)).toEqual({ rows: 0, leftMm: 200 });
  });
});

describe('bednění nad pasem', () => {
  it('stojí na pasu, má řady a rohy a hlásí jen to, co je špatně', () => {
    run(addBlockWalls({ typeId: types()[0]!.id, places: places(), rows: 3 }));
    const { walls, issues } = blocks();
    expect(issues).toEqual([]);
    expect(walls).toHaveLength(4);
    expect(walls[0]!.rows).toEqual([
      { z0: -800, z1: -550 },
      { z0: -550, z1: -300 },
      { z0: -300, z1: -50 },
    ]);
    expect(walls[0]!.shape).toMatchObject({ topMm: -50, sides: { left: 150, right: 150 } });
    // cíl 640 mm: třetí řada ani řez se nepřidá, jen se ukáže rozdíl
    run(saveBlockWalls({ ids: walls.map((x) => x.wall.id), rows: 2, targetMm: -160 }));
    expect(blocks().walls[0]!.target).toEqual({ rows: 2, leftMm: 140 });
    expect(blocks().issues[0]).toMatchObject({ code: 'target', mm: 140 });
    expect(blocks().walls[0]!.rows).toHaveLength(2);
  });

  it('lícuje s hranou pasu a hlásí vyložení i kolizi s deskou', () => {
    run(setFoundation({ slab: slab(100) }));
    run(addBlockWalls({ typeId: types()[0]!.id, places: places().slice(0, 1), rows: 2 }));
    const { id } = p.foundation!.blockWalls[0]!;
    expect(blocks().walls[0]!.slabGapMm).toBe(200);
    run(saveBlockWalls({ ids: [id], align: 'left' }));
    expect(blocks().walls[0]!.shape!.sides).toEqual({ left: 0, right: 300 });
    expect(codes()).toEqual([]);
    run(saveBlockWalls({ ids: [id], align: 'right', offsetMm: 50 }));
    expect(blocks().walls[0]!.shape!.sides).toEqual({ left: 350, right: -50 });
    expect(codes()).toEqual(['overhang']);
    run(saveBlockWalls({ ids: [id], align: 'axis', offsetMm: 0, rows: 3 }));
    expect(blocks().issues).toEqual([expect.objectContaining({ code: 'slab', mm: 50 })]);
  });

  it('dělení a spojení úseku bednění neztratí', () => {
    run(addBlockWalls({ typeId: types()[0]!.id, places: places().slice(0, 1), rows: 2 }));
    const before = blocks().walls[0]!.lengthMm;
    run(splitFoundationSegment({ stripId: strip().id, wallId: strip().wallIds[0]!, atMm: 4000 }));
    expect(blocks().walls.map((x) => x.lengthMm)).toEqual([4000, before - 4000]);
    expect(codes()).toEqual([]);
    const segs = strip().segments.map((s) => s.id);
    // schod: druhá část stojí níž
    run(saveBlockWalls({ ids: [p.foundation!.blockWalls[1]!.id], rows: 3 }));
    expect(() => run(joinFoundationSegments({ stripId: strip().id, ids: segs }))).toThrow(
      /bednění/,
    );
    run(saveBlockWalls({ ids: [p.foundation!.blockWalls[1]!.id], rows: 2 }));
    run(joinFoundationSegments({ stripId: strip().id, ids: segs }));
    expect(blocks().walls.map((x) => x.lengthMm)).toEqual([before]);
  });

  it('otvory a zamčené kusy drží při dělení i spojení své místo', () => {
    const at = (fromMm: number, toMm: number) => ({
      ...{ name: 'O', bottomMm: -800, topMm: -550 },
      ...{ fromMm, toMm },
    });
    const kus = (atMm: number) => ({
      ...{ row: 1, lengthMm: 500, kind: 'normal' as const, code: '' },
      atMm,
    });
    const openings = [at(1000, 1500), at(3500, 4500)];
    const fixed = [kus(0), kus(5000)];
    run(
      addBlockWalls({
        ...{ typeId: types()[0]!.id, places: places().slice(0, 1), rows: 2 },
        ...{ openings, fixed, startExtMm: -200 },
      }),
    );
    run(splitFoundationSegment({ stripId: strip().id, wallId: strip().wallIds[0]!, atMm: 4200 }));
    const [a, b] = p.foundation!.blockWalls;
    // bednění začíná o 200 mm dál než pas, dělí se tedy v 4000 mm
    expect(a).toMatchObject({ openings: [openings[0], at(3500, 4000)], fixed: [kus(0)] });
    expect(b).toMatchObject({ openings: [at(0, 500)], fixed: [kus(1000)], startExtMm: 0 });
    run(joinFoundationSegments({ stripId: strip().id, ids: strip().segments.map((s) => s.id) }));
    expect(p.foundation!.blockWalls).toHaveLength(1);
    expect(p.foundation!.blockWalls[0]).toMatchObject({
      openings: [openings[0], at(3500, 4000), at(4000, 4500)],
      fixed,
      startExtMm: -200,
    });
  });

  it('místo ve štěrku pod deskou zabere jednou', () => {
    run(setFoundation({ slab: slab(100), layers: [{ name: 'Štěrk', thicknessMm: 200 }] }));
    const before = foundationTakeoff(p).layers[0]!.volumeM3;
    run(addBlockWalls({ typeId: types()[0]!.id, places: places(), rows: 2 }));
    // horní hrana −300, vrstva −300 až −100: nepotkají se
    expect(foundationTakeoff(p).layers[0]!.volumeM3).toBeCloseTo(before, 6);
    run(saveBlockWalls({ ids: p.foundation!.blockWalls.map((x) => x.id), rows: 1 }));
    run(saveFoundationStrip({ id: strip().id, topMm: -450 }));
    // řada −450 až −200 zabere 100 mm vrstvy; deska končí v líci stěny, tedy i tvárnice
    const lost = before - foundationTakeoff(p).layers[0]!.volumeM3;
    expect(lost).toBeCloseTo((10.3 * 8.3 - 9.7 * 7.7) * 0.1, 6);
    expect(foundationTakeoff(p).layers[0]!.displaced.strips).toBeCloseTo(lost, 6);
  });

  it('druhá stěna na stejném místě a smazaný pas se ohlásí', () => {
    run(addBlockWalls({ typeId: types()[0]!.id, places: places().slice(0, 1), rows: 2 }));
    expect(() =>
      run(addBlockWalls({ typeId: types()[0]!.id, places: places().slice(0, 1), rows: 2 })),
    ).toThrow(/už/);
    run(
      addBlockWalls({
        typeId: types()[0]!.id,
        rows: 1,
        places: [
          {
            kind: 'own',
            floorId: p.floorOrder[0]!,
            a: { x: 4000, y: 0 },
            b: { x: 4000, y: 2000 },
            baseMm: -800,
          },
        ],
      }),
    );
    expect(codes()).toEqual([]);
    run(
      addBlockWalls({
        typeId: types()[0]!.id,
        rows: 1,
        places: [
          {
            kind: 'own',
            floorId: p.floorOrder[0]!,
            a: { x: 1000, y: 0 },
            b: { x: 2000, y: 0 },
            baseMm: -700,
          },
        ],
      }),
    );
    expect(codes()).toEqual(['overlap']);
    run(removeFoundationStrip({ id: strip().id }));
    expect(codes()).toEqual(['lostStrip']);
  });

  it('typ místo pasu zůstane, ale souběh se ohlásí', () => {
    run(addBlockWalls({ typeId: types()[0]!.id, places: places().slice(0, 1), rows: 1 }));
    run(
      saveFoundationStrip({
        id: strip().id,
        blocks: { name: 'T', lengthMm: 500, heightMm: 250, concreteM3: null },
      }),
    );
    expect(codes()).toEqual(['replaces']);
  });
});

describe('typy tvárnic', () => {
  it('kopie a její změna nechá původní typ i jeho bednění být', () => {
    const [first] = types();
    run(addBlockWalls({ typeId: first!.id, places: places(), rows: 1 }));
    run(saveBlockType({ ...first!, id: undefined, name: 'T30 kopie' }));
    run(saveBlockType({ id: types()[1]!.id, heightMm: 200 }));
    expect(types()[0]).toEqual(first);
    expect(blocks().walls[0]!.shape!.topMm).toBe(-550);
    expect(() => run(removeBlockType({ id: first!.id }))).toThrow(/používá/);
    run(removeBlockType({ id: types()[1]!.id }));
    expect(types()).toHaveLength(1);
  });
  it('bez běžného kusu typ nejde uložit', () => {
    expect(() =>
      run(
        saveBlockType({
          name: 'X',
          heightMm: 250,
          widthMm: 300,
          pieces: [{ ...normal, kind: 'half' }],
        }),
      ),
    ).toThrow(/běžný kus/);
  });
});

function slab(thicknessMm: number) {
  return { thicknessMm, overhangMm: 0, concrete: '', mesh: '', meshLayers: 1 };
}
