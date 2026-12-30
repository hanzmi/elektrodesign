import { expect, it } from 'vitest';
import { execute } from './command';
import { planShift, timeline } from './site-schedule';
import { type SiteStage, saveStages, stageSummaries, upcoming } from './site-stages';
import {
  type SiteTask,
  type TaskMove,
  moveTask,
  normalizeTasks,
  removeTask,
  setTaskDone,
  taskRows,
} from './site-tasks';
import { fixture } from './testing';

const task = (id: string, parentId?: string, c: Partial<SiteTask> = {}): SiteTask => ({
  id,
  text: id,
  due: '',
  done: false,
  ...(parentId && { parentId }),
  ...c,
});
const tree = [
  task('střecha'),
  task('krov', 'střecha', { from: '2027-03-01', due: '2027-03-10', done: true }),
  task('krytina', 'střecha'),
  task('latě', 'krytina', { from: '2027-03-11', due: '2027-03-12', progress: 50 }),
  task('tašky', 'krytina', { due: '2027-03-20' }),
  task('okapy'),
];
const shape = (list: readonly SiteTask[] | null) =>
  list && taskRows(list).map((r) => `${r.number} ${r.task.id}`);
const stage = (tasks: SiteTask[], c: Partial<SiteStage> = {}): SiteStage => ({
  id: 's',
  name: 's',
  state: 'todo',
  from: '',
  to: '',
  budgetCents: null,
  note: '',
  tasks,
  docs: [],
  ...c,
});

it('podúkoly jdou za nadřazený úkol v libovolné hloubce a dostanou číslo', () => {
  expect(shape(normalizeTasks([...tree].reverse()))).toEqual([
    '1 okapy',
    '2 střecha',
    '2.1 krytina',
    '2.1.1 tašky',
    '2.1.2 latě',
    '2.2 krov',
  ]);
});

it('nadřazený úkol má termíny, splnění a postup z podúkolů', () => {
  const list = normalizeTasks(tree)!;
  const row = (id: string) => taskRows(list).find((r) => r.task.id === id)!;
  expect(row('krytina').task).toMatchObject({ from: '2027-03-11', due: '2027-03-20', done: false });
  expect(row('střecha').task).toMatchObject({ from: '2027-03-01', due: '2027-03-20' });
  expect([row('krytina').progress, row('střecha').progress, row('okapy').progress]).toEqual([
    25, 50, 0,
  ]);
  const done = normalizeTasks(setTaskDone(list, 'krytina', true))!;
  expect(done.filter((x) => x.done).map((x) => x.id)).toEqual([
    'střecha',
    'krov',
    'krytina',
    'latě',
    'tašky',
  ]);
  expect(done.some((x) => 'progress' in x)).toBe(false);
  // nový nesplněný podúkol nadřazený úkol znovu otevře
  expect(normalizeTasks([...done, task('hřeben', 'krytina')])![0]!.done).toBe(false);
});

it('odsazení, předsazení a posun berou celou větev', () => {
  const list = normalizeTasks(tree)!;
  const go = (id: string, move: TaskMove) => shape(moveTask(list, id, move));
  expect(go('okapy', 'in')).toEqual([
    '1 střecha',
    '1.1 krov',
    '1.2 krytina',
    '1.2.1 latě',
    '1.2.2 tašky',
    '1.3 okapy',
  ]);
  expect(go('krytina', 'out')).toEqual([
    '1 střecha',
    '1.1 krov',
    '2 krytina',
    '2.1 latě',
    '2.2 tašky',
    '3 okapy',
  ]);
  expect(go('latě', 'out')?.slice(3)).toEqual(['1.2.1 tašky', '1.3 latě', '2 okapy']);
  expect(go('okapy', 'up')?.[0]).toBe('1 okapy');
  expect(go('krov', 'down')).toContain('1.2 krov');
  expect([
    go('střecha', 'in'),
    go('střecha', 'up'),
    go('okapy', 'out'),
    go('okapy', 'down'),
  ]).toEqual([null, null, null, null]);
  expect(shape(removeTask(list, 'krytina'))).toEqual(['1 střecha', '1.1 krov', '2 okapy']);
});

it('příkaz úkoly srovná; kruh, neznámý nadřazený úkol a začátek po termínu odmítne', () => {
  const { project, user } = fixture();
  const save = (tasks: SiteTask[]) =>
    execute(project, saveStages({ stages: [stage(tasks)] }), user).state;
  const p = save(tree);
  expect(p.siteStages![0]!.tasks[0]).toMatchObject({ id: 'střecha', due: '2027-03-20' });
  expect(() => save([task('a', 'b'), task('b', 'a')])).toThrow('Neplatná');
  expect(() => save([task('a', 'x')])).toThrow('Neplatná');
  expect(() => save([task('a', undefined, { from: '2027-03-02', due: '2027-03-01' })])).toThrow(
    'Neplatná',
  );
  // počítají a připomínají se jen koncové úkoly
  expect(stageSummaries(p).stages[0]).toMatchObject({ done: 1, total: 4 });
  expect(upcoming(p, '2027-03-01').map((x) => x.id)).toEqual(['latě', 'tašky']);
});

it('posun etapy hne nesplněnými podúkoly a nadřazené úkoly přepočte', () => {
  const list = [
    stage([], { id: 'a', from: '2027-02-01', to: '2027-03-05' }),
    stage(normalizeTasks(tree)!, {
      from: '2027-03-01',
      to: '2027-03-20',
      after: [{ id: 'a', lagDays: 0 }],
    }),
  ];
  const tasks = planShift(list).stages[1]!.tasks;
  expect(tasks.map((x) => [x.id, x.from, x.due])).toEqual([
    ['střecha', '2027-03-01', '2027-03-25'],
    ['krov', '2027-03-01', '2027-03-10'],
    ['krytina', '2027-03-16', '2027-03-25'],
    ['latě', '2027-03-16', '2027-03-17'],
    ['tašky', undefined, '2027-03-25'],
    ['okapy', undefined, ''],
  ]);
});

it('osa sahá i přes úkoly a ukáže jen ty s datem', () => {
  const t = timeline([stage(normalizeTasks(tree)!)], '2027-03-15')!;
  expect([t.start, t.end]).toEqual(['2027-03-01', '2027-03-20']);
  expect(t.rows[0]!.tasks.map((r) => [r.task.id, r.late])).toEqual([
    ['střecha', false],
    ['krov', false],
    ['krytina', false],
    ['latě', true],
    ['tašky', false],
  ]);
});
