import {
  type Command,
  type Id,
  type Masonry,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  removeFloor,
} from '@ed/core';
import {
  addOpening,
  addRiser,
  addRoutePath,
  addWalls,
  approvePassage,
  removePassage,
  savePassage,
  setRouteDiscipline,
  updateWall,
} from '@ed/geometry';
import { beforeEach, describe, expect, it } from 'vitest';
import type { RoutedCable } from './route';
import { closest, isCollision, spaceCheck } from './space-check';

let p: Project;
let ids: ReturnType<typeof createSeededIdGenerator>;
let floorId: Id;
let wallId: Id;
const run = (c: Command, actor: 'user' | 'automation' = 'user') =>
  (p = execute(p, c, { ids, actor }).state);
type P = [number, number, number];
const cable = (...points: P[]) =>
  ({
    deviceId: 'a',
    toDeviceId: 'b',
    kind: 'power',
    status: 'free',
    points: points.map(([x, y, zMm]) => ({ floorId, x, y, zMm })),
  }) as unknown as RoutedCable;
/** Potrubí jako trasa s profesí a průměrem. */
function pipe(
  discipline: 'water' | 'waste',
  diameterMm: number | null,
  zMm: number,
  ...points: [number, number][]
) {
  const known = new Set(Object.keys(p.routes));
  run(
    addRoutePath({
      floorId,
      points: points.map(([x, y]) => ({ x, y })),
      laying: 'trunking',
      zMm,
    }),
  );
  const id = Object.keys(p.routes).find((x) => !known.has(x)) as Id;
  run(setRouteDiscipline({ id, discipline, diameterMm }));
  return id;
}
const kinds = (cables: RoutedCable[] = []) =>
  spaceCheck(p, cables).items.map((x) => `${x.kind}:${x.state}`);

beforeEach(() => {
  ids = createSeededIdGenerator(5);
  p = createProject({ name: 'Dům' }, ids);
  run(addFloor({ name: '1.NP', elevationMm: 0, clearHeightMm: 2600 }));
  floorId = p.floorOrder[0]!;
  run(
    addWalls({
      floorId,
      points: [
        { x: 0, y: 0 },
        { x: 6000, y: 0 },
      ],
      closed: false,
      thicknessMm: 200,
      heightMm: 2600,
      type: 'loadBearing',
    }),
  );
  wallId = Object.keys(p.walls)[0] as Id;
  // otvor 1000 mm, překlad 2100–2350 mm s uložením 250 mm: x 2250–3750
  run(
    addOpening({
      wallId,
      kind: 'window',
      offsetMm: 3000,
      widthMm: 1000,
      heightMm: 1200,
      sillMm: 900,
    }),
  );
});

describe('kolize s překladem a věncem', () => {
  it('kabel vedle překladu je v pořádku, v uložení překladu je kolize', () => {
    const drop = (x: number) => cable([x, 100, 2600], [x, 100, 300]);
    expect(kinds([drop(2200)])).toEqual([]);
    expect(kinds([drop(3800)])).toEqual([]);
    expect(kinds([drop(2300)])).toEqual(['lintel:open']);
    const [hit] = spaceCheck(p, [drop(2300)]).items;
    expect(hit).toMatchObject({ floorId, wallId, x: 2300, zMm: 2225 });
    expect(isCollision(hit!)).toBe(true);
  });

  it('vývod z líce ven a kabel těsně nad a pod překladem nekolidují', () => {
    expect(kinds([cable([3000, 100, 2200], [3000, 900, 2200])])).toEqual([]);
    expect(kinds([cable([2300, 0, 2360], [3700, 0, 2360])])).toEqual([]);
    expect(kinds([cable([2300, 0, 2340], [3700, 0, 2340])])).toEqual(['lintel:open']);
  });

  it('věnec: svislý kabel v líci stěny koliduje, vedení pod věncem ne', () => {
    const masonry: Masonry = {
      name: 'Tvárnice',
      length: 500,
      height: 200,
      depth: 200,
      bed: 0,
      joint: 0,
      shift: 250,
      left: 0,
      right: 0,
      base: 0,
      top: 0,
      reverse: false,
      ringRow: 13,
      lintelHeight: 250,
      bearing: 250,
    };
    run(updateWall({ id: wallId, masonry }));
    expect(kinds([cable([1000, 100, 2600], [1000, 100, 300])])).toEqual(['ring:open']);
    expect(kinds([cable([1000, 100, 2390], [1000, 100, 300])])).toEqual([]);
  });
});

