import { expect, test } from 'vitest';
import {
  type BuildPlan,
  DEFAULT_BUILD_PLAN,
  buildOrder,
  buildPlanOf,
  createProject,
  createSeededIdGenerator,
  execute,
  saveBuildPlan,
} from '.';

const ids = createSeededIdGenerator(1);
const p = createProject({ name: 'Dům' }, ids);
const save = (plan: BuildPlan | null, from = p) =>
  execute(from, saveBuildPlan({ plan }), { ids, actor: 'user' }).state;
const change = (id: string, v: object): BuildPlan => ({
  ...DEFAULT_BUILD_PLAN,
  steps: DEFAULT_BUILD_PLAN.steps.map((s) => (s.id === id ? { ...s, ...v } : s)),
});

test('výchozí postup jde od terénu po venkovní úpravy a projekt ho nenese', () => {
  expect(p.buildPlan).toBeUndefined();
  const order = buildOrder(buildPlanOf(p).steps)!.map((s) => s.id);
  expect(order.slice(0, 3)).toEqual(['terrain', 'strips', 'earthing']);
  expect(order.indexOf('earthing')).toBeLessThan(order.indexOf('slab'));
  expect(save(null, save(DEFAULT_BUILD_PLAN)).buildPlan).toBeUndefined();
});
test('kruh v návaznostech neprojde a postup zůstane, jaký byl', () => {
  expect(buildOrder(change('terrain', { after: ['slab'] }).steps)).toBeNull();
  expect(() => save(change('terrain', { after: ['slab'] }))).toThrow('do kruhu');
  expect(() => save(change('slab', { after: ['slab'] }))).toThrow('do kruhu');
});
test('část ve dvou krocích, neznámý krok ani etapa neprojdou', () => {
  expect(() => save(change('slab', { parts: ['slab', 'walls'] }))).toThrow('jen do jednoho kroku');
  expect(() => save(change('slab', { after: ['x'] }))).toThrow('neexistuje');
  expect(() => save(change('slab', { stageId: 'x' }))).toThrow('v harmonogramu není');
  const move = { id: 'a', part: 'walls' as const, stepId: 'x' };
  expect(() => save({ ...DEFAULT_BUILD_PLAN, moves: [move] })).toThrow('neexistuje');
});
