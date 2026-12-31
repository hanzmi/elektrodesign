import { expect, it } from 'vitest';
import { deleteInvoice, saveInvoice } from './commands';
import { execute } from './command';
import {
  type ContractChangeInput,
  type ContractInput,
  type ContractPaymentInput,
  contractOverview,
  contractSummary,
  paymentOutlook,
  removeContract,
  removeContractChange,
  removeContractPayment,
  saveContract,
  saveContractChange,
  saveContractPayment,
  tendersToContract,
  warrantyEnd,
} from './contracts';
import type { Id } from './ids';
import type { Project } from './model';
import { type SiteStage, saveStages, upcoming } from './site-stages';
import { decideTender, saveBid, saveTender } from './tenders';
import { fixture } from './testing';

const AT = '2026-12-01T10:00:00.000Z';
const TODAY = '2026-12-30';
const head = (c: Partial<ContractInput> = {}): ContractInput => ({
  name: 'Střecha',
  supplier: 'Tesař',
  contact: '',
  number: '',
  signedOn: '2026-12-01',
  dueOn: '2027-03-31',
  doneOn: '',
  stageId: null,
  tenderId: null,
  cents: 1_000_000,
  vat: 'incl',
  vatPct: null,
  warranty: '',
  warrantyMonths: null,
  handover: '',
  note: '',
  ...c,
});
const payment = (c: Partial<ContractPaymentInput> = {}): ContractPaymentInput => ({
  name: 'Záloha',
  kind: 'deposit',
  cents: 300_000,
  due: '',
  afterStageId: null,
  invoiceId: null,
  paidOn: '',
  note: '',
  ...c,
});
const change = (c: Partial<ContractChangeInput> = {}): ContractChangeInput => ({
  name: 'Vikýř',
  cents: 150_000,
  days: 10,
  state: 'pending',
  date: '',
  note: '',
  ...c,
});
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

function setup(c: Partial<ContractInput> = {}) {
  const { project, user } = fixture();
  let p: Project = project;
  const run = (command: Parameters<typeof execute>[1]) => (p = execute(p, command, user).state);
  run(saveStages({ stages: [stage('roof', { to: '2027-02-10' }), stage('last')] }));
  run(saveContract(head(c)));
  const contractId = p.contracts![0]!.id;
  const bill = (number: string, amount: number, paid: number): Id => {
    run(saveInvoice({ supplier: 'Tesař', number, date: '2026-12-10', amount, paid }));
    return p.invoices!.at(-1)!.id;
  };
  return {
    run,
    bill,
    contractId,
    now: () => p,
    contract: () => p.contracts![0]!,
    summary: () => contractSummary(p, p.contracts![0]!, TODAY),
    pay: (x: Partial<ContractPaymentInput>) =>
      run(saveContractPayment({ contractId, payment: payment(x) })),
    alter: (x: Partial<ContractChangeInput>) =>
      run(saveContractChange({ contractId, change: change(x) })),
  };
}

it('smlouva vznikne z přijaté nabídky a drží ji: jen jedna, přijetí pak nejde zrušit', () => {
  const { run, now } = setup();
  run(saveTender({ name: 'Okna', scope: '', stageId: null, due: '', note: '' }));
  const tenderId = now().tenders![0]!.id;
  const from = () => run(saveContract(head({ name: 'Okna', tenderId })));
  expect(from).toThrow('přijatou nabídku');
  run(
    saveBid({
      tenderId,
      at: AT,
      bid: {
        supplier: 'A',
        contact: '',
        state: 'received',
        number: '',
        askedOn: '',
        receivedOn: '',
        validUntil: '',
        cents: 500_000,
        vat: 'incl',
        vatPct: null,
        delivery: '',
        warranty: '',
        excluded: '',
        note: '',
      },
    }),
  );
  run(decideTender({ tenderId, bidId: now().tenders![0]!.bids[0]!.id, at: AT }));
  expect(tendersToContract(now()).map((x) => x.bid.supplier)).toEqual(['A']);
  from();
  expect(tendersToContract(now())).toEqual([]);
  expect(from).toThrow('už smlouva je');
  const revoke = () => run(decideTender({ tenderId, bidId: null, at: AT }));
  expect(revoke).toThrow('smlouva');
  run(removeContract({ id: now().contracts![1]!.id }));
  revoke();
});

