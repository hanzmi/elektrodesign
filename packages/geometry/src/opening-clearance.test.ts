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
import { addOpening, addWalls } from './commands';
import { moveOpeningAlongWall, offsetForClearance, openingClearance } from './opening';

function setup() {
  const ids = createSeededIdGenerator(5);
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

const poly = (floorId: Id, pts: [number, number][], thicknessMm: number, closed = false) =>
  addWalls({
    floorId,
    points: pts.map(([x, y]) => ({ x, y })),
    closed,
    thicknessMm,
    type: 'exterior',
  });

/** Stěna, jejíž osa vede z (x1,y1) do (x2,y2) (v libovolném směru). */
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

function openingOn(s: ReturnType<typeof setup>, wallId: Id, centerFromA: number, width: number) {
  // offsetMm se měří od počátečního uzlu stěny; přepočteme ho podle směru stěny
  const w = s.p.walls[wallId]!;
  const a = s.p.wallNodes[w.startNode]!;
  const b = s.p.wallNodes[w.endNode]!;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const reversed = a.x > b.x || a.y > b.y;
  s.run(
    addOpening({
      wallId,
      kind: 'door',
      offsetMm: reversed ? len - centerFromA : centerFromA,
      widthMm: width,
    }),
  );
  return { id: Object.keys(s.p.openings).at(-1)! as Id, reversed };
}

describe('odstupy otvoru od líc stěn', () => {
  it('kolmé stěny v rozích: měří se od líce, ne od osy', () => {
    const s = setup();
    s.run(
      poly(
        s.floorId,
        [
          [0, 0],
          [5000, 0],
          [5000, 3000],
          [0, 3000],
        ],
        300,
        true,
      ),
    );
    const wall = wallBetween(s.p, [0, 0], [5000, 0]);
    const { id, reversed } = openingOn(s, wall, 1000, 800);
    const c = openingClearance(s.p, id)!;
    const [before, after] = reversed ? [c.afterMm, c.beforeMm] : [c.beforeMm, c.afterMm];
    expect(before).toBeCloseTo(1000 - 400 - 150);
    expect(after).toBeCloseTo(5000 - 150 - 1400);
  });

  it('volný konec stěny: odstup k uzlu', () => {
    const s = setup();
    s.run(
      poly(
        s.floorId,
        [
          [0, 0],
          [5000, 0],
        ],
        200,
      ),
    );
    const wall = wallBetween(s.p, [0, 0], [5000, 0]);
    const { id } = openingOn(s, wall, 1000, 800);
    const c = openingClearance(s.p, id)!;
    expect(c.startFaceMm).toBe(0);
    expect(c.endFaceMm).toBe(5000);
    expect(c.beforeMm + c.afterMm).toBeCloseTo(5000 - 800);
  });

  it('T-styk s příčkou: odstup k líci příčky', () => {
    const s = setup();
    s.run(
      poly(
        s.floorId,
        [
          [0, 0],
          [5000, 0],
          [5000, 3000],
          [0, 3000],
        ],
        300,
        true,
      ),
    );
    // příčka napojená na osy obvodových stěn (T-styky rozdělí spodní i horní stěnu)
    const bottom = wallBetween(s.p, [0, 0], [5000, 0]);
    const top = wallBetween(s.p, [5000, 3000], [0, 3000]);
    const tOf = (id: Id, x: number) => {
      const w = s.p.walls[id]!;
      const a = s.p.wallNodes[w.startNode]!;
      const b = s.p.wallNodes[w.endNode]!;
      return (x - a.x) / (b.x - a.x);
    };
    s.run(
      addWalls({
        floorId: s.floorId,
        points: [
          { wallId: bottom, t: tOf(bottom, 2000) },
          { wallId: top, t: tOf(top, 2000) },
        ],
        closed: false,
        thicknessMm: 100,
        type: 'partition',
      }),
    );
    const wall = wallBetween(s.p, [0, 0], [2000, 0]);
    const { id, reversed } = openingOn(s, wall, 1000, 800);
    const c = openingClearance(s.p, id)!;
    const [before, after] = reversed ? [c.afterMm, c.beforeMm] : [c.beforeMm, c.afterMm];
    expect(before).toBeCloseTo(600 - 150);
    expect(after).toBeCloseTo(2000 - 50 - 1400);
  });

  it('šikmá stěna: líc se promítne na osu (t/2 / sin úhlu)', () => {
    const s = setup();
    s.run(
      poly(
        s.floorId,
        [
          [0, 0],
          [5000, 0],
          [6000, 1000],
        ],
        200,
      ),
    );
    const wall = wallBetween(s.p, [0, 0], [5000, 0]);
    const { id, reversed } = openingOn(s, wall, 1000, 800);
    const c = openingClearance(s.p, id)!;
    const after = reversed ? c.beforeMm : c.afterMm;
    expect(after).toBeCloseTo(5000 - 100 / Math.SQRT1_2 - 1400, 3);
  });

  it('přímé pokračování stěny se jako překážka nepočítá', () => {
    const s = setup();
    s.run(
      poly(
        s.floorId,
        [
          [0, 0],
          [5000, 0],
          [8000, 0],
        ],
        200,
      ),
    );
    const wall = wallBetween(s.p, [0, 0], [5000, 0]);
    const { id, reversed } = openingOn(s, wall, 1000, 800);
    const c = openingClearance(s.p, id)!;
    expect(reversed ? c.beforeMm : c.afterMm).toBeCloseTo(5000 - 1400);
  });

  it('přepsání polohy a šířky (během tažení)', () => {
    const s = setup();
    s.run(
      poly(
        s.floorId,
        [
          [0, 0],
          [5000, 0],
        ],
        200,
      ),
    );
    const wall = wallBetween(s.p, [0, 0], [5000, 0]);
    const { id } = openingOn(s, wall, 1000, 800);
    const c = openingClearance(s.p, id, { offsetMm: 2500, widthMm: 1000 })!;
    expect(c.beforeMm).toBeCloseTo(2000);
    expect(c.afterMm).toBeCloseTo(2000);

    // během přetahování na jinou stěnu se měří na té nové
    s.run(
      poly(
        s.floorId,
        [
          [0, 1000],
          [3000, 1000],
        ],
        200,
      ),
    );
    const other = wallBetween(s.p, [0, 1000], [3000, 1000]);
    const c2 = openingClearance(s.p, id, { wallId: other, offsetMm: 1000, widthMm: 800 })!;
    expect(c2.wallLengthMm).toBe(3000);
    expect(c2.beforeMm + c2.afterMm).toBeCloseTo(3000 - 800);
  });

  it('neexistující otvor vrátí null', () => {
    const s = setup();
    expect(openingClearance(s.p, 'neni' as Id)).toBeNull();
  });
});

describe('poloha otvoru z odstupu a posun', () => {
  const c = { wallLengthMm: 5000, startFaceMm: 150, endFaceMm: 4850 };

  it('zadaný odstup od začátku nebo od konce určí střed otvoru', () => {
    expect(offsetForClearance({ ...c, widthMm: 800, side: 'before', valueMm: 600 })).toBe(1150);
    expect(offsetForClearance({ ...c, widthMm: 800, side: 'after', valueMm: 1000 })).toBe(3450);
  });

  it('odstup se omezí na délku stěny', () => {
    expect(offsetForClearance({ ...c, widthMm: 800, side: 'before', valueMm: 9000 })).toBe(4600);
    expect(offsetForClearance({ ...c, widthMm: 800, side: 'after', valueMm: 9000 })).toBe(400);
  });

  it('posun tažením: zaokrouhlí na 10 mm a drží otvor na stěně', () => {
    const span = { wallLengthMm: 5000, widthMm: 800 };
    expect(moveOpeningAlongWall({ ...span, positionMm: 2504 })).toBe(2500);
    expect(moveOpeningAlongWall({ ...span, positionMm: 100 })).toBe(400);
    expect(moveOpeningAlongWall({ ...span, positionMm: 4990 })).toBe(4600);
    expect(moveOpeningAlongWall({ ...span, positionMm: 2504, stepMm: 1 })).toBe(2504);
  });
});
