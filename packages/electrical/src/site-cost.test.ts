import {
  type DiaryInput,
  type Id,
  type Invoice,
  type Project,
  createProject,
  createSeededIdGenerator,
  deleteInvoice,
  execute,
  removeSiteCost,
  saveContract,
  saveContractPayment,
  saveDiaryEntry,
  saveSiteCost,
  saveStages,
  setOwnRate,
} from '@ed/core';
import { expect, it } from 'vitest';
import type { BomLine } from './project-bom';
import {
  costToFinish,
  invoiceDeliveries,
  materialBalance,
  siteSpending,
  stageMoney,
} from './site-cost';

const ids = createSeededIdGenerator(3);
const user = { ids, actor: 'user' as const };
const bill = ids.next();
const line = (key: string, qty: number, priceCzk: number | null): BomLine => ({
  key,
  unit: 'm',
  priceCzk,
  missing: 0,
  trade: 'electrical',
  qty,
  spec: { group: 'cable', cableType: null },
  sources: [
    { id: key as Id, at: { kind: 'device', id: key as Id }, roomId: null, qty, missing: 0 },
  ],
});
const lines = [line('cable:a', 100, 10), line('cable:b', 10, 50), line('cable:c', 5, null)];
const invoice = (c: Partial<Invoice> = {}): Invoice => ({
  id: bill,
  supplier: 'S',
  number: '1',
  date: '2026-12-01',
  amount: 100_000,
  paid: 40_000,
  allocations: [
    { key: 'cable:a', name: 'Kabel A', cents: 30_000 },
    { key: 'cable:b', name: 'Kabel B', cents: 60_000 },
  ],
  ...c,
});
const goods = (c: object) => ({
  id: ids.next(),
  kind: 'delivered' as const,
  name: 'Kabel A',
  qty: 50,
  unit: 'm',
  note: '',
  itemKey: 'cable:a',
  invoiceId: bill,
  ...c,
});
const entry = (c: Partial<DiaryInput>): DiaryInput => ({
  date: '2026-12-02',
  work: 'x',
  crew: '',
  weather: '',
  photos: [],
  invoiceIds: [bill],
  ...c,
});
const base = (): Project => ({ ...createProject({ name: 'T' }, ids), invoices: [invoice()] });
const run = (p: Project, ...list: Parameters<typeof execute>[1][]) =>
  list.reduce((s, c) => execute(s, c, user).state, p);

it('faktura ve více zápisech a výdajích se počítá jednou, vlastní práce zvlášť', () => {
  const person = {
    id: 'a',
    name: '',
    surname: 'V',
    firm: '',
    from: '',
    to: '',
    hours: 8,
    kind: 'own' as const,
  };
  let p = run(
    base(),
    saveDiaryEntry(entry({ people: [person] })),
    saveDiaryEntry(entry({ date: '2026-12-03', people: [person] })),
    saveSiteCost({
      date: '2026-12-02',
      kind: 'transport',
      name: 'Doprava',
      cents: 10_000,
      invoiceId: bill,
    }),
    saveSiteCost({
      date: '2026-12-02',
      kind: 'labour',
      name: 'Zedník',
      cents: 50_000,
      invoiceId: null,
    }),
  );
  expect(siteSpending(p)).toMatchObject({
    invoiceCents: 100_000,
    cashCents: 50_000,
    totalCents: 150_000,
    paidCents: 90_000,
    ownHours: 16,
    ownWorkCents: null,
    kinds: [
      { kind: 'labour', cents: 50_000 },
      { kind: 'transport', cents: 10_000 },
    ],
  });
  p = run(p, setOwnRate({ cents: 30_000 }));
  expect(siteSpending(p)).toMatchObject({ totalCents: 150_000, ownWorkCents: 480_000 });
  // smazaná faktura nesmí nechat výdaj viset a tvářit se jako hotovost
  const gone = run(p, deleteInvoice({ id: bill }));
  expect(gone.siteCosts!.items.map((c) => c.name)).toEqual(['Zedník']);
  expect(siteSpending(gone).totalCents).toBe(50_000);
  const cost = p.siteCosts!.items[1]!;
  expect(siteSpending(run(p, removeSiteCost({ id: cost.id }))).totalCents).toBe(100_000);
  expect(() =>
    run(p, saveSiteCost({ ...cost, id: undefined, cents: 90_001, invoiceId: bill })),
  ).toThrow('přesahují');
});

