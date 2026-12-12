import { addFloor, applyPatches, createProject, createSeededIdGenerator, execute } from '@ed/core';
import { it, expect } from 'vitest';
import { equipmentZone, saveEquipment, removeEquipment, footprint } from './equipment';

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
