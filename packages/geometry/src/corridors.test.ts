import {
  type Command,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { describe, expect, it } from 'vitest';
import {
  type CorridorNet,
  type CorridorTerminal,
  corridorNet,
  floorWallCrossings,
} from './corridors';
import { addOpening, addWalls } from './commands';
import { saveProtection } from './protection';

const OPTS = { wallOffsetMm: 200, allowDoors: true, zMm: 0 };

function plan() {
  const ids = createSeededIdGenerator(7);
  let p: Project = createProject({ name: 'K' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: '1.NP', clearHeightMm: 2600 }));
  const floorId = p.floorOrder[0]!;
  return {
    run,
    floorId,
    get p() {
      return p;
    },
    walls: (points: [number, number][], closed = false) =>
      run(
        addWalls({ floorId, points: points.map(([x, y]) => ({ x, y })), closed, thicknessMm: 100 }),
      ),
  };
}

const free = (key: string, x: number, y: number): CorridorTerminal => ({
  key,
  at: { x, y },
  facing: null,
  wallId: null,
});

/** Jsou dvě místa v síti spojená? */
function connected(net: CorridorNet, a: string, b: string): boolean {
  const seen = new Set([net.terminals.get(a)!]);
  const queue = [...seen];
  for (let n = queue.pop(); n !== undefined; n = queue.pop())
    for (const l of net.links) {
      const o = l.a === n ? l.b : l.b === n ? l.a : null;
      if (o !== null && !seen.has(o)) {
        seen.add(o);
        queue.push(o);
      }
    }
  return seen.has(net.terminals.get(b)!);
}

/** Dvě místnosti 4 × 3 m vedle sebe, příčka na x = 4000. */
function twoRooms() {
  const s = plan();
  s.walls(
    [
      [0, 0],
      [8000, 0],
      [8000, 3000],
      [0, 3000],
    ],
    true,
  );
  s.walls([
    [4000, 0],
    [4000, 3000],
  ]);
  return s;
}
const door = (s: ReturnType<typeof plan>, sillMm = 0, kind: 'door' | 'window' = 'door') =>
  s.run(
    addOpening({
      wallId: Object.values(s.p.walls).find((w) => {
        const a = s.p.wallNodes[w.startNode]!;
        const b = s.p.wallNodes[w.endNode]!;
        return a.x === 4000 && b.x === 4000;
      })!.id as Id,
      kind,
      offsetMm: 1500,
      widthMm: 800,
      heightMm: 2000,
      sillMm,
    }),
  );