it('odhad dokončení přičte jen zbytek plánu a přizná překročení i chybějící ceny', () => {
  const r = costToFinish(base(), lines);
  // A: plán 1 000 Kč, fakturováno 300; B: plán 500, fakturováno 600; C bez ceny
  expect(r).toMatchObject({ planCents: 150_000, leftCents: 70_000, unassignedCents: 10_000 });
  expect(r.forecastCents).toBe(170_000);
  expect(r.overrun.map((x) => x.key)).toEqual(['cable:b']);
  expect(r.unpriced.map((x) => x.key)).toEqual(['cable:c']);
});

it('materiál: nákup, spotřeba, zůstatek, opakovaný řádek a neúplné množství', () => {
  const p = run(
    base(),
    saveDiaryEntry(entry({ goods: [goods({}), goods({ name: 'Cement', itemKey: undefined })] })),
    saveDiaryEntry(
      entry({
        date: '2026-12-03',
        goods: [
          goods({}),
          goods({ kind: 'used', qty: 30.5, invoiceId: undefined }),
          goods({ kind: 'stored', note: 'Garáž' }),
          goods({ name: 'cement ', itemKey: undefined, kind: 'used', qty: null }),
        ],
      }),
    ),
    saveDiaryEntry(entry({ draft: true, goods: [goods({ qty: 999 })] })),
  );
  expect(materialBalance(p)).toMatchObject([
    { name: 'Kabel A', delivered: 100, used: 30.5, left: 69.5, stored: 'Garáž', repeated: true },
    { name: 'Cement', delivered: 50, used: 0, incomplete: true, repeated: false },
  ]);
  expect(invoiceDeliveries(p, bill, lines).map((g) => [g.itemKey, g.unit, g.qty])).toEqual([
    ['cable:a', 'm', null],
    ['cable:b', 'm', null],
  ]);
});

it('peníze po etapách: faktura patří k etapě smlouvy a počítá se jednou', () => {
  const stage = (id: string, budgetCents: number | null) => ({
    id,
    name: id,
    state: 'todo' as const,
    from: '',
    to: '',
    budgetCents,
    note: '',
    tasks: [],
    docs: [],
  });
  const contract = {
    name: 'Střecha',
    supplier: 'S',
    contact: '',
    number: '',
    signedOn: '2026-12-01',
    dueOn: '',
    doneOn: '',
    stageId: 'roof',
    tenderId: null,
    cents: 500_000,
    vat: 'incl' as const,
    vatPct: null,
    warranty: '',
    warrantyMonths: null,
    handover: '',
    note: '',
  };
  const payment = {
    name: 'Záloha',
    kind: 'deposit' as const,
    cents: 50_000,
    due: '',
    afterStageId: null,
    invoiceId: null,
    paidOn: '2026-12-02',
    note: '',
  };
  const other = { ...invoice(), id: ids.next(), number: '2', amount: 10_000, paid: 10_000 };
  delete other.allocations;
  let p: Project = {
    ...base(),
    invoices: [invoice(), other],
  };
  const run = (command: Parameters<typeof execute>[1]) => (p = execute(p, command, user).state);
  run(saveStages({ stages: [stage('roof', 400_000), stage('floor', null)] }));
  run(saveContract(contract));
  run(saveContract({ ...contract, name: 'Návrh', signedOn: '' }));
  const contractId = p.contracts![0]!.id;
  run(saveContractPayment({ contractId, payment }));
  run(saveContractPayment({ contractId, payment: { ...payment, paidOn: '', invoiceId: bill } }));
  // deník uvádí fakturu v jiné etapě, přednost má smlouva
  run(saveDiaryEntry({ ...entry({ invoiceIds: [bill] }), stageId: 'floor' }));
  const { rows, unknown } = stageMoney(p);
  expect(unknown).toBe(0);
  expect(
    rows.map((r) => [r.stage?.id, r.planCents, r.contractedCents, r.billedCents, r.paidCents]),
  ).toEqual([
    ['roof', 400_000, 500_000, 100_000, 90_000],
    ['floor', null, 0, 0, 0],
    [undefined, null, 0, 10_000, 10_000],
  ]);
});
