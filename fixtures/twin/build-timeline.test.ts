import {
  type Command,
  DEFAULT_BUILD_PLAN,
  type Project,
  createSeededIdGenerator,
  execute,
  saveBuildPlan,
  saveDiaryEntry,
  saveStages,
} from '../../packages/core/src';
import {
  type BuildMoment,
  buildTimeline,
  buildView,
  builtAt,
  hiddenLines,
  LAYER_PART,
  meshOutlines,
  patchPart,
} from '../../packages/electrical/src';
import { sceneModel, visualScene } from '../../packages/geometry/src';
import { loadEdc, saveEdc } from '../../packages/io/src';
import { expect, test } from 'vitest';
import { buildHouseA } from '../foundation/house-a';

const ids = createSeededIdGenerator(9);
const apply = (p: Project, c: Command) => execute(p, c, { ids, actor: 'user' }).state;
const stage = (id: string, v: object = {}) => ({
  ...{ id, name: id, state: 'todo' as const, from: '', to: '', budgetCents: null, note: '' },
  ...{ tasks: [], docs: [], ...v },
});
const linked = (links: Record<string, string>) =>
  saveBuildPlan({
    plan: {
      ...DEFAULT_BUILD_PLAN,
      steps: DEFAULT_BUILD_PLAN.steps.map((s) => ({ ...s, stageId: links[s.id] ?? null })),
    },
  });
const house = buildHouseA();
/** Co je v okamžiku vidět: druhy těles a vrstvy. */
function shown(p: Project, at: BuildMoment, lifted: string[] = []) {
  const t = buildTimeline(p);
  const stands = builtAt(t, buildView(t, at), new Set(lifted) as never);
  return {
    solids: new Set(
      visualScene(p).patches.flatMap((x) =>
        x.solid && stands(patchPart(x), x.sourceId) ? [x.solid] : [],
      ),
    ),
    layers: new Set(
      [...hiddenLines(p, []).parts, ...meshOutlines(p)].flatMap((x) =>
        stands(LAYER_PART[x.layer], x.sourceId) ? [x.layer] : [],
      ),
    ),
  };
}
const index = (id: string) => buildTimeline(house).rows.findIndex((r) => r.step.id === id);

test('před betonáží je vidět zemnič a sítě, po ní jde deska dočasně odkrýt', () => {
  const before = shown(house, { kind: 'step', index: index('slab') - 1 });
  expect(before.layers).toEqual(new Set(['earthing', 'rebar']));
  expect(before.solids.has('baseSlab')).toBe(false);
  const poured = { kind: 'step', index: index('slab') } as const;
  expect(shown(house, poured).solids.has('baseSlab')).toBe(true);
  expect(shown(house, poured, ['slab']).solids.has('baseSlab')).toBe(false);
  expect(shown(house, poured, ['slab']).layers).toEqual(before.layers);
  expect(shown(house, { kind: 'step', index: -1 }).solids.size).toBe(0);
});

test('přetáčení nemění projekt a součet kroků je vždy celý dům', () => {
  const json = JSON.stringify(house);
  const total = JSON.stringify(buildTimeline(house).total);
  for (const i of [-1, 5, 14, 5, -1]) {
    shown(house, { kind: 'step', index: i });
    const t = buildTimeline(house);
    expect(JSON.stringify(t.total)).toBe(total);
    const sum = t.rows.reduce((n, r) => n + r.amount.volumeM3, 0);
    expect(sum).toBeCloseTo(t.total.volumeM3, 9);
  }
  expect(JSON.stringify(house)).toBe(json);
});

test('termín se bere z etapy, bez termínu krok nikdy není hotový', () => {
  const at = (from: string, to: string) =>
    apply(
      apply(house, saveStages({ stages: [stage('zaklady', { from, to })] })),
      linked({ slab: 'zaklady' }),
    );
  const day = (p: Project, d: string) => buildView(buildTimeline(p), { kind: 'day', day: d });
  const p = at('2027-04-01', '2027-04-10');
  expect([...day(p, '2027-04-10').built]).toEqual(['slab']);
  expect(day(p, '2027-04-05')).toMatchObject({ current: 'slab' });
  expect(day(p, '2027-04-05').built.size).toBe(0);
  expect(day(p, '2099-01-01').undated).toHaveLength(14);
  const later = at('2027-05-01', '2027-05-10');
  expect(day(later, '2027-04-10').built.size).toBe(0);
  expect(buildTimeline(later).rows.find((r) => r.step.id === 'slab')).toMatchObject({
    ...{ from: '2027-05-01', state: 'planned' },
  });
  expect(loadEdc(saveEdc(p)).project.buildPlan).toEqual(p.buildPlan);
});

test('plán se liší od hotového a doloženého provedení', () => {
  const stages = [
    stage('a', { state: 'done' }),
    stage('b', { state: 'done' }),
    stage('c', { state: 'active' }),
  ];
  let p = apply(
    apply(house, saveStages({ stages })),
    linked({ strips: 'a', slab: 'b', walls: 'c' }),
  );
  const entry = {
    ...{ date: '2027-04-02', stageId: 'a', work: 'Pasy vylité', draft: false },
    ...{ crew: '', weather: '', photos: [], invoiceIds: [] },
  };
  p = apply(p, saveDiaryEntry(entry));
  const t = buildTimeline(p);
  const state = (id: string) => t.rows.find((r) => r.step.id === id)!.state;
  expect(['strips', 'slab', 'walls', 'roof'].map(state)).toEqual([
    ...['documented', 'done', 'active', 'undated'],
  ]);
  expect([...buildView(t, { kind: 'actual' }).built]).toEqual(['strips', 'slab']);
});

test('před zakrytím se hlásí krok, který další zakryje; nezařazená část je zvlášť', () => {
  const t = buildTimeline(house);
  expect(buildView(t, { kind: 'step', index: index('rebar') }).check).toContain('rebar');
  expect(buildView(t, { kind: 'step', index: index('slab') }).check).not.toContain('rebar');
  const plan = {
    ...DEFAULT_BUILD_PLAN,
    steps: DEFAULT_BUILD_PLAN.steps.map((s) => (s.id === 'gravel' ? { ...s, parts: [] } : s)),
  };
  const loose = buildTimeline(apply(house, saveBuildPlan({ plan })));
  expect(loose.unassigned.map((x) => x.part)).toEqual(['gravel']);
  expect(loose.total).toEqual(t.total);
  const strip = sceneModel(house).solids.find((s) => s.kind === 'footing')!.sourceId;
  const moved = apply(
    house,
    saveBuildPlan({
      plan: {
        ...DEFAULT_BUILD_PLAN,
        moves: [{ id: strip, part: 'strips', stepId: 'outdoor' }],
      },
    }),
  );
  const rows = buildTimeline(moved).rows;
  expect(rows.find((r) => r.step.id === 'outdoor')!.parts.strips!.pieces).toBe(1);
  expect(rows.find((r) => r.step.id === 'strips')!.parts.strips!.pieces).toBe(3);
});
