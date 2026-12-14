import { setHorizontalDepth } from './commands';
import { expect, it } from 'vitest';
import { addFloor, createProject, createSeededIdGenerator, execute } from '@ed/core';
import { starterLayout } from './starter-layout';
import { placeDevice, updateDevice } from './device-commands';
import {
  elevationDimensions,
  elevationMove,
  oppositeChecks,
  sectionContents,
  elevationWiring,
  wallElevation,
  sectionGaps,
} from './wall-elevation';

function base() {
  const ids = createSeededIdGenerator(127);
  const ctx = { ids, actor: 'user' as const };
  const p = execute(
    createProject({ name: 'Test' }, ids),
    addFloor({ name: 'A', clearHeightMm: 2600 }),
    ctx,
  ).state;
  return { p, ctx, floor: p.floorOrder[0]! };
}
it('zrcadlí otvor, rozlišuje líce a zachová chybějící výšku', () => {
  const { p, ctx, floor } = base();
  const plan = starterLayout(p, ctx, { kind: 'example', names: ['A', 'B'] });
  const window = Object.values(plan.openings).find((o) => o.kind === 'window')!;
  const wall = plan.walls[window.wallId]!;
  const placed = execute(
    plan,
    placeDevice({
      floorId: floor,
      catalogCode: 'test',
      mounting: 'wall',
      heightMm: null,
      placement: { kind: 'wall', wallId: wall.id, side: 'left', offsetMm: 750 },
    }),
    ctx,
  ).state;
  const left = wallElevation(placed, wall, 'left');
  const right = wallElevation(placed, wall, 'right');
  expect(right.devices).toHaveLength(0);
  expect(left.devices[0]).toMatchObject({ heightMm: null, x: left.length - 750 });
  expect(sectionGaps(right, 0)).toHaveLength(0);
  expect(sectionGaps(left, left.length - window.offsetMm)[0]?.id).toBe(window.id);
  expect(sectionGaps(right, window.offsetMm)[0]?.id).toBe(window.id);
});

it('odliší plán od vypočtené svislé a vodorovné části na líci stěny', () => {
  const { p, ctx, floor } = base();
  const plan = starterLayout(p, ctx, { kind: 'example', names: ['A', 'B'] });
  const w = Object.values(plan.walls).find(
    (w) => plan.wallNodes[w.startNode]!.y === 0 && plan.wallNodes[w.endNode]!.y === 0,
  )!;
  const placed = execute(
    plan,
    placeDevice({
      floorId: floor,
      catalogCode: 'test',
      mounting: 'wall',
      heightMm: 300,
      placement: { kind: 'wall', wallId: w.id, side: 'right', offsetMm: 750 },
    }),
    ctx,
  ).state;
  const id = Object.values(placed.devices)[0]!.id;
  const project = execute(placed, updateDevice({ id, cableEntry: 'ceilingConduit' }), ctx).state;
  const view = wallElevation(project, w, 'right');
  const point = (x: number, zMm: number) => ({ floorId: floor, x, y: w.thicknessMm / 2, zMm });
  const cable = {
    deviceId: id,
    toDeviceId: ctx.ids.next(),
    status: 'route',
    points: [point(750, 300), point(750, 2600), point(1500, 2600), point(1500, 500)],
  };
  const protectedCable = {
    ...cable,
    sleeves: [{ start: point(750, 450), end: point(750, 2150), lengthMm: 1700 }],
  };
  const result = elevationWiring(project, w, 'right', view, [protectedCable]);
  expect(result.sleeves).toEqual([
    { x: 750, x2: 750, z: 450, z2: 2150, lengthMm: 1700, deviceId: id },
  ]);
  expect(
    elevationWiring(project, w, 'left', wallElevation(project, w, 'left'), [protectedCable])
      .sleeves,
  ).toEqual([]);
  expect(
    elevationWiring(project, w, 'right', view, [{ ...protectedCable, status: 'noRoute' }]).sleeves,
  ).toEqual([]);
  expect(elevationMove(project, w, 'right', id, 'x', -1)).toBeNull();
  expect(elevationMove(project, w, 'right', id, 'heightMm', 3000)).toBeNull();
  const raised = execute(
    project,
    elevationMove(project, w, 'right', id, 'heightMm', 1200)!,
    ctx,
  ).state;
  expect(elevationMove(raised, w, 'right', id, 'x', 2000)).toBeNull();
  const dims = elevationDimensions(view, result.lines, 2600, 0.12);
  expect(dims.left.marks.map((m) => m.mm)).toEqual([750, 1500]);
  expect(dims.above.marks.map((m) => m.mm)).toEqual([300, 2600]);
  const close = elevationDimensions(
    view,
    [{ x: 750, x2: 821, z: 300, z2: 300, planned: false }],
    2600,
    0.12,
  );
  expect(close.left.count).toBe(2);
  expect(close.above.marks).toHaveLength(1);
  const edited = execute(
    project,
    setHorizontalDepth({ id: w.id, side: 'right', depth: 32 }),
    ctx,
  ).state;
  const changed = elevationWiring(edited, edited.walls[w.id]!, 'right', view, [cable]);
  expect(sectionContents(view, changed.lines, 950).wires[0]?.depthMm).toBe(32);
  expect(changed.lines[0]?.depthMm).toBeUndefined();
  expect(edited.walls[w.id]?.horizontalDepthMm?.left).toBeUndefined();
  expect(() =>
    execute(edited, setHorizontalDepth({ id: w.id, side: 'left', depth: 999 }), ctx),
  ).toThrow();
  expect(sectionContents(view, result.lines, 750).frames[0]?.chord).toBe(73);
  expect(sectionContents(view, result.lines, 780).frames[0]?.chord).toBeCloseTo(
    2 * Math.sqrt(36.5 ** 2 - 30 ** 2),
  );
  expect(sectionContents(view, result.lines, 750).frames[0]?.depth).toBe(45);
  expect(sectionContents(view, result.lines, 751).wires.some((l) => !l.cross)).toBe(true);
  expect(sectionContents(view, result.lines, 950).wires[0]).toMatchObject({ cross: true, z: 2600 });
  expect(sectionContents(view, result.lines, 1600)).toEqual({ frames: [], wires: [] });
  expect(result.lines).toEqual([
    { x: 750, z: 300, x2: 750, z2: 2600, planned: false },
    { x: 750, z: 2600, x2: 1500, z2: 2600, planned: false },
  ]);
  const pending = elevationWiring(project, w, 'right', view, [{ ...cable, status: 'noRoute' }]);
  expect(pending.lines).toEqual([{ x: 750, z: 300, x2: 750, z2: 2600, planned: true }]);
  expect(pending.missing.has(id)).toBe(true);
});

