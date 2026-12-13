import { expect, it } from 'vitest';
import { addFloor, createProject, createSeededIdGenerator, execute } from '@ed/core';
import { starterLayout } from './starter-layout';
import { placeDevice } from './device-commands';
import { wallElevation, sectionGaps } from './wall-elevation';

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
