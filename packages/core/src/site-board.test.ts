import { expect, it } from 'vitest';
import { execute } from './command';
import { type BoardGroup, moveCard, taskBoard } from './site-board';
import { planShift, rescheduleStages, taskConflicts, waitingFor } from './site-schedule';
import { type SiteStage, saveStages } from './site-stages';
import type { SiteTask } from './site-tasks';
import { fixture } from './testing';

const TODAY = '2027-03-10';
const task = (id: string, c: Partial<SiteTask> = {}): SiteTask => ({
  id,
  text: id,
  due: '',
  done: false,
  ...c,
});
const stage = (id: string, tasks: SiteTask[], c: Partial<SiteStage> = {}): SiteStage => ({
  id,
  name: id,
  state: 'todo',
  from: '',
  to: '',
  budgetCents: null,
  note: '',
  tasks,
  docs: [],
  ...c,
});
const after = (id: string, lagDays = 0) => ({ after: [{ id, lagDays }] });
const find = (stages: readonly SiteStage[], id: string) =>
  stages.flatMap((s) => s.tasks).find((x) => x.id === id)!;

it('úkol navazuje i přes etapy: posun projde řetěz, protáhne etapu a zahájené nechá', () => {
  const list = [
    stage('omítky', [task('malba', { from: '2027-03-05', due: '2027-03-06', ...after('štuk') })], {
      from: '2027-03-01',
      to: '2027-03-06',
    }),
    stage('stěny', [
      task('štuk', { from: '2027-03-03', due: '2027-03-04', ...after('drážky', 2) }),
      task('drážky', { from: '2027-03-01', due: '2027-03-03' }),
      task('úklid', { due: '2027-03-01', progress: 10, ...after('drážky') }),
      task('hotovo', { due: '2027-03-01', done: true, ...after('drážky') }),
    ]),
  ];
  expect(taskConflicts(list).map((c) => [c.taskId, c.afterId, c.earliest, c.days])).toEqual([
    ['štuk', 'drážky', '2027-03-06', 3],
    ['úklid', 'drážky', '2027-03-04', 3],
  ]);
  const plan = planShift(list);
  expect(plan.tasks.map((x) => [x.taskId, x.days])).toEqual([
    ['malba', 3],
    ['štuk', 3],
  ]);
  expect(find(plan.stages, 'štuk')).toMatchObject({ from: '2027-03-06', due: '2027-03-07' });
  expect(find(plan.stages, 'malba')).toMatchObject({ from: '2027-03-08', due: '2027-03-09' });
  expect(find(plan.stages, 'úklid').due).toBe('2027-03-01');
  expect(plan.extended).toEqual([{ stageId: 'omítky', days: 3 }]);
  expect(plan.stages[0]!.to).toBe('2027-03-09');
});

it('protažená etapa posune etapu, která na ni navazuje, i s jejími úkoly', () => {
  const list = [
    stage('b', [task('b1', { due: '2027-03-12' })], {
      from: '2027-03-11',
      to: '2027-03-20',
      ...after('a'),
    }),
    stage(
      'a',
      [
        task('a1', { from: '2027-03-01', due: '2027-03-08' }),
        task('a2', { from: '2027-03-05', due: '2027-03-10', ...after('a1') }),
      ],
      { from: '2027-03-01', to: '2027-03-10' },
    ),
  ];
  const plan = planShift(list);
  expect(plan.extended).toEqual([{ stageId: 'a', days: 4 }]);
  expect(plan.moves).toEqual([{ stageId: 'b', days: 4 }]);
  expect(find(plan.stages, 'b1').due).toBe('2027-03-16');
  expect(planShift(plan.stages)).toMatchObject({ moves: [], tasks: [], extended: [] });
});

it('návaznost nadřazeného úkolu platí pro celou větev', () => {
  const list = [
    stage('s', [
      task('strop'),
      task('izolace', { from: '2027-03-01', due: '2027-03-01' }),
      task('sádrokarton', { ...after('izolace') }),
      task('rošt', { parentId: 'sádrokarton', from: '2027-03-01', due: '2027-03-02' }),
      task('desky', { parentId: 'sádrokarton', from: '2027-03-04', due: '2027-03-05' }),
    ]),
  ];
  const { project, user } = fixture();
  const p = execute(project, saveStages({ stages: list }), user).state;
  const next = execute(p, rescheduleStages({}), user).state.siteStages!;
  expect(find(next, 'desky')).toMatchObject({ from: '2027-03-05', due: '2027-03-06' });
  expect(find(next, 'sádrokarton')).toMatchObject({ from: '2027-03-02', due: '2027-03-06' });
  expect(
    waitingFor(next)
      .get('rošt')!
      .map((x) => x.id),
  ).toEqual(['izolace']);
  expect(waitingFor(next).has('strop')).toBe(false);
});

