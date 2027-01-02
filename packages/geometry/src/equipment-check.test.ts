import {
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  groupEquipment,
  mirrorEquipment,
  moveEquipment,
  turnEquipment,
  withGroups,
} from '@ed/core';
import { expect, test } from 'vitest';
import { addOpening, addRoom, addWalls } from './commands';
import { equipmentCollisions, saveEquipment } from './equipment';
import { equipmentIssues, equipmentRoomId } from './equipment-check';

const ctx = { ids: createSeededIdGenerator(3), actor: 'user' } as const;
const run = (p: Project, c: Parameters<typeof execute>[1]) => execute(p, c, ctx).state;
/** Dva pokoje 4 × 4 m vedle sebe, v příčce dveře 800 otevírané doprava do druhého pokoje. */
function flat() {
  let p = run(createProject({ name: 'T' }, ctx.ids), addFloor({ name: '1' }));
  const floorId = p.floorOrder[0]!;
  const lines = [
    [0, 0, 8000, 0],
    [8000, 0, 8000, 4000],
    [8000, 4000, 0, 4000],
    [0, 4000, 0, 0],
    [4000, 0, 4000, 4000],
  ];
  for (const [x0, y0, x1, y1] of lines)
    p = run(
      p,
      addWalls({
        ...{ floorId, type: 'partition', thicknessMm: 100 },
        points: [
          { x: x0!, y: y0! },
          { x: x1!, y: y1! },
        ],
      }),
    );
  const middle = Object.values(p.walls).find((w) => {
    const [a, b] = [p.wallNodes[w.startNode]!, p.wallNodes[w.endNode]!];
    return a.x === 4000 && b.x === 4000;
  })!;
  // stěna vede dolů, vlevo ve směru stěny je větší x
  p = run(
    p,
    addOpening({
      ...{ wallId: middle.id, kind: 'door', offsetMm: 2000, widthMm: 800 },
      swing: { hinge: 'start', side: 'left' },
    }),
  );
  for (const x of [2000, 6000])
    p = run(
      p,
      addRoom({ floorId, name: 'P' + x, boundary: { kind: 'auto', seed: { x, y: 2000 } } }),
    );
  return { p, floorId };
}
const cabinet = (floorId: Id, x: number, y: number) =>
  saveEquipment({
    ...{ floorId, kind: 'cabinet', x, y, widthMm: 600, heightMm: 600, elevationMm: 850 },
  });

test('tři skříňky po 600 mm tvoří 1 800 mm a posunou se jedním krokem', () => {
  const { p: base, floorId } = flat();
  let p = base;
  for (const i of [0, 1, 2]) p = run(p, cabinet(floorId, 60 + i * 600, 60));
  const ids = Object.keys(p.equipment) as Id[];
  expect(ids.some((id) => equipmentCollisions(p, p.equipment[id]!).blocked)).toBe(false);
  p = run(p, groupEquipment({ ids, group: true }));
  const all = withGroups(p, [ids[1]!]);
  expect(all).toHaveLength(3);
  const room = equipmentRoomId(p, p.equipment[ids[0]!]!);
  const devices = { ...p.devices };
  const moved = execute(p, moveEquipment({ ids: all, dx: 4300, dy: 200 }), ctx);
  const rows = Object.values(moved.state.equipment);
  const right = Math.max(...rows.map((e) => e.x + e.widthMm));
  expect(right - Math.min(...rows.map((e) => e.x))).toBe(1800);
  // jiná místnost, stejná ID, žádný nový spotřebič
  expect(equipmentRoomId(moved.state, rows[0]!)).not.toBe(room);
  expect(Object.keys(moved.state.equipment)).toEqual(ids);
  expect(moved.state.devices).toEqual(devices);
  expect(moved.state.units).toEqual(p.units);
  const turned = run(moved.state, turnEquipment({ ids: all }));
  const ys = Object.values(turned.equipment).map((e) => e.y);
  expect(Math.max(...ys) - Math.min(...ys)).toBe(1200);
  expect(new Set(Object.values(turned.equipment).map((e) => Math.round(e.x))).size).toBe(1);
  const twice = run(run(moved.state, mirrorEquipment({ ids: all })), mirrorEquipment({ ids: all }));
  expect(twice.equipment).toEqual(moved.state.equipment);
});

test('křídlo dveří narazí do skříně, po posunu nález zmizí', () => {
  const { p: base, floorId } = flat();
  let p = run(base, cabinet(floorId, 4200, 1700));
  const id = Object.keys(p.equipment)[0] as Id;
  const kinds = (q: Project) => equipmentIssues(q, floorId, () => false).map((i) => i.kind);
  expect(kinds(p)).toEqual(['door']);
  expect(equipmentCollisions(p, p.equipment[id]!).blocked).toBe(false);
  p = run(p, moveEquipment({ ids: [id], dx: 1500, dy: 0 }));
  expect(kinds(p)).toEqual([]);
  // na druhé straně příčky dveře nepřekážejí
  expect(kinds(run(p, moveEquipment({ ids: [id], dx: -5000, dy: 0 })))).toEqual([]);
});

test('horní skříňka nad spodní není průnik, ve stejné výšce ano', () => {
  const { p: base, floorId } = flat();
  let p = run(base, cabinet(floorId, 60, 60));
  p = run(
    p,
    saveEquipment({
      ...{ floorId, kind: 'wallCabinet', x: 60, y: 60, widthMm: 600, heightMm: 350 },
      ...{ baseMm: 1450, elevationMm: 2150 },
    }),
  );
  const upper = Object.values(p.equipment)[1]!;
  expect(equipmentIssues(p, floorId, () => false)).toEqual([]);
  p = run(p, saveEquipment({ ...upper, baseMm: null, elevationMm: 700 }));
  expect(equipmentIssues(p, floorId, () => false)).toMatchObject([
    { kind: 'overlap', shape: 'box', heightUnknown: false },
  ]);
  expect(() => run(p, saveEquipment({ ...upper, baseMm: 900, elevationMm: 700 }))).toThrow('výš');
});
