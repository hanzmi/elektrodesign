import {
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { describe, expect, it } from 'vitest';
import { addWalls } from './commands';
import { pointInPolygon } from './polygon';
import { wallFaceDimensions } from './wall-dims';

function setup() {
  const ids = createSeededIdGenerator(21);
  const user: CommandContext = { ids, actor: 'user' };
  let p = createProject({ name: 'T' }, ids);
  p = execute(p, addFloor({ name: '1.NP', clearHeightMm: 2750 }), user).state;
  const floorId = p.floorOrder[0]!;
  const run = (cmd: Parameters<typeof execute>[1]) => (p = execute(p, cmd, user).state);
  return {
    get p(): Project {
      return p;
    },
    floorId,
    run,
  };
}

function wallBetween(p: Project, a: [number, number], b: [number, number]): Id {
  const at = (id: Id, [x, y]: [number, number]) => {
    const n = p.wallNodes[id]!;
    return n.x === x && n.y === y;
  };
  const w = Object.values(p.walls).find(
    (w) => (at(w.startNode, a) && at(w.endNode, b)) || (at(w.startNode, b) && at(w.endNode, a)),
  );
  if (!w) throw new Error('stěna nenalezena');
  return w.id;
}

const rect = (floorId: Id) =>
  addWalls({
    floorId,
    points: [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
      { x: 4000, y: 3000 },
      { x: 0, y: 3000 },
    ],
    closed: true,
    thicknessMm: 200,
  });

// vnitřek domu podle os stěn
const house = [
  { x: 0, y: 0 },
  { x: 4000, y: 0 },
  { x: 4000, y: 3000 },
  { x: 0, y: 3000 },
];
const inside = (p: { x: number; y: number }) => pointInPolygon(p, house);

const lengths = (dims: ReturnType<typeof wallFaceDimensions>, interior: boolean) =>
  dims!.sides
    .filter((s) => s.interior === interior)
    .flatMap((s) => s.spans.map((x) => Math.round(x.lengthMm)));

describe('vnitřní a venkovní kóta stěny', () => {
  it('obvodová stěna: venkovní kóta přes rohy, vnitřní mezi líci', () => {
    const s = setup();
    s.run(rect(s.floorId));
    const bottom = wallBetween(s.p, [0, 0], [4000, 0]);
    const dims = wallFaceDimensions(s.p, s.floorId, bottom, inside);
    expect(lengths(dims, false)).toEqual([4200]);
    expect(lengths(dims, true)).toEqual([3800]);
  });

  it('T-styk s příčkou: venkovní kóta celá, vnitřní rozdělená po místnostech', () => {
    const s = setup();
    s.run(rect(s.floorId));
    const bottom = wallBetween(s.p, [0, 0], [4000, 0]);
    const top = wallBetween(s.p, [4000, 3000], [0, 3000]);
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { wallId: bottom, t: 0.5 },
          { wallId: top, t: 0.5 },
        ],
        closed: false,
        thicknessMm: 100,
      }),
    );
    // vybraná je jen polovina spodní stěny, kótuje se celá přímá stěna
    const half = wallBetween(s.p, [0, 0], [2000, 0]);
    const dims = wallFaceDimensions(s.p, s.floorId, half, inside);
    expect(lengths(dims, false)).toEqual([4200]);
    expect(lengths(dims, true)).toEqual([1850, 1850]);
  });

  it('samostatná stěna bez místnosti: obě strany venkovní a stejně dlouhé', () => {
    const s = setup();
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { x: 0, y: 0 },
          { x: 3000, y: 0 },
        ],
        closed: false,
        thicknessMm: 200,
      }),
    );
    const w = Object.keys(s.p.walls)[0] as Id;
    const dims = wallFaceDimensions(s.p, s.floorId, w, () => false)!;
    expect(dims.sides.map((x) => x.spans.map((y) => y.lengthMm))).toEqual([[3000], [3000]]);
    // kótovací čára je na vnější straně líce (normála míří od osy)
    for (const side of dims.sides) {
      const mid = side.spans[0]!.a;
      expect(Math.abs(mid.y + side.normal.y * 0)).toBeCloseTo(100);
      expect(Math.sign(side.normal.y)).toBe(Math.sign(mid.y));
    }
  });

  it('neexistující stěna vrátí null', () => {
    const s = setup();
    expect(wallFaceDimensions(s.p, s.floorId, 'neni' as Id, () => false)).toBeNull();
  });
});
