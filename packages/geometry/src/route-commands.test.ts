import {
  AutomationGuardError,
  History,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { describe, expect, it } from 'vitest';
import { addWalls } from './commands';
import {
  addRiser,
  addRoutePath,
  moveRouteNode,
  removeRoute,
  removeRouteEdge,
  removeRouteNode,
  renameRoute,
  setEdgeRoute,
  splitRouteEdge,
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
    const [, b] = nodes(h.state).sort((x, y) => x.x - y.x);
    h.execute(moveRouteNode({ id: b!.id, x: 1000, y: 1500 }), user);
    expect(h.state.routeNodes[b!.id]!.y).toBe(1500);
    const e = edges(h.state)[0]!;
    h.execute(updateRouteEdge({ id: e.id, laying: 'trunking', maxCables: 8 }), user);
    expect(h.state.routeEdges[e.id]).toMatchObject({ laying: 'trunking', maxCables: 8 });
    h.execute(removeRouteNode({ id: b!.id }), user);
    expect(edges(h.state)).toHaveLength(0);
    // konce bez hran nezůstanou
    expect(nodes(h.state)).toHaveLength(0);
    h.undo();
    h.execute(removeRouteEdge({ id: e.id }), user);
    expect(edges(h.state)).toHaveLength(1);
    expect(nodes(h.state)).toHaveLength(2);
  });

  it('smazaná trasa nenechá koncové body, společný uzel s jinou trasou zůstane', () => {
    const { h, floorId } = setup();
    const path = (
      points: { x: number; y: number }[] | [{ nodeId: Id }, { x: number; y: number }],
    ) => h.execute(addRoutePath({ floorId, laying: 'tray', zMm: 2500, points }), user);
    path([
      { x: 0, y: 1000 },
      { x: 1000, y: 1000 },
    ]);
    const first = edges(h.state)[0]!;
    path([{ nodeId: first.b }, { x: 1000, y: 3000 }]);
    const second = edges(h.state).find((e) => e.id !== first.id)!;
    h.execute(removeRoute({ id: second.routeId }), user);
    expect(
      nodes(h.state)
        .map((n) => n.id)
        .sort(),
    ).toEqual([first.a, first.b].sort());
    h.execute(removeRouteEdge({ id: first.id }), user);
    expect(nodes(h.state)).toHaveLength(0);
    h.undo();
    expect(nodes(h.state)).toHaveLength(2);
    h.execute(removeRoute({ id: first.routeId }), user);
    expect(nodes(h.state)).toHaveLength(0);
    // dvakrát totéž místo: žádná hrana ani uzel
    path([
      { x: 500, y: 500 },
      { x: 500, y: 500 },
    ]);
    expect(nodes(h.state)).toHaveLength(0);
  });

  it('osamocené body ze starších projektů uklidí další smazání trasy', () => {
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
    const e = edges(h.state)[0]!;
    const old = { ...h.state.routeNodes[e.a]!, id: ids.next(), x: 5000 };
    const project = { ...h.state, routeNodes: { ...h.state.routeNodes, [old.id]: old } };
    const next = execute(project, removeRouteEdge({ id: e.id }), user).state;
    expect(nodes(next)).toHaveLength(0);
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

  it('trasa má označení T1, T2…, stoupačka S1; prodloužení drží označení', () => {
    const { h, floorId } = setup();
    const line = (y: number, routeId?: Id) =>
      addRoutePath({
        floorId,
        laying: 'floorConduit',
        zMm: 0,
        points: [
          { x: 0, y },
          { x: 1000, y },
        ],
        ...(routeId ? { routeId } : {}),
      });
    h.execute(line(1000), user);
    h.execute(line(2000), user);
    const labels = () =>
      Object.values(h.state.routes)
        .map((r) => r.label)
        .sort();
    expect(labels()).toEqual(['T1', 'T2']);
    const t1 = Object.values(h.state.routes).find((r) => r.label === 'T1')!;
    expect(edges(h.state).filter((e) => e.routeId === t1.id)).toHaveLength(1);
    h.execute(line(3000, t1.id), user);
    expect(labels()).toEqual(['T1', 'T2']);
    expect(edges(h.state).filter((e) => e.routeId === t1.id)).toHaveLength(2);
    h.execute(addFloor({ name: '2.NP', elevationMm: 3000 }), user);
    const n = nodes(h.state).find((x) => x.y === 1000)!;
    h.execute(addRiser({ nodeId: n.id, toFloorId: h.state.floorOrder[1]!, zMm: 0 }), user);
    expect(labels()).toEqual(['S1', 'T1', 'T2']);
    // duplicitní hrana (po stejných uzlech) nevytvoří prázdnou trasu
    const e = edges(h.state).find((x) => x.routeId === t1.id)!;
    h.execute(
      addRoutePath({
        floorId,
        laying: 'floorConduit',
        zMm: 0,
        points: [{ nodeId: e.a }, { nodeId: e.b }],
      }),
      user,
    );
    expect(labels()).toEqual(['S1', 'T1', 'T2']);
  });

  it('přejmenování: neprázdné a jedinečné; přeřazení hrany spojí nebo rozdělí trasy', () => {
    const { h, floorId } = setup();
    h.execute(
      addRoutePath({
        floorId,
        laying: 'floorConduit',
        zMm: 0,
        points: [
          { x: 0, y: 1000 },
          { x: 1000, y: 1000 },
          { x: 2000, y: 1000 },
        ],
      }),
      user,
    );
    const route = () => Object.values(h.state.routes);
    const t1 = route()[0]!;
    h.execute(renameRoute({ id: t1.id, label: '  Chodba ' }), user);
    expect(h.state.routes[t1.id]!.label).toBe('Chodba');
    expect(() => h.execute(renameRoute({ id: t1.id, label: ' ' }), user)).toThrow();
    const [e1, e2] = edges(h.state);
    // rozdělení: druhá hrana do nové trasy
    h.execute(setEdgeRoute({ edgeId: e2!.id, routeId: null }), user);
    expect(
      route()
        .map((r) => r.label)
        .sort(),
    ).toEqual(['Chodba', 'T1']);
    const other = route().find((r) => r.label === 'T1')!;
    expect(() => h.execute(renameRoute({ id: other.id, label: 'chodba' }), user)).toThrow(
      /už existuje/,
    );
    // spojení: první hrana do T1, prázdná trasa Chodba zmizí
    h.execute(setEdgeRoute({ edgeId: e1!.id, routeId: other.id }), user);
    expect(route().map((r) => r.label)).toEqual(['T1']);
    h.execute(removeRoute({ id: other.id }), user);
    expect(edges(h.state)).toHaveLength(0);
    expect(route()).toHaveLength(0);
    expect(nodes(h.state)).toHaveLength(0);
  });
});

