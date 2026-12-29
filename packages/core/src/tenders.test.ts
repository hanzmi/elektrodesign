import { expect, it } from 'vitest';
import { execute } from './command';
import type { Id } from './ids';
import type { Project } from './model';
import { saveStages, upcoming } from './site-stages';
import {
  type BidInput,
  bidPrice,
  decideTender,
  removeBid,
  removeTender,
  saveBid,
  saveTender,
  tenderOverview,
  tenderSummary,
} from './tenders';
import { fixture } from './testing';

const AT = '2026-12-01T10:00:00.000Z';
const LATER = '2026-12-05T10:00:00.000Z';
const bid = (supplier: string, c: Partial<BidInput> = {}): BidInput => ({
  supplier,
  contact: '',
  state: 'received',
  number: '',
  askedOn: '',
  receivedOn: '',
  validUntil: '',
  cents: 100_000,
  vat: 'incl',
  vatPct: null,
  delivery: '',
  warranty: '',
  excluded: '',
  note: '',
  ...c,
});

function setup() {
  const { project, user } = fixture();
  let p: Project = project;
  const run = (command: Parameters<typeof execute>[1]) => (p = execute(p, command, user).state);
  run(saveTender({ name: 'Střecha', scope: '', stageId: null, due: '', note: '' }));
  const tenderId = p.tenders![0]!.id;
  const add = (b: BidInput, at = AT): Id => {
    run(saveBid({ tenderId, bid: b, at }));
    return p.tenders![0]!.bids.at(-1)!.id;
  };
  return { run, add, tenderId, now: () => p, tender: () => p.tenders![0]! };
}

it('každá změna stavu nebo ceny zůstane v historii, jiná úprava ne', () => {
  const { run, add, tenderId, tender } = setup();
  const id = add(bid('A', { state: 'asked', cents: null }));
  const save = (b: BidInput) => run(saveBid({ tenderId, bid: { ...b, id }, at: LATER }));
  save(bid('A', { cents: 200_000 }));
  save(bid('A', { cents: 200_000, note: 'volat v pondělí' }));
  save(bid('A', { cents: 180_000, state: 'negotiating' }));
  expect(tender().bids[0]!.log.map((l) => [l.state, l.cents])).toEqual([
    ['asked', null],
    ['received', 200_000],
    ['negotiating', 180_000],
  ]);
});

it('přijatá je nejvýš jedna; ostatní nevybrané a zrušení přijetí stavy vrátí', () => {
  const { run, add, tenderId, tender } = setup();
  const a = add(bid('A'));
  add(bid('B', { state: 'negotiating' }));
  const c = add(bid('C', { state: 'declined', cents: null }));
  run(decideTender({ tenderId, bidId: a, at: LATER }));
  expect(tender().bids.map((b) => b.state)).toEqual(['accepted', 'rejected', 'declined']);
  expect(() => run(decideTender({ tenderId, bidId: c, at: LATER }))).toThrow('už je přijatá');
  // přijatou nejde potichu změnit ani smazat
  expect(() => run(saveBid({ tenderId, bid: { ...bid('A'), id: a }, at: LATER }))).toThrow(
    'přijatá',
  );
  expect(() => run(removeBid({ tenderId, bidId: a }))).toThrow('přijatá');
  expect(() => run(removeTender({ id: tenderId }))).toThrow('přijatou');
  run(decideTender({ tenderId, bidId: null, at: LATER }));
  expect(tender().bids.map((b) => b.state)).toEqual(['received', 'negotiating', 'declined']);
});

it('zrušení přijetí nechá dříve nevybranou nabídku nevybranou', () => {
  const { run, add, tenderId, tender } = setup();
  const a = add(bid('A'));
  add(bid('B', { state: 'rejected' }));
  run(decideTender({ tenderId, bidId: a, at: LATER }));
  run(decideTender({ tenderId, bidId: null, at: LATER }));
  expect(tender().bids.map((b) => b.state)).toEqual(['received', 'rejected']);
});

