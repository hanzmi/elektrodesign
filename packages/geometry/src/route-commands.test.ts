import {
  AutomationGuardError,
  History,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
} from '@ed/core';
import { describe, expect, it } from 'vitest';
import { addWalls } from './commands';
import {
  addRiser,
  addRoutePath,
  moveRouteNode,
  removeRouteEdge,
  removeRouteNode,
  updateRouteEdge,
  wallAlong,
} from './route-commands';

const ids = createSeededIdGenerator(42);
const user = { ids, actor: 'user' as const };
const auto = { ids, actor: 'automation' as const };

function setup() {
  const h = new History(createProject({ name: 'T' }, ids));
  h.execute(addFloor({ name: '1.NP' }), user);
  const floorId = h.state.floorOrder[0]!;
  h.execute(
    addWalls({
      floorId,
      points: [
        { x: 0, y: 0 },
        { x: 4000, y: 0 },
      ],
      thicknessMm: 200,
    }),
    user,
  );
  return { h, floorId };
}

const nodes = (p: Project) => Object.values(p.routeNodes);
const edges = (p: Project) => Object.values(p.routeEdges);

describe('příkazy tras (M4 C1, C2)', () => {
  it('lomená čára vytvoří uzly a hrany jedním krokem; stěnu pod úsekem pozná', () => {
    const { h, floorId } = setup();
    // líc stěny je 100 mm od osy
    h.execute(
      addRoutePath({
        floorId,
        laying: 'wallChase',
        zMm: 2300,
        points: [
          { x: 200, y: 100 },
          { x: 3800, y: 100 },
          { x: 3800, y: 2000 },
        ],
      }),
      user,
    );
    expect(nodes(h.state)).toHaveLength(3);
    expect(edges(h.state)).toHaveLength(2);
    const wallId = Object.keys(h.state.walls)[0];
    expect(edges(h.state).map((e) => e.wallId)).toEqual([wallId, null]);
    expect(nodes(h.state).every((n) => n.zMm === 2300 && n.origin === 'manual')).toBe(true);
    h.undo();
    expect(nodes(h.state)).toHaveLength(0);
  });

  it('navazuje na existující uzel místo nového', () => {
    const { h, floorId } = setup();
    h.execute(
      addRoutePath({
        floorId,
        laying: 'ceilingConduit',
        zMm: 2600,
        points: [
          { x: 0, y: 1000 },
          { x: 2000, y: 1000 },
        ],
      }),
      user,
    );
    const end = nodes(h.state).find((n) => n.x === 2000)!;
    h.execute(
      addRoutePath({
        floorId,
        laying: 'ceilingConduit',
        zMm: 2600,
        points: [{ nodeId: end.id }, { x: 2000, y: 3000 }],
      }),
      user,
    );
    expect(nodes(h.state)).toHaveLength(3);
    expect(edges(h.state)).toHaveLength(2);
  });

  it('wallAlong: úsek napříč stěnou stěnou není', () => {
    const { h, floorId } = setup();
    expect(wallAlong(h.state, floorId, { x: 500, y: 100 }, { x: 1500, y: 100 })).not.toBeNull();
    expect(wallAlong(h.state, floorId, { x: 500, y: -500 }, { x: 500, y: 500 })).toBeNull();
    expect(wallAlong(h.state, floorId, { x: 500, y: 900 }, { x: 1500, y: 900 })).toBeNull();
  });

  it('stoupačka spojí uzel s novým uzlem nad ním v jiném podlaží', () => {
    const { h, floorId } = setup();
    h.execute(
      addRoutePath({
        floorId,
        laying: 'floorConduit',
        zMm: 0,
        points: [
          { x: 0, y: 1000 },
          { x: 1000, y: 1000 },
        ],
      }),
      user,
    );
    const n = nodes(h.state).find((x) => x.x === 1000)!;
    expect(() => h.execute(addRiser({ nodeId: n.id, toFloorId: floorId, zMm: 0 }), user)).toThrow();
    h.execute(addFloor({ name: '2.NP', elevationMm: 3000 }), user);
    const f2 = h.state.floorOrder[1]!;
    h.execute(addRiser({ nodeId: n.id, toFloorId: f2, zMm: 300 }), user);
    const riser = edges(h.state).find((e) => e.laying === 'riser')!;
    const top = h.state.routeNodes[riser.b]!;
    expect(top).toMatchObject({ floorId: f2, x: 1000, y: 1000, zMm: 300 });
    expect(h.state.routeNodes[riser.a]!.id).toBe(n.id);
  });

  it('posun uzlu, úprava hrany, smazání uzlu smaže jeho hrany', () => {
    const { h, floorId } = setup();
    h.execute(
      addRoutePath({
        floorId,
        laying: 'tray',
        zMm: 2500,
        points: [
          { x: 0, y: 1000 },
          { x: 1000, y: 1000 },
          { x: 2000, y: 1000 },
        ],
      }),
      user,
    );
    const [a, b] = nodes(h.state).sort((x, y) => x.x - y.x);
    h.execute(moveRouteNode({ id: b!.id, x: 1000, y: 1500 }), user);
    expect(h.state.routeNodes[b!.id]!.y).toBe(1500);
    const e = edges(h.state)[0]!;
    h.execute(updateRouteEdge({ id: e.id, laying: 'trunking', maxCables: 8 }), user);
    expect(h.state.routeEdges[e.id]).toMatchObject({ laying: 'trunking', maxCables: 8 });
    h.execute(removeRouteNode({ id: b!.id }), user);
    expect(edges(h.state)).toHaveLength(0);
    expect(h.state.routeNodes[a!.id]).toBeDefined();
    h.undo();
    h.execute(removeRouteEdge({ id: e.id }), user);
    expect(edges(h.state)).toHaveLength(1);
  });

  it('automatika ruční trasu nezmění', () => {
    const { h, floorId } = setup();
    h.execute(
      addRoutePath({
        floorId,
        laying: 'tray',
        zMm: 2500,
        points: [
          { x: 0, y: 1000 },
          { x: 1000, y: 1000 },
        ],
      }),
      user,
    );
    const n = nodes(h.state)[0]!;
    expect(() => h.execute(moveRouteNode({ id: n.id, x: 5, y: 5 }), auto)).toThrow(
      AutomationGuardError,
    );
  });
});
