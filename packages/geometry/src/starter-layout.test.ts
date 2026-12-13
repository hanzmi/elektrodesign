import { expect, it } from 'vitest';
import { addFloor, createProject, createSeededIdGenerator, execute } from '@ed/core';
import { starterLayout } from './starter-layout';
import { resolveFloorRooms } from './resolve';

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
it('rozměry pokoje jsou vnitřní a neplatná šířka nevytvoří stěny', () => {
  const { p, ctx, floor } = base();
  const options = { kind: 'room' as const, width: 3550, height: 4250, name: 'Pokoj' };
  const result = starterLayout(p, ctx, options);
  expect(resolveFloorRooms(result, floor).rooms[0]?.areaM2).toBeCloseTo(3.55 * 4.25, 4);
  expect(() => starterLayout(p, ctx, { ...options, width: 0 })).toThrow();
  expect(Object.keys(p.walls)).toHaveLength(0);
});
it('ukázkový byt obsahuje dva oddělené pokoje, dvě okna a dvoje dveře', () => {
  const { p, ctx, floor } = base();
  const result = starterLayout(p, ctx, { kind: 'example', names: ['A', 'B'] });
  const rooms = resolveFloorRooms(result, floor).rooms;
  expect(rooms).toHaveLength(2);
  for (const room of rooms) expect(room.areaM2).toBeCloseTo(15.76);
  expect(
    Object.values(result.openings)
      .map((o) => o.kind)
      .sort(),
  ).toEqual(['door', 'door', 'window', 'window']);
});