it('uložení odmítne kruh, neznámý úkol i navázání na nadřazený; se smazaným úkolem vazba zanikne', () => {
  const { project, user } = fixture();
  const save = (p: typeof project, stages: SiteStage[]) =>
    execute(p, saveStages({ stages }), user).state;
  const ok = [stage('a', [task('1')]), stage('b', [task('2', after('1'))])];
  const p = save(project, ok);
  expect(() => save(p, [stage('a', [task('1', after('2'))]), ok[1]!])).toThrow('do kruhu');
  expect(() => save(p, [{ ...ok[0]!, ...after('b') }, ok[1]!])).toThrow('do kruhu');
  expect(() => save(p, [stage('a', [task('1', after('x'))])])).toThrow('Neznámý předchozí');
  for (const link of ['nad', 'pod'])
    expect(() =>
      save(p, [
        stage('a', [
          task('nad', link === 'pod' ? after('pod') : {}),
          task('pod', { parentId: 'nad', ...(link === 'nad' && after('nad')) }),
        ]),
      ]),
    ).toThrow('do kruhu');
  expect(() => save(p, [stage('a', [task('1')]), stage('b', [task('1', after('1'))])])).toThrow(
    'dvakrát',
  );
  expect(find(save(p, [stage('a', []), ok[1]!]).siteStages!, '2').after).toBeUndefined();
});

it('nástěnka: jen koncové úkoly, sloupce podle stavu, osoby, priority a etapy', () => {
  const list = [
    stage('a', [
      task('nad'),
      task('x', { parentId: 'nad', due: '2027-03-20', who: 'Petr' }),
      task('y', { parentId: 'nad', due: '2027-03-01', who: ' petr ', progress: 20 }),
    ]),
    stage('b', [
      task('z', { done: true, priority: 'urgent' }),
      task('w', { ...after('x'), who: 'Adam' }),
    ]),
  ];
  const cols = (by: BoardGroup, stages = list) =>
    taskBoard(stages, by, TODAY).map((c) => [c.key, c.cards.map((k) => k.row.task.id).join()]);
  expect(cols('state')).toEqual([
    ['todo', 'x,w'],
    ['active', 'y'],
    ['done', 'z'],
  ]);
  expect(cols('stage')).toEqual([
    ['a', 'y,x'],
    ['b', 'w,z'],
  ]);
  expect(cols('who')).toEqual([
    ['', 'z'],
    ['Adam', 'w'],
    ['Petr', 'y,x'],
  ]);
  expect(cols('priority').filter(([, x]) => x)).toEqual([
    ['urgent', 'z'],
    ['', 'y,x,w'],
  ]);
  const cards = taskBoard(list, 'state', TODAY).flatMap((c) => c.cards);
  expect(cards.find((c) => c.row.task.id === 'y')).toMatchObject({ late: true, parents: ['nad'] });
  expect(cards.find((c) => c.row.task.id === 'w')!.waits.map((x) => x.id)).toEqual(['x']);
});

it('přesun karty změní jen to, co sloupec znamená', () => {
  const list = [
    stage('a', [task('nad'), task('x', { parentId: 'nad', progress: 20, who: 'Petr' })]),
    stage('b', []),
  ];
  const move = (by: BoardGroup, key: string) => moveCard(list, by, 'x', key);
  expect(find(move('state', 'done')!, 'x')).toEqual(
    task('x', { parentId: 'nad', who: 'Petr', done: true }),
  );
  expect(find(move('state', 'active')!, 'x').progress).toBe(20);
  expect(find(moveCard(move('state', 'todo')!, 'state', 'x', 'active')!, 'x').progress).toBe(50);
  expect(find(move('who', '')!, 'x')).not.toHaveProperty('who');
  expect(find(move('priority', 'low')!, 'x').priority).toBe('low');
  const moved = move('stage', 'b')!;
  expect(moved[0]!.tasks.map((x) => x.id)).toEqual(['nad']);
  expect(moved[1]!.tasks).toEqual([task('x', { progress: 20, who: 'Petr' })]);
  expect(move('stage', 'neexistuje')).toBeNull();
  expect(moveCard(list, 'who', 'nad', 'Petr')).toBeNull();
});