describe('síť podlahových koridorů', () => {
  it('v obdélníku vede 200 mm od líce a rohy jsou pravoúhlé', () => {
    const s = plan();
    s.walls(
      [
        [0, 0],
        [4000, 0],
        [4000, 3000],
        [0, 3000],
      ],
      true,
    );
    const net = corridorNet(s.p, s.floorId, [], OPTS);
    // líc 50 mm od osy + 200 mm
    expect(net.nodes.map((n) => `${n.x},${n.y}`).sort()).toEqual([
      '250,250',
      '250,2750',
      '3750,250',
      '3750,2750',
    ]);
    expect(net.links.every((l) => l.place === 'offset')).toBe(true);
    expect(net.links).toHaveLength(4);
    const wide = corridorNet(s.p, s.floorId, [], { ...OPTS, wallOffsetMm: 300 });
    expect(wide.nodes.map((n) => n.x)).toContain(350);
  });

  it('stěnou neprojde, povolenými dveřmi ano, oknem ne', () => {
    const s = twoRooms();
    const ends = [free('a', 1000, 1500), free('b', 7000, 1500)];
    expect(connected(corridorNet(s.p, s.floorId, ends, OPTS), 'a', 'b')).toBe(false);
    door(s, 900, 'window');
    expect(connected(corridorNet(s.p, s.floorId, ends, OPTS), 'a', 'b')).toBe(false);
  });
  it('dveře jdou zakázat', () => {
    const s = twoRooms();
    door(s);
    const ends = [free('a', 1000, 700), free('b', 7000, 700)];
    const net = corridorNet(s.p, s.floorId, ends, OPTS);
    expect(connected(net, 'a', 'b')).toBe(true);
    // žádný úsek nejde tělesem stěny mimo dveře
    const crossings = floorWallCrossings(s.p, s.floorId);
    for (const l of net.links) expect(crossings(net.nodes[l.a]!, net.nodes[l.b]!)).toBe(0);
    expect(crossings({ x: 1000, y: 2500 }, { x: 7000, y: 2500 })).toBe(1);
    expect(crossings({ x: 1000, y: 1500 }, { x: 7000, y: 1500 })).toBe(0);
    expect(
      connected(corridorNet(s.p, s.floorId, ends, { ...OPTS, allowDoors: false }), 'a', 'b'),
    ).toBe(false);
  });

  it('místnost ve tvaru L: čáry obejdou vypuklý roh', () => {
    const s = plan();
    s.walls(
      [
        [0, 0],
        [6000, 0],
        [6000, 2000],
        [2000, 2000],
        [2000, 6000],
        [0, 6000],
      ],
      true,
    );
    const net = corridorNet(s.p, s.floorId, [free('a', 5000, 1000), free('b', 1000, 5000)], OPTS);
    expect(connected(net, 'a', 'b')).toBe(true);
    // uzel u vypuklého rohu v odstupu od obou stěn
    expect(net.nodes).toContainEqual({ x: 1750, y: 1750 });
    for (const n of net.nodes) expect(n.x < 2000 || n.y < 2000).toBe(true);
  });

  it('šikmá stěna: čára je s ní rovnoběžná v zadaném odstupu', () => {
    const s = plan();
    s.walls(
      [
        [0, 0],
        [6000, 0],
        [3000, 4000],
      ],
      true,
    );
    const net = corridorNet(s.p, s.floorId, [], OPTS);
    const slanted = net.links.filter((l) => Math.abs(l.dir.x * l.dir.y) > 0.1);
    expect(slanted.length).toBeGreaterThanOrEqual(2);
    const l = slanted.find((x) => x.place === 'offset')!;
    const n = net.nodes[l.a]!;
    const dist = Math.min(
      Math.abs(4 * n.x - 3 * n.y) / 5, // stěna (0,0)–(3000,4000)
      Math.abs(4 * (n.x - 6000) + 3 * n.y) / 5, // stěna (6000,0)–(3000,4000)
    );
    expect(dist).toBeCloseTo(250, 0);
  });

  it('odbočka k zásuvce je kolmá ke stěně', () => {
    const s = twoRooms();
    const wall = Object.values(s.p.walls)[0]!;
    const net = corridorNet(
      s.p,
      s.floorId,
      [{ key: 'z', at: { x: 1300, y: 50 }, facing: { x: 0, y: 1 }, wallId: wall.id }],
      OPTS,
    );
    const z = net.terminals.get('z')!;
    const own = net.links.filter((l) => l.a === z || l.b === z);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ place: 'spur', lenMm: 200 });
  });

  it('zezadu jde přijít jen k místu, které to dovolí, a jen když je za stěnou místnost', () => {
    const s = plan();
    s.walls(
      [
        [0, 0],
        [8000, 0],
        [8000, 3000],
        [0, 3000],
      ],
      true,
    );
    s.walls([
      [4000, 0],
      [4000, 3000],
    ]);
    const wallAt = (x: number) =>
      Object.values(s.p.walls).find(
        (w) => s.p.wallNodes[w.startNode]!.x === x && s.p.wallNodes[w.endNode]!.x === x,
      )!.id;
    const back = (x: number, wallId: Id, fromBehind: boolean) =>
      corridorNet(
        s.p,
        s.floorId,
        [{ key: 'R', at: { x, y: 1500 }, facing: { x: -1, y: 0 }, wallId, fromBehind }],
        OPTS,
      ).links.filter((l) => l.behind);
    expect(back(3950, wallAt(4000), true).map((l) => Math.round(l.lenMm))).toEqual([300]);
    expect(back(3950, wallAt(4000), false)).toEqual([]);
    // obvodová stěna
    expect(back(7950, wallAt(8000), true)).toEqual([]);
  });

  it('zakázaná oblast úseky vyřadí; oblast jen pro zásuvky kabelům nevadí', () => {
    const s = twoRooms();
    const zone = {
      floorId: s.floorId,
      name: 'Topení',
      x: 0,
      y: 1200,
      widthMm: 3950,
      heightMm: 300,
    };
    const ends = [free('a', 1000, 700), free('b', 1000, 2300)];
    s.run(saveProtection({ ...zone, targets: ['socket'] }));
    expect(connected(corridorNet(s.p, s.floorId, ends, OPTS), 'a', 'b')).toBe(true);
    s.run(saveProtection({ ...zone, targets: ['power'] }));
    expect(connected(corridorNet(s.p, s.floorId, ends, OPTS), 'a', 'b')).toBe(false);
    // potrubí omezuje jen oblast zakázaná pro všechno
    const pipes = { ...OPTS, pipes: true };
    expect(connected(corridorNet(s.p, s.floorId, ends, pipes), 'a', 'b')).toBe(true);
    s.run(saveProtection(zone));
    expect(connected(corridorNet(s.p, s.floorId, ends, pipes), 'a', 'b')).toBe(false);
  });

  it('stejný vstup dá stejnou síť', () => {
    const s = twoRooms();
    const ends = [free('a', 1000, 700), free('b', 7000, 700)];
    const run = () => {
      const n = corridorNet(s.p, s.floorId, ends, OPTS);
      return { nodes: n.nodes, links: n.links };
    };
    expect(run()).toEqual(run());
  });
});
