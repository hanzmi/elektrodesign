import { addWalls } from './commands';
import { addFloor, applyPatches, createProject, createSeededIdGenerator, execute } from '@ed/core';
import { it, expect } from 'vitest';
import {
  equipmentClearances,
  alignEquipment,
  arrangeEquipment,
  copyEquipment,
  pasteEquipment,
  translatedEquipment,
  groupCollisions,
  equipmentCollisions,
  equipmentZone,
  saveEquipment,
  removeEquipment,
  footprint,
} from './equipment';

it('propojená zóna sleduje vybavení, po smazání zůstane a zpět obnoví vazbu', () => {
  const ids = createSeededIdGenerator(312);
  const user = { ids, actor: 'user' as const };
  let p = execute(
    createProject({ name: 'Test' }, ids),
    addFloor({ name: 'A', clearHeightMm: 2700 }),
    user,
  ).state;
  p = execute(
    p,
    saveEquipment({ floorId: p.floorOrder[0]!, ...footprint('bath', { x: 1200, y: 1500 }) }),
    user,
  ).state;
  const e = Object.values(p.equipment)[0]!;
  p = execute(p, equipmentZone(e, 'A', 150, true), user).state;
  p = execute(p, equipmentZone(e, 'B', 100), user).state;
  const [a, b] = Object.values(p.protectionZones);
  const moved = execute(
    p,
    saveEquipment({ ...e, x: 300, y: 400, widthMm: 750, heightMm: 1700, turns: 1 }),
    user,
  );
  expect(moved.state.protectionZones[a!.id]).toMatchObject({
    x: 150,
    y: 250,
    widthMm: 1050,
    heightMm: 2000,
  });
  expect(moved.state.protectionZones[b!.id]).toEqual(b);
  expect(applyPatches(moved.state, moved.inversePatches)).toEqual(p);
  const removed = execute(moved.state, removeEquipment({ id: e.id }), user);
  expect(removed.state.protectionZones[a!.id]).toMatchObject({ x: 150, y: 250 });
  expect(removed.state.protectionZones[a!.id]?.link).toBeUndefined();
  expect(applyPatches(removed.state, removed.inversePatches)).toEqual(moved.state);
});

it('měří k bližší krátké příčce i mimo střed vybavení a respektuje čelo stěny', () => {
  const box = { x: 1200, y: 500, widthMm: 1600, heightMm: 2000 };
  const wall = (x: number, y: number, u: number, v: number) => ({
    a: { x, y },
    b: { x: u, y: v },
    thicknessMm: 200,
  });
  const walls = [
    wall(0, 0, 0, 3000),
    wall(700, 900, 700, 0),
    wall(3900, 2200, 3200, 2200),
    wall(2700, 200, 3000, 200),
    wall(1400, 2700, 1400, 3200),
  ];
  const result = equipmentClearances(box, walls);
  expect(result.spans).toEqual([
    [800, 700, 1200, 700],
    [2800, 2200, 3200, 2200],
    [2750, 300, 2750, 500],
    [1400, 2500, 1400, 2700],
  ]);
  expect(equipmentClearances(box, walls.reverse())).toEqual(result);
  expect(
    equipmentClearances(box, [
      wall(800, 0, 800, 500),
      wall(0, 0, 200, 100),
      wall(800, 700, 800, 700),
    ]).left,
  ).toBe(-Infinity);
});

it('rozliší dotyk, přesah, jiné podlaží a šikmou stěnu včetně její tloušťky', () => {
  const ids = createSeededIdGenerator(43),
    user = { ids, actor: 'user' as const };
  let p = execute(
    createProject({ name: 'Test' }, ids),
    addFloor({ name: 'A', clearHeightMm: 2700 }),
    user,
  ).state;
  const floorId = p.floorOrder[0]!;
  p = execute(
    p,
    addWalls({
      floorId,
      points: [
        { x: 0, y: 0 },
        { x: 3000, y: 3000 },
      ],
      closed: false,
      type: 'exterior',
      thicknessMm: 200,
    }),
    user,
  ).state;
  p = execute(
    p,
    saveEquipment({ floorId, ...footprint('shower', { x: 4500, y: 500 }) }),
    user,
  ).state;
  const e = Object.values(p.equipment)[0]!;
  const check = (x: number, y: number) => equipmentCollisions(p, { ...e, x, y });
  expect(check(e.x, e.y).blocked).toBe(false);
  expect(check(1000, 1000).walls).toHaveLength(1);
  expect(check(1000, 2000).blocked).toBe(true);
  expect(check(1000, 2100).blocked).toBe(false);
  expect(check(3000 + Math.SQRT2 * 50, 3000 + Math.SQRT2 * 50).blocked).toBe(false);
  expect(equipmentCollisions(p, { ...e, x: 1000, y: 1000, floorId: ids.next() }).blocked).toBe(
    false,
  );
  const neighbor = { ...e, id: ids.next(), x: e.x + 900 };
  expect(equipmentCollisions(p, neighbor).blocked).toBe(false);
  expect(equipmentCollisions(p, { ...neighbor, x: neighbor.x - 1 }).equipment).toEqual([e]);
});

