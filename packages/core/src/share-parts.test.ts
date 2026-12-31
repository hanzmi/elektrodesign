import { expect, it } from 'vitest';
import { addFloor } from './commands';
import { type Command, execute } from './command';
import { emptyContact, saveContact } from './contacts';
import { History } from './history';
import { createSeededIdGenerator } from './ids';
import { type Project, createProject } from './model';
import {
  type AccessRights,
  allows,
  changedParts,
  emptyPart,
  fixRights,
  joinParts,
  mergeParts,
  onlyWritable,
  splitPart,
} from './share-parts';

const ids = createSeededIdGenerator(5);
const ctx = { ids, actor: 'user' as const };
const entry = ids.next();
const defect = ids.next();
const contract = ids.next();
const bill = ids.next();

/** Stavba, ve které záznamy odkazují na peníze. */
function house(): Project {
  const p = execute(createProject({ name: 'Dům' }, ids), addFloor({ name: '1.NP' }), ctx).state;
  return {
    ...p,
    siteStages: [{ id: 's', name: 'Hrubá stavba', budgetCents: 500, tasks: [], docs: [] }],
    defects: [{ id: defect, name: 'Prasklina', contractId: contract, photos: ['d.jpg'] }],
    diary: [
      {
        id: entry,
        work: 'Zdění',
        photos: [],
        invoiceIds: [bill],
        goods: [
          { id: 'g', name: 'Cihly', invoiceId: bill },
          { id: 'h', name: 'Písek' },
        ],
      },
    ],
    contracts: [{ id: contract, name: 'Zedník' }],
    invoices: [{ id: bill, number: '1' }],
    materialPricesCzk: { cihla: 20 },
    energy: { year: { sellKc: 1, investKc: 90_000, yearlyKc: 500 } },
  } as unknown as Project;
}
const copy = (p: Project, change: (p: Project) => void) => {
  const next = structuredClone(p);
  change(next);
  return next;
};

it('rozdělí stavbu na tři části a složí ji beze ztráty', () => {
  const p = house();
  const [plan, records, money] = (['plan', 'records', 'money'] as const).map((k) =>
    splitPart(p, k),
  );
  expect(joinParts({ plan: plan!, records: records!, money: money! })).toEqual(p);
});

it('výkres ani záznamy neprozradí ceny, smlouvy a doklady', () => {
  const p = house();
  const open = JSON.stringify([splitPart(p, 'plan'), splitPart(p, 'records')]);
  for (const secret of [contract, bill, '500', '90000', 'cihla', 'Zedník'])
    expect(open).not.toContain(secret);
  expect(JSON.stringify(splitPart(p, 'plan'))).not.toContain('Prasklina');
  expect(JSON.stringify(splitPart(p, 'money'))).not.toContain('Prasklina');
  // bez peněz zůstane platná stavba, jen v ní odkazy a částky chybí
  const seen = joinParts({ plan: splitPart(p, 'plan'), records: splitPart(p, 'records') });
  expect(seen.contracts).toBeUndefined();
  expect(seen.siteStages![0]!.budgetCents).toBeNull();
  expect(seen.defects![0]!.contractId).toBeNull();
  expect(seen.diary![0]).toMatchObject({ invoiceIds: [], goods: [{ name: 'Cihly' }, {}] });
});

it('úprava bez přístupu k penězům částky a odkazy nesmaže', () => {
  const p = house();
  const seen = joinParts({ plan: splitPart(p, 'plan'), records: splitPart(p, 'records') });
  const edited = copy(seen, (x) => {
    x.siteStages![0]!.name = 'Stěny';
    x.defects = [];
  });
  const back = joinParts({
    plan: splitPart(p, 'plan'),
    records: splitPart(edited, 'records'),
    money: splitPart(p, 'money'),
  });
  expect(back.siteStages![0]).toMatchObject({ name: 'Stěny', budgetCents: 500 });
  expect(back.defects).toEqual([]);
  expect(back.diary).toEqual(p.diary);
});

it('pozná, které části se úprava týká', () => {
  const p = house();
  const parts = (change: (p: Project) => void) => changedParts(p, copy(p, change));
  expect(parts(() => {})).toEqual([]);
  expect(parts((x) => (x.name = 'Chata'))).toEqual(['plan']);
  expect(parts((x) => (x.siteStages![0]!.name = 'Stěny'))).toEqual(['records']);
  expect(parts((x) => (x.siteStages![0]!.budgetCents = 1))).toEqual(['money']);
  expect(parts((x) => (x.defects![0]!.contractId = null))).toEqual(['money']);
  expect(parts((x) => (x.energy!.year!.investKc = 1))).toEqual(['money']);
  // smazaná vada s sebou bere i odkaz na smlouvu
  expect(parts((x) => (x.defects = []))).toEqual(['records']);
});

it('sloučí každou část zvlášť, rozpočet i název etapy zůstanou', () => {
  const p = house();
  const mine = copy(p, (x) => (x.siteStages![0]!.budgetCents = 700));
  const theirs = copy(p, (x) => (x.siteStages![0]!.name = 'Stěny'));
  const merge = (part: 'records' | 'money') =>
    mergeParts(splitPart(p, part), splitPart(mine, part), splitPart(theirs, part));
  const records = merge('records');
  const money = merge('money');
  expect([...records.conflicts, ...money.conflicts]).toEqual([]);
  const all = joinParts({ plan: splitPart(p, 'plan'), records: records.data, money: money.data });
  expect(all.siteStages![0]).toMatchObject({ name: 'Stěny', budgetCents: 700 });
});

it('nově zpřístupněná část se místním prázdnem nesmaže', () => {
  const p = house();
  const empty = emptyPart(p.id);
  const r = mergeParts(empty, empty, splitPart(p, 'money'));
  expect(r).toEqual({ data: splitPart(p, 'money'), conflicts: [] });
});

it('práva: peníze jen se záznamy, správce smí vše', () => {
  const none = { plan: 'read', records: 'none', money: 'write', admin: false } as const;
  expect(fixRights(none)).toEqual({ ...none, records: 'read' });
  expect(fixRights({ ...none, admin: true })).toEqual({
    plan: 'write',
    records: 'write',
    money: 'write',
    admin: true,
  });
});

it('historie odmítne změnu části jen ke čtení a stav nechá být', () => {
  const rights: AccessRights = { plan: 'read', records: 'write', money: 'none', admin: false };
  const history = new History(createProject({ name: 'Dům' }, ids));
  history.guard = onlyWritable(rights);
  const run = (c: Command) => () => history.execute(c, ctx);
  expect(run(addFloor({ name: '2.NP' }))).toThrow('jen číst');
  expect(history.state.floorOrder).toEqual([]);
  expect(history.canUndo).toBe(false);
  run(saveContact({ ...emptyContact(), name: 'Eva' }))();
  expect(history.state.contacts).toHaveLength(1);
  expect(allows(rights, 'records')).toBe(true);
  expect(allows(rights, 'plan')).toBe(false);
});