it('do ceny a termínu se počítají jen schválené změny, čekající se vypíšou zvlášť', () => {
  const { alter, run, contractId, contract, summary } = setup();
  alter({});
  expect(summary()).toMatchObject({
    totalCents: 1_000_000,
    pending: 1,
    pendingCents: 150_000,
    endOn: '2027-03-31',
  });
  const first = contract().changes[0]!;
  run(saveContractChange({ contractId, change: { ...first, state: 'approved' } }));
  alter({ name: 'Bez okapů', cents: -50_000, days: -2, state: 'approved' });
  alter({ cents: 999, state: 'rejected' });
  expect(summary()).toMatchObject({
    changesCents: 100_000,
    totalCents: 1_100_000,
    pending: 0,
    endOn: '2027-04-08',
  });
  expect(() => alter({ cents: 0, days: 0 })).toThrow('dopad');
  expect(() => alter({ cents: -2_000_000, state: 'approved' })).toThrow('přesahují');
  // bez schválených víceprací by méněpráce mohly cenu převýšit
  alter({ cents: -1_090_000, state: 'approved' });
  expect(() => run(removeContractChange({ contractId, changeId: first.id }))).toThrow('přesahují');
});

it('kalendář: záloha bez faktury, platba s fakturou, pozastávka a zbytek k rozvržení', () => {
  const { pay, bill, now, summary, run, contractId } = setup();
  pay({ paidOn: '2026-12-05' });
  const invoiceId = bill('F1', 400_000, 100_000);
  pay({ name: 'Po krovu', kind: 'part', cents: 400_000, due: '2026-12-20', invoiceId });
  pay({ name: 'Pozastávka', kind: 'retention', cents: 50_000, due: '2028-01-31' });
  const s = summary();
  expect(s.payments.map((x) => [x.state, x.late, x.leftCents])).toEqual([
    ['paid', false, 0],
    ['billed', true, 300_000],
    ['planned', false, 50_000],
  ]);
  expect(s).toMatchObject({ paidCents: 400_000, toPlanCents: 250_000, heldCents: 50_000 });

  expect(() => pay({ invoiceId })).toThrow('jiné platbě');
  expect(() => pay({ invoiceId: bill('F2', 1, 0), paidOn: '2026-12-05' })).toThrow('u faktury');
  expect(() => pay({ due: '2027-01-01', afterStageId: 'roof' })).toThrow('obojí');
  const billed = now().contracts![0]!.payments[1]!;
  expect(() => run(removeContractPayment({ contractId, paymentId: billed.id }))).toThrow(
    'fakturovaná',
  );
  expect(() => run(removeContract({ id: contractId }))).toThrow('smazat ji nejde');
  expect(() => run(saveContract({ ...head(), id: contractId, signedOn: '' }))).toThrow('podpis');

  // smazaná faktura platbu nezruší, jen ji vrátí mezi plánované
  run(deleteInvoice({ id: invoiceId }));
  expect(summary().payments[1]).toMatchObject({ state: 'planned', leftCents: 400_000 });
});

it('nepodepsaná smlouva se do součtů nepočítá a nejde z ní platit', () => {
  const { pay, now } = setup({ signedOn: '' });
  pay({ due: '2027-01-15' });
  expect(contractOverview(now())).toMatchObject({ signed: 0, drafts: 1, contractedCents: 0 });
  expect(paymentOutlook(now(), TODAY).groups).toEqual([]);
  expect(upcoming(now(), TODAY)).toEqual([]);
  expect(() => pay({ paidOn: '2026-12-05' })).toThrow('není podepsaná');
});

it('platba po etapě se řídí harmonogramem a ve skluzu etapy není po splatnosti', () => {
  const { pay, now, run, summary } = setup();
  pay({ afterStageId: 'roof' });
  expect(summary().payments[0]).toMatchObject({ due: '2027-02-10', late: false });
  const to = (day: string, state: SiteStage['state']) =>
    run(saveStages({ stages: [stage('roof', { to: day, state }), stage('last')] }));
  to('2026-12-20', 'active');
  expect(summary().payments[0]).toMatchObject({ due: TODAY, late: false });
  to('2026-12-20', 'done');
  expect(summary().payments[0]).toMatchObject({ due: '2026-12-20', late: true });
  expect(() => run(saveStages({ stages: [stage('last')] }))).toThrow('smlouvy');
  expect(now().siteStages).toHaveLength(2);
});