it('zarovná středy i sousední hrany a respektuje stěnu, podlaží a kolize', () => {
  const ids = createSeededIdGenerator(83);
  const project = createProject({ name: 'Test' }, ids);
  const ref = {
    id: ids.next(),
    floorId: ids.next(),
    origin: 'manual' as const,
    locked: false,
    ...footprint('shower', { x: 3000, y: 1500 }),
  };
  const moving = { ...ref, id: ids.next(), ...footprint('basin', { x: 1940, y: 1540 }) };
  const p = { ...project, equipment: { [ref.id]: ref, [moving.id]: moving } };
  const free = { lockX: false, lockY: false };
  expect(alignEquipment(p, moving, 50, free)).toEqual({
    x: 1640,
    y: 1275,
    guides: [[1640, 1500, 3450, 1500]],
  });
  expect(alignEquipment(p, moving, 50, { ...free, lockY: true }).guides).toEqual([]);
  expect(alignEquipment(p, { ...moving, x: 1960 }, 50, free)).toMatchObject({ x: 1950, y: 1275 });
  expect(alignEquipment(p, { ...moving, floorId: ids.next() }, 50, free).guides).toEqual([]);
  const blocker = { ...ref, id: ids.next(), x: 1500, y: 390 };
  expect(
    alignEquipment({ ...p, equipment: { ...p.equipment, [blocker.id]: blocker } }, moving, 50, free)
      .y,
  ).toBe(1290);
  expect(alignEquipment(p, { ...moving, x: 2700 }, 50, free)).toEqual({
    x: 2700,
    y: 1315,
    guides: [],
  });
});

it('kopie má nezávislou zónu a kolize jednoho člena zablokuje skupinu', () => {
  const ids = createSeededIdGenerator(517),
    user = { ids, actor: 'user' as const };
  let p = execute(
    createProject({ name: 'Test' }, ids),
    addFloor({ name: 'A', clearHeightMm: 2700 }),
    user,
  ).state;
  const floorId = p.floorOrder[0]!;
  for (const x of [1000, 2200, 4000])
    p = execute(p, saveEquipment({ floorId, ...footprint('basin', { x, y: 1500 }) }), user).state;
  const [one, two] = Object.values(p.equipment);
  const selection = [one!.id, two!.id];
  p = execute(p, equipmentZone(one!, 'A', 75, true), user).state;
  p = execute(p, equipmentZone(two!, 'B', 100, false), user).state;
  const move = (dx: number) => translatedEquipment(p, selection, { ...one!, x: one!.x + dx });
  expect(groupCollisions(p, move(1200)).blocked).toBe(false);
  expect(groupCollisions(p, move(1201)).blocked).toBe(true);
  const clip = copyEquipment(p, selection);
  const copied = execute(p, pasteEquipment({ clip, floorId }), user);
  const added = Object.values(copied.state.equipment).filter((e) => !p.equipment[e.id]);
  expect(added).toHaveLength(2);
  expect(added[1]!.x - added[0]!.x).toBe(1200);
  const zones = Object.values(copied.state.protectionZones).filter((z) => !p.protectionZones[z.id]);
  expect(zones).toHaveLength(1);
  expect(zones[0]).toMatchObject({
    link: { equipmentId: added[0]!.id, gapMm: 75 },
    x: added[0]!.x - 75,
    y: added[0]!.y - 75,
  });
  expect(applyPatches(copied.state, copied.inversePatches)).toEqual(p);
});

it('rozmístí různě velké kusy podle hran a zachová krajní kusy', () => {
  const ids = createSeededIdGenerator(919),
    floorId = ids.next();
  const item = (x: number, y: number, widthMm: number, heightMm: number) => ({
    id: ids.next(),
    floorId,
    x,
    y,
    widthMm,
    heightMm,
    origin: 'manual' as const,
    locked: false,
    kind: 'basin' as const,
  });
  const a = item(0, 0, 600, 400),
    b = item(900, 700, 400, 300),
    c = item(2400, 2200, 800, 700);
  const project = {
    ...createProject({ name: 'Test' }, ids),
    equipment: { [a.id]: a, [b.id]: b, [c.id]: c },
  };
  const selection = [c.id, a.id, b.id];
  expect(arrangeEquipment(project, selection, 'x', 'space')).toEqual([{ ...b, x: 1300 }]);
  expect(arrangeEquipment(project, selection, 'y', 'space')).toEqual([{ ...b, y: 1150 }]);
  expect(
    arrangeEquipment(project, selection, 'x', 'center')?.map((e) => e.x + e.widthMm / 2),
  ).toEqual([1600, 1600, 1600]);
  expect(arrangeEquipment(project, selection, 'y', 'end')?.map((e) => e.y + e.heightMm)).toEqual([
    2900, 2900,
  ]);
  const blocker = item(1400, 700, 100, 100);
  expect(
    arrangeEquipment(
      { ...project, equipment: { ...project.equipment, [blocker.id]: blocker } },
      selection,
      'x',
      'space',
    ),
  ).toBeNull();
});
