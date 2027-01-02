import {
  type Command,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveStair,
} from '@ed/core';
import { beforeEach, expect, test } from 'vitest';
import { addOpening, addRoom, addWalls } from './commands';
import { saveEquipment } from './equipment';
import { WALK, cameraInside, groundAt, safeSpot, walkMove, walkTo, walkWorld } from './walk';

let p: Project;
const ids = createSeededIdGenerator(4);
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
const rect = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
beforeEach(() => {
  p = createProject({ name: 'Dům' }, ids);
  for (const [name, elevationMm] of [
    ['Přízemí', 0],
    ['Patro', 3000],
  ] as const) {
    run(addFloor({ name, elevationMm, clearHeightMm: 2600 }));
    run(
      addWalls({
        ...{ floorId: p.floorOrder.at(-1)!, points: rect(0, 0, 8000, 6000), closed: true },
        ...{ thicknessMm: 200, heightMm: 2600, type: 'exterior' },
      }),
    );
  }
  const wall = Object.values(p.walls).find((w) => {
    const [a, b] = [p.wallNodes[w.startNode]!, p.wallNodes[w.endNode]!];
    return w.floorId === p.floorOrder[0] && a.y === 0 && b.y === 0;
  })!;
  run(
    addOpening({
      ...{ wallId: wall.id, kind: 'door', offsetMm: 2000 },
      ...{ widthMm: 1000, heightMm: 2100, sillMm: 0 },
    }),
  );
});
const door = () => Object.values(p.openings)[0]!;
const outside = { x: 2000, y: -1500, feetMm: 0 };

test('otevřenými dveřmi projde, zavřené a stěna zastaví i velký krok', () => {
  const w = walkWorld(p);
  const inside = { x: 2000, y: 1500 };
  const open = new Set([door().id]);
  expect(walkTo(w, outside, [inside], open)).toMatchObject({ reached: true, stopped: null });
  const shut = walkTo(w, outside, [inside]);
  expect(shut).toMatchObject({
    reached: false,
    stopped: { point: 0, block: { reason: 'closed', sourceId: door().id } },
  });
  expect(shut.end.y).toBeLessThan(-50);
  // jeden posun o 10 m skrz stěnu
  const jump = walkMove(w, { ...outside, x: 5000 }, { x: 0, y: 10_000 }, open);
  expect(jump.block?.reason).toBe('wall');
  expect(jump.state.y).toBeLessThan(-100 - WALK.radiusMm + WALK.moveMm);
  // šikmo se sune podél stěny
  const along = walkMove(w, { x: 4000, y: -400, feetMm: 0 }, { x: 1000, y: 1000 }, open);
  expect(along.state.x).toBeGreaterThan(4900);
});
test('po schodech nahoru i dolů, z patra se nedá spadnout', () => {
  run(
    saveStair({
      ...{ name: 'Schody', floorId: p.floorOrder[0]!, x: 2000, y: 3000 },
      ...{ flights: [16], widthMm: 1000, treadMm: 270 },
    }),
  );
  const w = walkWorld(p);
  const up = walkTo(w, { x: 1000, y: 3000, feetMm: 0 }, [{ x: 7000, y: 3000 }]);
  expect(up).toMatchObject({ reached: true });
  expect(up.end.feetMm).toBe(3000);
  const down = walkTo(w, up.end, [{ x: 1000, y: 3000 }]);
  expect(down).toMatchObject({ reached: true });
  expect(down.end.feetMm).toBe(0);
  // z boku do otvoru nad schody
  const edge = walkTo(w, { x: 2500, y: 1500, feetMm: 3000 }, [{ x: 2500, y: 3000 }]);
  expect(edge.stopped?.block.reason).toBe('drop');
  expect(edge.end.feetMm).toBe(3000);
  // pod schody se dá stát jen kde je výška
  const under = walkTo(w, { x: 4000, y: 1500, feetMm: 0 }, [{ x: 4000, y: 3000 }]);
  expect(under.stopped?.block.reason).toBe('stair');
});
test('vybavení zastaví, kamera ve zdi se pozná a najde se volné místo', () => {
  run(
    addRoom({ floorId: p.floorOrder[0]!, boundary: { kind: 'auto', seed: { x: 1000, y: 1000 } } }),
  );
  run(
    saveEquipment({
      ...{ floorId: p.floorOrder[0]!, kind: 'fridge', x: 4000, y: 3000 },
      ...{ widthMm: 600, heightMm: 600, elevationMm: 1800 },
    } as never),
  );
  const w = walkWorld(p);
  const r = walkTo(w, { x: 2000, y: 3000, feetMm: 0 }, [{ x: 4000, y: 3000 }]);
  expect(r.stopped?.block).toEqual({
    reason: 'equipment',
    sourceId: Object.keys(p.equipment)[0],
  });
  expect(cameraInside(p, { x: 5000, y: 0, z: 1650 })?.kind).toBe('wall');
  expect(cameraInside(p, { x: 5000, y: 1500, z: 1650 })).toBeNull();
  const free = safeSpot(w, { x: 5000, y: 0 }, 0)!;
  expect(Math.abs(free.y)).toBeGreaterThan(300);
  expect(groundAt(w, free, 0)).toBe(0);
});