it('výhled: po splatnosti, po měsících, bez termínu a faktury mimo smlouvy', () => {
  const { pay, now, bill } = setup();
  pay({ name: 'bez termínu', cents: 1 });
  pay({ name: 'únor', cents: 20, due: '2027-02-28' });
  pay({ name: 'leden 2', cents: 200, due: '2027-01-31' });
  pay({ name: 'leden 1', cents: 100, due: '2027-01-05' });
  pay({ name: 'dřív', cents: 5, due: '2026-12-29' });
  bill('mimo', 900, 400);
  const out = paymentOutlook(now(), TODAY);
  expect(out.groups.map((g) => [g.when, g.cents])).toEqual([
    ['late', 5],
    ['2027-01', 300],
    ['2027-02', 20],
    ['undated', 1],
  ]);
  expect(out.groups[1]!.items.map((x) => x.view.payment.name)).toEqual(['leden 1', 'leden 2']);
  expect(out).toMatchObject({ otherBillsCents: 500, unplanned: 1, unknown: 0 });
  expect(upcoming(now(), TODAY).map((x) => [x.kind, x.date, x.late])).toEqual([
    ['payment', '2026-12-29', true],
    ['payment', '2027-01-05', false],
    ['payment', '2027-01-31', false],
    ['payment', '2027-02-28', false],
    ['contract', '2027-03-31', false],
  ]);
});

it('bez sazby DPH se částka v jiném základu nedopočítá, jen se ohlásí', () => {
  const { pay, now, run, contractId, bill, summary } = setup({ vat: 'excl' });
  pay({ due: '2027-01-05' });
  pay({ name: 'Faktura', invoiceId: bill('F', 121_000, 121_000) });
  expect(contractOverview(now())).toMatchObject({ signed: 1, unknown: 1, contractedCents: 0 });
  expect(paymentOutlook(now(), TODAY)).toMatchObject({ unknown: 1 });
  expect(summary()).toMatchObject({ paidCents: 0, unknown: 1 });
  run(saveContract({ ...head({ vat: 'excl', vatPct: 21 }), id: contractId }));
  expect(contractOverview(now())).toMatchObject({ unknown: 0, contractedCents: 1_210_000 });
  expect(paymentOutlook(now(), TODAY).groups[0]!.cents).toBe(363_000);
  expect(summary()).toMatchObject({ paidCents: 100_000, unknown: 0 });
});

it('předané dílo už termín nepřipomíná', () => {
  const { now, run, contractId, summary } = setup({ dueOn: '2026-12-15' });
  expect(summary()).toMatchObject({ state: 'active', late: true });
  run(saveContract({ ...head({ doneOn: '2026-12-20' }), id: contractId }));
  expect(summary()).toMatchObject({ state: 'done', late: false });
  expect(upcoming(now(), TODAY)).toEqual([]);
  expect(() => run(saveContract(head({ signedOn: '', doneOn: '2026-12-20' })))).toThrow('podpisu');
});

it('konec záruky se počítá od předání a připomene se předem, po něm už ne', () => {
  const end = (doneOn: string, warrantyMonths: number | null) =>
    warrantyEnd({ doneOn, warrantyMonths });
  expect(end('2024-01-31', 1)).toBe('2024-02-29');
  expect(end('2024-02-29', 12)).toBe('2025-02-28');
  expect(end('2024-11-15', 60)).toBe('2029-11-15');
  expect(end('', 60)).toBe('');
  expect(end('2024-01-31', null)).toBe('');

  const { now } = setup({ doneOn: '2026-12-20', warrantyMonths: 2 });
  const kinds = (today: string) => upcoming(now(), today).map((x) => x.kind);
  expect(kinds('2026-12-20')).toEqual([]);
  expect(kinds('2026-12-22')).toEqual(['warranty']);
  expect(kinds('2027-02-20')).toEqual(['warranty']);
  expect(kinds('2027-02-21')).toEqual([]);
});
