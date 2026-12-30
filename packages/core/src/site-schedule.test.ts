import { expect, it } from 'vitest';
import { execute } from './command';
import { planShift, rescheduleStages, scheduleConflicts, timeline } from './site-schedule';
import { type SiteStage, saveStages } from './site-stages';
import { fixture } from './testing';

const stage = (id: string, from: string, to: string, c: Partial<SiteStage> = {}): SiteStage => ({
  id,
  name: id,
  state: 'todo',
  from,
  to,
  budgetCents: null,
  note: '',
  tasks: [],
  docs: [],
  ...c,
});
const after = (id: string, lagDays = 0) => ({ after: [{ id, lagDays }] });
const dates = (list: readonly SiteStage[]) => list.map((s) => [s.id, s.from, s.to]);

it('navazující etapa začíná nejdřív den po konci předchozí, s odstupem později', () => {
  const list = [
    stage('a', '2027-03-01', '2027-03-10'),
    stage('b', '2027-03-11', '2027-03-20', after('a')),
    stage('c', '2027-03-21', '2027-03-25', after('b', 3)),
  ];
  expect(scheduleConflicts(list)).toEqual([
    { stageId: 'c', afterId: 'b', earliest: '2027-03-24', days: 3 },
  ]);
});

it('posun projde celý řetěz, zachová délku a dřív nic neposune', () => {
  const list = [
    stage('c', '2027-03-21', '2027-03-25', after('b')),
    stage('b', '2027-03-11', '2027-03-20', after('a')),
    stage('a', '2027-03-01', '2027-03-15'),
    stage('volná', '2027-05-01', '2027-05-02', after('a')),
  ];
  const { stages, moves } = planShift(list);
  expect(dates(stages)).toEqual([
    ['c', '2027-03-26', '2027-03-30'],
    ['b', '2027-03-16', '2027-03-25'],
    ['a', '2027-03-01', '2027-03-15'],
    ['volná', '2027-05-01', '2027-05-02'],
  ]);
  expect(moves).toEqual([
    { stageId: 'c', days: 5 },
    { stageId: 'b', days: 5 },
  ]);
  expect(scheduleConflicts(stages)).toEqual([]);
});

it('posun přes přechod na letní čas a konec roku nezmění počet dní', () => {
  const list = [
    stage('a', '2027-03-20', '2027-03-28'),
    stage('b', '2027-03-28', '2027-03-30', after('a')),
    stage('d', '2027-12-30', '2027-12-31'),
    stage('e', '2027-12-31', '2028-01-02', after('d')),
  ];
  expect(dates(planShift(list).stages)).toEqual([
    ['a', '2027-03-20', '2027-03-28'],
    ['b', '2027-03-29', '2027-03-31'],
    ['d', '2027-12-30', '2027-12-31'],
    ['e', '2028-01-01', '2028-01-03'],
  ]);
});

it('probíhající a hotová etapa se neposune, rozpor zůstane vidět', () => {
  const list = [
    stage('a', '2027-03-01', '2027-03-15'),
    stage('b', '2027-03-11', '2027-03-20', { ...after('a'), state: 'active' }),
  ];
  expect(planShift(list).moves).toEqual([]);
  expect(scheduleConflicts(planShift(list).stages)).toHaveLength(1);
});

it('s etapou se posunou její nesplněné úkoly a milníky, splněné ne; etapa bez data se přeskočí', () => {
  const list = [
    stage('a', '2027-03-01', '2027-03-15'),
    stage('b', '2027-03-11', '', {
      ...after('a'),
      tasks: [
        { id: '1', text: 'Beton', due: '2027-03-12', done: false, milestone: true },
        { id: '2', text: 'Hotovo', due: '2027-03-12', done: true },
        { id: '3', text: 'Bez termínu', due: '', done: false },
      ],
    }),
    stage('c', '', '', after('b')),
  ];
  const b = planShift(list).stages[1]!;
  expect([b.from, b.to]).toEqual(['2027-03-16', '']);
  expect(b.tasks.map((x) => x.due)).toEqual(['2027-03-17', '2027-03-12', '']);
});

it('příkaz posune etapy jedním krokem a kruhovou nebo neznámou návaznost odmítne', () => {
  const { project, user } = fixture();
  const a = stage('a', '2027-03-01', '2027-03-15');
  const b = stage('b', '2027-03-11', '2027-03-20', after('a'));
  const p = execute(project, saveStages({ stages: [a, b] }), user).state;
  expect(dates(execute(p, rescheduleStages({}), user).state.siteStages!)[1]).toEqual([
    'b',
    '2027-03-16',
    '2027-03-25',
  ]);
  const save = (stages: SiteStage[]) => () => execute(p, saveStages({ stages }), user).state;
  expect(save([{ ...a, ...after('b') }, b])).toThrow('do kruhu');
  expect(save([{ ...a, ...after('a') }])).toThrow('do kruhu');
  expect(save([{ ...a, ...after('x') }, b])).toThrow('Neznámá');
  // smazáním předchozí etapy návaznost zanikne
  expect(save([b])().siteStages![0]!.after).toBeUndefined();
});

it('osa zahrne etapy i milníky a označí zpoždění', () => {
  const list = [
    stage('a', '2027-03-01', '2027-03-15', {
      state: 'active',
      tasks: [{ id: '1', text: 'M', due: '2027-04-20', done: false, milestone: true }],
    }),
    stage('b', '', ''),
  ];
  expect(timeline(list, '2027-03-20')).toMatchObject({
    start: '2027-03-01',
    end: '2027-04-20',
    rows: [
      { stage: { id: 'a' }, late: true, milestones: [{ id: '1' }] },
      { stage: { id: 'b' }, late: false, milestones: [] },
    ],
  });
  expect(timeline([stage('b', '', '')], '2027-03-20')).toBeNull();
});
