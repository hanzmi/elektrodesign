import { expect, it } from 'vitest';
import { execute } from './command';
import { saveInvoice } from './commands';
import { saveInspection } from './inspections';
import { type DiaryInput, emptySite, saveDiaryEntry, saveSite } from './site';
import { type SiteStage, currentStage, saveStages, stageSummaries, upcoming } from './site-stages';
import { fixture } from './testing';

const stage = (id: string, c: Partial<SiteStage> = {}): SiteStage => ({
  id,
  name: id,
  state: 'todo',
  from: '',
  to: '',
  budgetCents: null,
  note: '',
  tasks: [],
  docs: [],
  ...c,
});
const task = (id: string, due: string, done = false) => ({ id, text: id, due, done });

it('postup etapy, hodiny a faktury; společná faktura se nepřičte dvakrát', () => {
  const { project, user } = fixture();
  let p = execute(
    project,
    saveStages({
      stages: [stage('a', { tasks: [task('1', '', true), task('2', '')] }), stage('b')],
    }),
    user,
  ).state;
  for (const number of ['1', '2'])
    p = execute(
      p,
      saveInvoice({ supplier: 'S', number, date: '2026-12-01', amount: 100, paid: 0 }),
      user,
    ).state;
  const [one, two] = p.invoices!.map((i) => i.id);
  const add = (c: Partial<DiaryInput>) => {
    const base = { date: '2026-12-01', work: 'x', crew: '', weather: '', photos: [] };
    p = execute(p, saveDiaryEntry({ ...base, invoiceIds: [], ...c }), user).state;
  };
  add({ stageId: 'a', invoiceIds: [one!, two!] });
  add({ stageId: 'a', invoiceIds: [one!] });
  add({ stageId: 'b', invoiceIds: [two!] });
  add({ stageId: 'b', invoiceIds: [one!], draft: true });
  const r = stageSummaries(p);
  expect(r.stages.map((s) => [s.done, s.total, s.entries, s.billIds])).toEqual([
    [1, 2, 2, [one]],
    [0, 0, 1, []],
  ]);
  expect(r.sharedBillIds).toEqual([two]);
  expect(() => execute(p, saveStages({ stages: [stage('a')] }), user)).toThrow('denní zápisy');
  expect(() => execute(p, saveDiaryEntry({ ...p.diary![0]!, stageId: 'neznámá' }), user)).toThrow(
    'Neplatný zápis',
  );
  expect(() =>
    execute(
      p,
      saveStages({ stages: [stage('a', { from: '2026-02-01', to: '2026-01-01' })] }),
      user,
    ),
  ).toThrow('Neplatná etapa');
});

it('blížící se věci: úkoly, neprovedené kontroly a končící záruky podle data', () => {
  const { project, user } = fixture();
  const doc = (id: string, until: string) => ({ id, name: id, where: '', until });
  let p = execute(
    project,
    saveStages({
      stages: [
        stage('hotová', { state: 'done' }),
        stage('běží', {
          state: 'active',
          tasks: [task('pozdě', '2026-12-01'), task('hotovo', '2026-12-02', true), task('bez', '')],
        }),
      ],
    }),
    user,
  ).state;
  p = execute(
    p,
    saveSite({
      card: { ...emptySite(), docs: [doc('blízko', '2027-01-20'), doc('daleko', '2029-01-01')] },
      at: '2026-12-28T00:00:00.000Z',
      author: '',
    }),
    user,
  ).state;
  const check = {
    kind: 'water' as const,
    name: 'voda',
    date: '2027-01-02',
    floorId: null,
    roomId: null,
    wallId: null,
    responsible: '',
    note: '',
    defects: [],
    photos: [],
    entryId: null,
  };
  p = execute(p, saveInspection({ ...check, result: 'pending' }), user).state;
  p = execute(p, saveInspection({ ...check, result: 'ok' }), user).state;
  expect(upcoming(p, '2026-12-28').map((x) => [x.kind, x.name, x.late])).toEqual([
    ['task', 'pozdě', true],
    ['inspection', 'voda', false],
    ['document', 'blízko', false],
  ]);
  expect(currentStage(p)!.id).toBe('běží');
});