describe('zalomení trasy kuličkou uprostřed úseku (M4b)', () => {
  it('rozdělí hranu novým uzlem; obě části drží trasu, uložení i kapacitu', () => {
    const { h, floorId } = setup();
    h.execute(
      addRoutePath({
        floorId,
        laying: 'wallChase',
        zMm: 2400,
        maxCables: 4,
        points: [
          { x: 0, y: 100 },
          { x: 4000, y: 100 },
        ],
      }),
      user,
    );
    const [e] = edges(h.state);
    h.execute(splitRouteEdge({ edgeId: e!.id, x: 2000, y: 1500 }), user);
    const p = h.state;
    expect(nodes(p)).toHaveLength(3);
    const mid = nodes(p).find((n) => n.x === 2000)!;
    expect(mid).toMatchObject({ y: 1500, zMm: 2400, floorId });
    expect(edges(p)).toHaveLength(2);
    for (const x of edges(p))
      expect(x).toMatchObject({ routeId: e!.routeId, laying: 'wallChase', maxCables: 4 });
    // původní hrana zůstane (vede k novému uzlu), přibude druhá část
    expect(p.routeEdges[e!.id]).toMatchObject({ a: e!.a, b: mid.id });
    expect(edges(p).some((x) => x.a === mid.id && x.b === e!.b)).toBe(true);
    // úsek mimo stěnu stěnu nemá
    expect(p.routeEdges[e!.id]!.wallId).toBeNull();
    h.undo();
    expect(edges(h.state)).toHaveLength(1);
  });

  it('stoupačka se nezalamuje; neplatný bod se odmítne', () => {
    const { h, floorId } = setup();
    h.execute(addFloor({ name: '2.NP' }), user);
    h.execute(
      addRoutePath({
        floorId,
        laying: 'wallChase',
        zMm: 0,
        points: [
          { x: 0, y: 0 },
          { x: 1000, y: 0 },
        ],
      }),
      user,
    );
    const node = nodes(h.state)[0]!;
    h.execute(addRiser({ nodeId: node.id, toFloorId: h.state.floorOrder[1]!, zMm: 0 }), user);
    const riser = edges(h.state).find((e) => e.laying === 'riser')!;
    expect(() => h.execute(splitRouteEdge({ edgeId: riser.id, x: 1, y: 1 }), user)).toThrow(
      /Stoupačka/,
    );
    const flat = edges(h.state).find((e) => e.laying !== 'riser')!;
    expect(() => h.execute(splitRouteEdge({ edgeId: flat.id, x: Number.NaN, y: 0 }), user)).toThrow(
      /Neplatný bod/,
    );
  });
});
