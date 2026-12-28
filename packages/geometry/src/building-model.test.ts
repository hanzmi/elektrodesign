import {
  type Command,
  type Id,
  type Masonry,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  setConduitLayers,
} from '@ed/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildingModel, buildingSection, insideSpans, wallTopMm } from './building-model';
import { addOpening, addRoom, addWalls, updateWall } from './commands';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const block: Masonry = {
  name: 'Tvárnice',
  length: 500,
  height: 250,
  depth: 200,
  bed: 0,
  joint: 0,
  shift: 250,
  minBond: 0,
  left: 0,
  right: 0,
  base: 0,
  top: 0,
  reverse: false,
  lintelHeight: 200,
  bearing: 250,
};
function storey(name: string, elevationMm: number, thicknessMm = 300) {
  run(addFloor({ name, elevationMm, clearHeightMm: 2600 }));
  const floorId = p.floorOrder.at(-1)!;
  const known = new Set(Object.keys(p.walls));
  run(
    addWalls({
      floorId,
      points: [
        { x: 0, y: 0 },
        { x: 5000, y: 0 },
        { x: 5000, y: 4000 },
        { x: 0, y: 4000 },
      ],
      closed: true,
      thicknessMm,
      heightMm: 2700,
      type: 'exterior',
    }),
  );
  run(
    setConduitLayers({
      id: floorId,
      floor: { thicknessMm: 100, depthMm: 60 },
      ceiling: { thicknessMm: 50, depthMm: 20 },
    }),
  );
  return { floorId, walls: Object.keys(p.walls).filter((x) => !known.has(x)) as Id[] };
}
beforeEach(() => {
  ids = createSeededIdGenerator(3);
  p = createProject({ name: 'Dům' }, ids);
});
const volume = (kind: string) =>
  buildingModel(p)
    .solids.filter((s) => s.kind === kind)
    .reduce((sum, s) => {
      const a = s.polygon.reduce((t, v, i) => {
        const w = s.polygon[(i + 1) % s.polygon.length]!;
        return t + v.x * w.y - w.x * v.y;
      }, 0);
      return sum + ((Math.abs(a) / 2) * (s.z1 - s.z0)) / 1e9;
    }, 0);

describe('společný prostorový model', () => {
  it('stěny mají přesný objem včetně rohů a stojí na hrubé desce', () => {
    storey('1.NP', 0);
    // obrys 5,3 × 4,3 mínus 4,7 × 3,7
    expect(volume('wall')).toBeCloseTo((5.3 * 4.3 - 4.7 * 3.7) * 2.7, 6);
    const walls = buildingModel(p).solids.filter((s) => s.kind === 'wall');
    expect(new Set(walls.map((s) => s.z0 + '/' + s.z1))).toEqual(new Set(['-100/2600']));
    expect(wallTopMm(p, Object.values(p.walls)[0]!)).toBe(2600);
    expect(buildingModel(p).issues).toEqual([]);
  });

  it('okno, dveře i překlad vyříznou zdivo a překlad ho doplní', () => {
    const { walls } = storey('1.NP', 0);
    const full = volume('wall');
    run(
      addOpening({
        wallId: walls[0]!,
        kind: 'window',
        offsetMm: 1500,
        widthMm: 1000,
        heightMm: 1200,
        sillMm: 900,
      }),
    );
    run(
      addOpening({
        wallId: walls[0]!,
        kind: 'door',
        offsetMm: 3500,
        widthMm: 1000,
        heightMm: 2000,
        sillMm: 0,
      }),
    );
    const beams = buildingModel(p).solids.filter((s) => s.kind === 'lintel');
    expect(beams.map((b) => [b.z0, b.z1])).toEqual([
      [2100, 2350],
      [2000, 2250],
    ]);
    // pod dveřmi není ani zdivo ve skladbě podlahy
    const holes = (1 * 1.2 + 1 * 2.1) * 0.3;
    expect(volume('wall') + volume('lintel')).toBeCloseTo(full - holes, 6);
  });

  it('podlaží na sobě: deska vyplní mezeru, překryv a krátkou stěnu ohlásí', () => {
    const a = storey('1.NP', 0);
    storey('2.NP', 3000);
    const slab = buildingModel(p).solids.find((s) => s.kind === 'slab')!;
    expect([slab.z0, slab.z1]).toEqual([2650, 2900]);
    p = {
      ...p,
      floors: {
        ...p.floors,
        [p.floorOrder[1]!]: { ...p.floors[p.floorOrder[1]!]!, elevationMm: 2700 },
      },
    };
    run(updateWall({ id: a.walls[0]!, heightMm: 2500 }));
    expect(buildingModel(p).issues).toEqual([
      { code: 'wallShort', floorId: a.floorId, sourceId: a.walls[0], mm: 200 },
      { code: 'floorOverlap', floorId: a.floorId, sourceId: p.floorOrder[1], mm: 50 },
    ]);
  });

  it('zateplení je na vnější straně, věnec má výšku podle řady', () => {
    const { floorId, walls } = storey('1.NP', 0);
    run(
      addRoom({
        floorId,
        number: '101',
        name: 'Pokoj',
        type: 'room',
        boundary: { kind: 'auto', seed: { x: 2500, y: 2000 } },
      }),
    );
    for (const id of walls) run(updateWall({ id, masonry: { ...block, ringRow: 10 } }));
    const model = buildingModel(p);
    // stěna y = 0, místnost je na straně y > 0: izolace má menší y
    const insulation = model.solids.find((s) => s.kind === 'layer' && s.sourceId === walls[0])!;
    expect(Math.max(...insulation.polygon.map((v) => v.y))).toBeCloseTo(-50);
    const ring = model.solids.find((s) => s.kind === 'ring' && s.sourceId === walls[0])!;
    // desátá řada: 9 × 250 mm nad deskou
    expect([ring.z0, ring.z1]).toEqual([2150, 2400]);
  });

  it('řez vrátí stejné výšky a tloušťky jako model', () => {
    storey('1.NP', 0);
    const cut = buildingSection(buildingModel(p), { x: -1000, y: 2000 }, { x: 6000, y: 2000 });
    const walls = cut.filter((c) => c.solid.kind === 'wall').sort((a, b) => a.from - b.from);
    expect(walls.map((c) => [c.from, c.to])).toEqual([
      [850, 1150],
      [5850, 6150],
    ]);
    const layer = cut.filter((c) => c.solid.kind === 'floorLayer');
    expect(layer).toHaveLength(1);
    expect([layer[0]!.solid.z0, layer[0]!.solid.z1]).toEqual([-100, 0]);
  });

  it('úsek přímky v nekonvexním tvaru má dvě části', () => {
    const u = [
      [0, 0],
      [30, 0],
      [30, 20],
      [20, 20],
      [20, 10],
      [10, 10],
      [10, 20],
      [0, 20],
    ].map(([x, y]) => ({ x: x!, y: y! }));
    expect(insideSpans({ x: -5, y: 15 }, { x: 40, y: 15 }, u)).toEqual([
      [5, 15],
      [25, 35],
    ]);
  });
});