describe('prostupy', () => {
  it('schválení platí pro místo a rozměr; posun stěny ho zruší', () => {
    const c = cable([1000, -500, 1500], [1000, 500, 1500]);
    expect(kinds([c])).toEqual(['wall:open']);
    run(
      savePassage({
        name: '',
        floorId,
        x: 1000,
        y: 0,
        zMm: 1500,
        shape: 'round',
        widthMm: 50,
        heightMm: 50,
      }),
    );
    const id = Object.keys(p.passages)[0] as Id;
    expect(kinds([c])).toEqual(['wall:planned']);
    const approval = { by: 'Statik', on: '2026-12-28' };
    expect(() => run(approvePassage({ id, approval }), 'automation')).toThrow('jen uživatel');
    run(approvePassage({ id, approval }));
    expect(kinds([c])).toEqual(['wall:approved']);

    const node = p.walls[wallId]!.startNode;
    const end = p.walls[wallId]!.endNode;
    const at = (n: Id) => ({ ...p.wallNodes[n]!, y: 400 });
    const moved = { ...p, wallNodes: { ...p.wallNodes, [node]: at(node), [end]: at(end) } };
    const after = spaceCheck(moved, [c]);
    expect(after.items.map((x) => x.state)).toEqual(['open']);
    expect(after.unused).toEqual([id]);

    // změna rozměru vrátí prostup ke schválení
    run(savePassage({ ...p.passages[id]!, id, widthMm: 80, heightMm: 80 }));
    expect(p.passages[id]!.approval).toBeNull();
    run(removePassage({ id }));
    expect(kinds([c])).toEqual(['wall:open']);
  });

  it('potrubí se do malého prostupu nevejde a slabší vedení nic nepřikryje', () => {
    pipe('waste', 110, 1500, [1000, -500], [1000, 500]);
    const passage = (mm: number) =>
      savePassage({
        name: '',
        floorId,
        x: 1000,
        y: 0,
        zMm: 1500,
        shape: 'round',
        widthMm: mm,
        heightMm: mm,
      });
    run(passage(100));
    expect(kinds()).toEqual(['wall:open']);
    run(passage(120));
    expect(kinds()).toEqual(['wall:planned']);
    expect(spaceCheck(p, []).items[0]!.needMm).toEqual({ width: 110, height: 110 });
  });

  it('schválený prostup překladem není kolize', () => {
    const c = cable([2300, -500, 2200], [2300, 500, 2200]);
    expect(kinds([c]).sort()).toEqual(['lintel:open', 'wall:open']);
    run(
      savePassage({
        name: '',
        floorId,
        x: 2300,
        y: 0,
        zMm: 2200,
        shape: 'round',
        widthMm: 40,
        heightMm: 40,
      }),
    );
    const id = Object.keys(p.passages)[0] as Id;
    run(approvePassage({ id, approval: { by: 'Statik', on: '2026-12-28' } }));
    const { items } = spaceCheck(p, [c]);
    expect(items.map((x) => x.state)).toEqual(['approved', 'approved']);
    expect(items.some(isCollision)).toBe(false);
  });

  it('stoupačka přes dvě podlaží projde dvěma stropy', () => {
    run(addFloor({ name: '2.NP', elevationMm: 3000, clearHeightMm: 2600 }));
    run(addFloor({ name: '3.NP', elevationMm: 6000, clearHeightMm: 2600 }));
    pipe('water', 32, 100, [500, 1000], [500, 2000]);
    const nodeId = Object.values(p.routeNodes).find((n) => n.y === 2000)!.id;
    run(addRiser({ nodeId, toFloorId: p.floorOrder[2]!, zMm: 100 }));
    const slabs = spaceCheck(p, []).items.filter((x) => x.kind === 'slab');
    expect(slabs.map((x) => x.floorId).sort()).toEqual([p.floorOrder[0], p.floorOrder[1]].sort());
    run(
      savePassage({
        name: '',
        floorId,
        x: 500,
        y: 2000,
        zMm: null,
        shape: 'round',
        widthMm: 60,
        heightMm: 60,
      }),
    );
    expect(spaceCheck(p, []).items.filter((x) => x.state === 'planned')).toHaveLength(1);
    run(removeFloor({ id: floorId }));
    expect(p.passages).toEqual({});
  });
});

describe('křížení rozvodů', () => {
  it('kabel v ose potrubí koliduje, kabel nad ním ne', () => {
    const id = pipe('waste', 110, 500, [1000, 1000], [5000, 1000]);
    const over = (z: number) => cable([3000, 500, z], [3000, 1500, z]);
    expect(kinds([over(500)])).toEqual(['crossing:open']);
    expect(kinds([over(554)])).toEqual(['crossing:open']);
    expect(kinds([over(556)])).toEqual([]);
    const [hit] = spaceCheck(p, [over(500), over(500)]).items;
    expect(hit).toMatchObject({ x: 3000, y: 1000, zMm: 500, routeIds: [id] });
  });

  it('dvě potrubí: rozhoduje součet poloměrů, společný uzel téže profese je odbočka', () => {
    pipe('water', 32, 500, [1000, 1000], [5000, 1000]);
    pipe('waste', 110, 570, [3000, 500], [3000, 1500]);
    expect(kinds()).toEqual(['crossing:open']);
    pipe('water', 32, 500, [5000, 1000], [5000, 2000]);
    expect(kinds()).toEqual(['crossing:open']);
  });

  it('potrubí bez průměru se ohlásí a kabely trasou potrubí nevedou', () => {
    const id = pipe('water', null, 500, [1000, 1000], [5000, 1000]);
    expect(spaceCheck(p, []).noDiameter).toEqual([id]);
    expect(() => run(setRouteDiscipline({ id, diameterMm: -1 }))).toThrow('Průměr');
    run(setRouteDiscipline({ id, diameterMm: 40 }));
    run(setRouteDiscipline({ id, discipline: 'all' }));
    expect(p.routes[id]!.diameterMm).toBeUndefined();
  });

  it('nejbližší body dvou úseček proti hrubému prohledání', () => {
    const rnd = (() => {
      let s = 7;
      return () => ((s = (s * 16807) % 2147483647) / 2147483647) * 100;
    })();
    for (let k = 0; k < 30; k++) {
      const v = () => [rnd(), rnd(), rnd()] as P;
      const [a, b, c, d] = [v(), v(), v(), v()];
      let best = Infinity;
      for (let i = 0; i <= 200; i++)
        for (let j = 0; j <= 200; j++)
          best = Math.min(
            best,
            Math.hypot(
              ...[0, 1, 2].map(
                (q) => a[q]! + ((b[q]! - a[q]!) * i) / 200 - c[q]! - ((d[q]! - c[q]!) * j) / 200,
              ),
            ),
          );
      const { gap } = closest(a, b, c, d);
      expect(gap).toBeLessThanOrEqual(best + 1e-9);
      expect(best - gap).toBeLessThan(1);
    }
  });
});