it('volný kabel mimo stěnu neskryje návrh přívodu podlahou u žádné zásuvky', () => {
  const { p, ctx, floor } = base();
  let plan = starterLayout(p, ctx, { kind: 'example', names: ['A', 'B'] });
  const w = Object.values(plan.walls).find(
    (w) => plan.wallNodes[w.startNode]!.y === 0 && plan.wallNodes[w.endNode]!.y === 0,
  )!;
  const ids = [ctx.ids.next(), ctx.ids.next()] as const;
  for (const [i, id] of ids.entries()) {
    plan = execute(
      plan,
      placeDevice({
        id,
        floorId: floor,
        catalogCode: 'test',
        mounting: 'wall',
        heightMm: 300,
        placement: { kind: 'wall', wallId: w.id, side: 'right', offsetMm: 1945 + i * 599 },
      }),
      ctx,
    ).state;
    plan = execute(plan, updateDevice({ id, cableEntry: 'floorConduit' }), ctx).state;
  }
  const view = wallElevation(plan, w, 'right');
  const cable = {
    deviceId: ids[0],
    toDeviceId: ids[1],
    status: 'free',
    points: [
      { x: 1945, y: 100, zMm: 300, floorId: floor },
      { x: 2200, y: 800, zMm: 300, floorId: floor },
      { x: 2544, y: 100, zMm: 300, floorId: floor },
    ],
  };
  const { lines } = elevationWiring(plan, w, 'right', view, [cable]);
  expect(lines.filter((l) => l.planned).map((l) => [l.x, l.z, l.z2])).toEqual([
    [1945, 300, 0],
    [2544, 300, 0],
  ]);
  expect(sectionContents(view, lines, 2156).wires).toHaveLength(0);
  for (const x of [1945, 2544])
    expect(sectionContents(view, lines, x).wires[0]).toMatchObject({ planned: true, z2: 0 });
});

it('protilehlé krabice zohledňují zrcadlení, výšku i hloubku', () => {
  const ids = createSeededIdGenerator(48);
  const a = { id: ids.next(), code: 'A', diameter: 73, depth: 66, x: 750, heightMm: 300 };
  const b = { ...a, id: ids.next(), x: 3250 };
  const front = { devices: [a], lines: [] },
    back = { devices: [b], lines: [] };
  for (const thickness of [100, 132, 200]) {
    expect(oppositeChecks(front, back, 4000, thickness).pairs[0]).toMatchObject({
      gap: thickness - 132,
      x: 750,
    });
    expect(oppositeChecks(back, front, 4000, thickness).pairs[0]?.x).toBe(3250);
  }
  for (const change of [{ heightMm: null }, { heightMm: 373 }, { x: 3305, heightMm: 350 }]) {
    expect(
      oppositeChecks(front, { devices: [{ ...b, ...change }], lines: [] }, 4000, 100).pairs,
    ).toEqual([]);
  }
  const wire = { x: 3250, x2: 3250, z: 0, z2: 900, planned: true };
  const cables = { devices: [], lines: [wire] };
  expect(
    oppositeChecks(front, { devices: [], lines: [{ ...wire, depthMm: 35 }] }, 4000, 100).risks,
  ).toEqual([750]);
  expect(
    oppositeChecks(front, { devices: [], lines: [{ ...wire, depthMm: 10 }] }, 4000, 85).risks,
  ).toEqual([]);
  expect(oppositeChecks(front, cables, 4000, 85).risks).toEqual([750]);
  expect(oppositeChecks(cables, front, 4000, 85).risks).toEqual([3250]);
  expect(oppositeChecks(front, cables, 4000, 100).risks).toEqual([]);
  expect(
    oppositeChecks({ devices: [], lines: [{ ...wire, x: 750, x2: 750 }] }, cables, 4000, 40).risks,
  ).toEqual([750]);
});