it('přijmout jde jen nabídka s cenou a stav přijatá se nedá obejít úpravou', () => {
  const { run, add, tenderId } = setup();
  const a = add(bid('A', { cents: null }));
  expect(() => run(decideTender({ tenderId, bidId: a, at: AT }))).toThrow('cenu');
  expect(() => add(bid('B', { state: 'accepted' as never }))).toThrow('Neplatná nabídka');
});

it('DPH se nedomýšlí a porovnává se jen ve stejném základu', () => {
  expect(bidPrice({ cents: 100_000, vat: 'excl', vatPct: 12 })).toEqual({
    net: 100_000,
    gross: 112_000,
  });
  expect(bidPrice({ cents: 112_000, vat: 'incl', vatPct: 12 })).toEqual({
    net: 100_000,
    gross: 112_000,
  });
  expect(bidPrice({ cents: 100_000, vat: 'excl', vatPct: null })).toEqual({
    net: 100_000,
    gross: null,
  });
  const { add, now } = setup();
  const a = add(bid('A', { cents: 120_000 }));
  const b = add(bid('B', { cents: 100_000, vat: 'excl' }));
  const c = add(bid('C', { cents: 110_000 }));
  add(bid('D', { cents: 1, state: 'rejected' }));
  const view = tenderSummary(now(), now().tenders![0]!, '2026-12-02');
  expect(view.lowestId).toBe(c);
  expect(view.incomparable).toEqual([b]);
  expect(view.bids.find((x) => x.bid.id === a)!.compareCents).toBe(120_000);
});

it('jediná cena není nejnižší a prošlá platnost se označí', () => {
  const { add, now } = setup();
  add(bid('A', { validUntil: '2026-12-01' }));
  const view = tenderSummary(now(), now().tenders![0]!, '2026-12-02');
  expect(view.lowestId).toBeNull();
  expect(view.bids[0]!.expired).toBe(true);
});

it('přehled počítá čekající, k rozhodnutí a přijaté; cena bez sazby se přizná', () => {
  const { run, add, tenderId, now } = setup();
  add(bid('A', { state: 'asked', cents: null }));
  expect(tenderOverview(now())).toMatchObject({ waiting: 1, toDecide: 0, decided: 0 });
  const b = add(bid('B', { cents: 50_000, vat: 'excl' }));
  expect(tenderOverview(now())).toMatchObject({ waiting: 0, toDecide: 1, decided: 0 });
  run(decideTender({ tenderId, bidId: b, at: AT }));
  expect(tenderOverview(now())).toEqual({
    waiting: 0,
    toDecide: 0,
    decided: 1,
    acceptedCents: 0,
    unknown: 1,
  });
});

it('připomene termín a platnost jen u nerozhodnuté poptávky', () => {
  const { run, add, tenderId, now } = setup();
  run(saveTender({ ...head, id: tenderId, due: '2026-12-10' }));
  const a = add(bid('A', { validUntil: '2026-12-12' }));
  add(bid('B', { state: 'asked', cents: null }));
  add(bid('C', { validUntil: '2027-06-01' }));
  expect(upcoming(now(), '2026-12-02').map((x) => [x.kind, x.name])).toEqual([
    ['tender', 'Střecha'],
    ['bid', 'Střecha · A'],
  ]);
  run(decideTender({ tenderId, bidId: a, at: AT }));
  expect(upcoming(now(), '2026-12-02')).toEqual([]);
});
const head = { name: 'Střecha', scope: '', stageId: null, due: '', note: '' };

it('etapu s poptávkou nejde odebrat a neznámou nejde vybrat', () => {
  const { run, tenderId } = setup();
  const stage = {
    id: 's',
    name: 'Střecha',
    state: 'todo' as const,
    from: '',
    to: '',
    budgetCents: null,
    note: '',
    tasks: [],
    docs: [],
  };
  expect(() => run(saveTender({ ...head, id: tenderId, stageId: 's' }))).toThrow('Neznámá etapa');
  run(saveStages({ stages: [stage] }));
  run(saveTender({ ...head, id: tenderId, stageId: 's' }));
  expect(() => run(saveStages({ stages: [] }))).toThrow('poptávky');
});
