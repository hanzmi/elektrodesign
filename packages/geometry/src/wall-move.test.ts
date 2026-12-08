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
import { addOpening, addWalls, moveWall } from './commands';
import { planWallMove } from './wall-move';

function setup() {
  const ids = createSeededIdGenerator(9);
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

const pts = (a: [number, number][]) => a.map(([x, y]) => ({ x, y }));

function wallBetween(p: Project, a: [number, number], b: [number, number]): Id {
  const at = (id: Id, [x, y]: [number, number]) => {
    const n = p.wallNodes[id]!;
    return Math.abs(n.x - x) < 1e-6 && Math.abs(n.y - y) < 1e-6;
  };
  const w = Object.values(p.walls).find(
    (w) => (at(w.startNode, a) && at(w.endNode, b)) || (at(w.startNode, b) && at(w.endNode, a)),
  );
  if (!w) throw new Error('stěna nenalezena');
  return w.id;
}

/** Posun stěny o `dy` ve směru osy y (znaménko podle normály stěny). */
function offsetForY(p: Project, wallId: Id, dy: number): number {
  const w = p.walls[wallId]!;
  const a = p.wallNodes[w.startNode]!;
  const b = p.wallNodes[w.endNode]!;
  // normála = perpLeft(u) = (−u.y, u.x); pro vodorovnou stěnu je y-složka u.x
  return dy * Math.sign(b.x - a.x);
}

const nodesAt = (p: Project) =>
  Object.values(p.wallNodes)
    .map((n) => `${Math.round(n.x)},${Math.round(n.y)}`)
    .sort();

const rect = (floorId: Id) =>
  addWalls({
    floorId,
    points: pts([
      [0, 0],
      [4000, 0],
      [4000, 3000],
      [0, 3000],
    ]),
    closed: true,
    thicknessMm: 200,
  });

describe('posun stěny', () => {
  it('v obdélníku posune stěnu a sousední stěny protáhne, rohy zůstanou pravoúhlé', () => {
    const s = setup();
    s.run(rect(s.floorId));
    const bottom = wallBetween(s.p, [0, 0], [4000, 0]);
    s.run(moveWall({ id: bottom, offsetMm: offsetForY(s.p, bottom, -500) }));
    expect(nodesAt(s.p)).toEqual(['0,-500', '0,3000', '4000,-500', '4000,3000'].sort());
  });

  it('posune celou přímou stěnu rozdělenou T-stykem; příčka se protáhne', () => {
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
    const left = wallBetween(s.p, [0, 0], [2000, 0]);
    s.run(moveWall({ id: left, offsetMm: offsetForY(s.p, left, 400) }));
    expect(nodesAt(s.p)).toEqual(
      ['0,400', '2000,400', '4000,400', '0,3000', '2000,3000', '4000,3000'].sort(),
    );
  });

  it('šikmý soused: uzel klouže po jeho ose, takže směr sousední stěny zůstane', () => {
    const s = setup();
    s.run(
      addWalls({
        floorId: s.floorId,
        points: pts([
          [0, 0],
          [4000, 0],
          [5000, 1000],
        ]),
        closed: false,
        thicknessMm: 200,
      }),
    );
    const w = wallBetween(s.p, [0, 0], [4000, 0]);
    const moves = planWallMove(s.p, w, offsetForY(s.p, w, 500))!;
    const byPos = moves.map((m) => `${Math.round(m.x)},${Math.round(m.y)}`).sort();
    expect(byPos).toEqual(['0,500', '4500,500']);
  });

  it('nulový posun nic nemění a neexistující stěna vrátí null', () => {
    const s = setup();
    s.run(rect(s.floorId));
    const bottom = wallBetween(s.p, [0, 0], [4000, 0]);
    const moves = planWallMove(s.p, bottom, 0)!;
    for (const m of moves) {
      expect(m.x).toBeCloseTo(s.p.wallNodes[m.nodeId]!.x);
      expect(m.y).toBeCloseTo(s.p.wallNodes[m.nodeId]!.y);
    }
    expect(planWallMove(s.p, 'neni' as Id, 100)).toBeNull();
  });

  it('otvory na sousedních stěnách zůstanou na svém místě v prostoru', () => {
    const s = setup();
    s.run(rect(s.floorId));
    const left = wallBetween(s.p, [0, 3000], [0, 0]);
    const bottom = wallBetween(s.p, [0, 0], [4000, 0]);
    const lw = s.p.walls[left]!;
    const fromBottom = s.p.wallNodes[lw.startNode]!.y === 0;
    s.run(addOpening({ wallId: left, kind: 'window', offsetMm: fromBottom ? 1500 : 1500 }));
    const id = Object.keys(s.p.openings)[0] as Id;
    s.run(moveWall({ id: bottom, offsetMm: offsetForY(s.p, bottom, -500) }));
    // střed okna je pořád v y = 1500
    const w = s.p.walls[left]!;
    const a = s.p.wallNodes[w.startNode]!;
    const b = s.p.wallNodes[w.endNode]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const y = a.y + ((b.y - a.y) * s.p.openings[id]!.offsetMm) / len;
    expect(y).toBeCloseTo(1500);
  });

  it('posun, po kterém by se otvor na zkrácené stěně nevešel, se odmítne', () => {
    const s = setup();
    s.run(rect(s.floorId));
    const left = wallBetween(s.p, [0, 3000], [0, 0]);
    const bottom = wallBetween(s.p, [0, 0], [4000, 0]);
    // okno 1200 mm u konce levé stěny (délka 3000)
    const lw = s.p.walls[left]!;
    const nearBottom = s.p.wallNodes[lw.startNode]!.y === 0 ? 700 : 2300;
    s.run(addOpening({ wallId: left, kind: 'window', offsetMm: nearBottom }));
    // zkrácení levé stěny o 1000 mm od spodního konce
    expect(() => s.run(moveWall({ id: bottom, offsetMm: offsetForY(s.p, bottom, 1000) }))).toThrow(
      /přesahuje/,
    );
    expect(nodesAt(s.p)).toContain('0,0');
  });
});
