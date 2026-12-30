import { createProject, createSeededIdGenerator, type Id, type Project } from '@ed/core';
import { expect, it } from 'vitest';
import {
  actualCosts,
  compareOffers,
  invoiceNet,
  lineCost,
  projectCost,
  statusChanges,
} from './cost';
import { bomTotals, isPriceOld, workHours, type BomLine } from './project-bom';

const ids = createSeededIdGenerator(5);
const [roomA, roomB, first, second, other] = Array.from({ length: 5 }, () => ids.next()) as [
  Id,
  Id,
  Id,
  Id,
  Id,
];
function line(
  key: string,
  unit: BomLine['unit'],
  priceCzk: number | null,
  rooms: [Id | null, number][],
  missing = 0,
): BomLine {
  return {
    key,
    unit,
    priceCzk,
    missing,
    trade: 'electrical',
    qty: rooms.reduce((n, r) => n + r[1], 0),
    spec: key.startsWith('work:')
      ? { group: 'work', job: 'hole' }
      : { group: 'cable', cableType: null },
    sources: rooms.map(([roomId, qty], i) => ({
      id: (key + i) as Id,
      at: { kind: 'device', id: (key + i) as Id },
      roomId,
      qty,
      missing: i ? 0 : missing,
    })),
  };
}
const cable = line('cable:x', 'm', 10, [
  [roomA, 60],
  [roomB, 30],
]);
const socket = line('device:s', 'ks', 100, [
  [roomA, 3],
  [null, 1],
]);
const work = line('work:hole', 'ks', null, [[roomA, 4]]);
const lines = [cable, socket, work];
const project = (extra: Partial<Project> = {}): Project => ({
  ...createProject({ name: 'T' }, createSeededIdGenerator(1)),
  ...extra,
  costSettings: { mode: 'company', ...extra.costSettings },
});
const offer = (
  id: Id,
  supplier: string,
  version: number,
  items: Project['offers'][Id]['items'],
) => ({
  id,
  supplier,
  version,
  items,
  number: '1',
  date: '2026-01-01',
  validUntil: null,
  origin: 'manual' as const,
  locked: false,
});

it('bez nastavení je náklad stejný jako výkaz a prodej, DPH i marže zůstanou neznámé', () => {
  const p = project();
  const cost = projectCost(p, lines);
  expect(cost.total.costCents).toBe(bomTotals(p, lines).totalCents);
  expect(cost.total).toMatchObject({ costCents: 130000, saleCents: 0, marginPct: null });
  expect(cost.unpriced).toEqual(['work:hole']);
  expect(cost.unsold).toEqual(['cable:x', 'device:s', 'work:hole']);
  const priced = projectCost(project({ costSettings: { materialMarkupPct: 0 } }), lines);
  expect(priced.material).toMatchObject({ marginPct: 0, vatCents: null, grossCents: null });
  expect(priced.total.grossCents).toBeNull();
});

it('prořez, celé kusy a balení zvětší nákup', () => {
  const buy = (costItems: Project['costItems'], row = cable) =>
    lineCost(project({ costItems: costItems!, costSettings: { wastePct: { cable: 5 } } }), row)
      .buyQty;
  expect(buy({})).toBe(94.5);
  expect(buy({ 'cable:x': { wastePct: 0 } })).toBe(90);
  expect(buy({ 'cable:x': { packQty: 50 } })).toBe(100);
  // přesný násobek nepřidá další balení ani kvůli plovoucí čárce
  expect(buy({ 'cable:x': { packQty: 0.1, wastePct: 0 } })).toBe(90);
  expect(buy({ 'cable:x': { packQty: 30, wastePct: 0 } })).toBe(90);
  expect(buy({ 'device:s': { wastePct: 10 } }, socket)).toBe(5);
  expect(buy({ 'device:s': { packQty: 10 } }, socket)).toBe(10);
});

it('přirážka, marže, rezerva a DPH na ručně spočteném příkladu', () => {
  const p = project({
    materialPricesCzk: { 'work:hole': 50 },
    costItems: { 'device:s': { salePriceCzk: 150 } },
    costSettings: {
      materialMarkupPct: 25,
      workMarkupPct: 100,
      reservePct: 10,
      materialVatPct: 21,
      workVatPct: 12,
    },
  });
  const cost = projectCost(p, lines);
  // kabel 90 × 12,50 = 1125, zásuvky 4 × 150 = 600, náklad 900 + 400
  expect(cost.material).toEqual({
    costCents: 130000,
    saleCents: 172500,
    marginCents: 42500,
    marginPct: (42500 / 172500) * 100,
    reserveCents: 17250,
    netCents: 189750,
    vatCents: 39848,
    grossCents: 229598,
  });
  // práce 4 × 50 nákup, 4 × 100 prodej
  expect(cost.work).toMatchObject({ costCents: 20000, saleCents: 40000, marginPct: 50 });
  expect(cost.work).toMatchObject({ netCents: 44000, vatCents: 5280 });
  expect(cost.total).toMatchObject({ netCents: 233750, vatCents: 45128, grossCents: 278878 });
  expect(cost.unsold).toEqual([]);
});

it('cena: ruční před nabídkou, nabídka před katalogem', () => {
  const p = project({
    offers: { [first]: offer(first, 'A', 1, [{ key: 'cable:x', name: 'K', priceCzk: 8 }]) },
    costItems: { 'cable:x': { offerId: first } },
  });
  expect(lineCost(p, cable)).toMatchObject({ price: 8, source: 'offer', costCents: 72000 });
  expect(bomTotals(p, [cable]).totalCents).toBe(72000);
  expect(lineCost({ ...p, materialPricesCzk: { 'cable:x': 9 } }, cable)).toMatchObject({
    price: 9,
    source: 'own',
  });
  expect(lineCost(project(), cable)).toMatchObject({ price: 10, source: 'catalog' });
  expect(lineCost(project(), work)).toMatchObject({ price: null, source: null, costCents: null });
});

it('porovnání dodavatelů počítá balení, verze a přizná neoceněné položky', () => {
  const p = project({
    // ruční cena porovnání nabídek neovlivní
    materialPricesCzk: { 'cable:x': 1 },
    offers: {
      [first]: offer(first, 'A', 1, [
        { key: 'cable:x', name: 'K', priceCzk: 9 },
        { key: 'device:s', name: 'Z', priceCzk: 90 },
      ]),
      [second]: offer(second, 'A', 2, [
        { key: 'cable:x', name: 'K', priceCzk: 8.5 },
        { key: 'device:zrušeno', name: 'Z', priceCzk: 1 },
      ]),
      [other]: offer(other, 'B', 1, [{ key: 'cable:x', name: 'K', priceCzk: 8, packQty: 100 }]),
    },
  });
  const result = compareOffers(p, lines);
  expect(result.offers.map((o) => [o.offer.id, o.totalCents, o.commonCents])).toEqual([
    [first, 117000, 81000],
    [second, 76500, 76500],
    [other, 80000, 80000],
  ]);
  expect(result.common).toBe(1);
  expect(result.offers[1]).toMatchObject({ missing: ['device:s'], extra: ['device:zrušeno'] });
  // nižší cena za metr v balení 100 m vyjde dráž
  expect(result.rows[0]!.cells.map((c) => c!.best)).toEqual([false, true, false]);
  expect(result.rows[0]!.cells.map((c) => c!.changeCzk)).toEqual([null, -0.5, null]);
  expect(result.rows[1]!.cells.slice(1)).toEqual([null, null]);
  expect(compareOffers(p, lines, [other]).offers).toHaveLength(1);
  expect(() => compareOffers(p, lines, [roomA])).toThrow('Neznámá nabídka');
});

it('místnost porovná plán, plnění a faktury bez DPH', () => {
  const bill = { supplier: 'A', date: '2026-01-01', paid: 0 };
  const invoices = [
    {
      ...bill,
      id: first,
      number: '1',
      amount: 121000,
      net: 100000,
      allocations: [
        { key: 'cable:x', name: 'Kabel', cents: 36300, roomId: roomA },
        { key: 'cable:x', name: 'Kabel', cents: 36300 },
        { key: 'device:zrušeno', name: 'Starý', cents: 12100, roomId: roomA },
      ],
    },
    { ...bill, id: second, number: '2', amount: 5000 },
  ];
  expect(invoiceNet(project(), invoices[0]!)).toMatchObject({ net: 100000, rest: 30000 });
  const p = project({
    costItems: { 'cable:x': { packQty: 100 } },
    procurement: {
      'cable:x': {
        [roomA]: { ordered: 70, delivered: 50, installed: 20 },
        [roomB]: { ordered: 30, delivered: 0, installed: 0 },
      },
    },
  });
  const a = actualCosts(p, lines, roomA, invoices);
  // nákup 100 m za 1000 Kč, místnost A má 60 z 90 m; ze společných 300 Kč jí patří 200 Kč
  expect(a.rows[0]).toMatchObject({
    planQty: 66.667,
    planCents: 66667,
    ordered: 70,
    delivered: 50,
    installed: 20,
    billedCents: 30000,
    sharedCents: 20000,
    leftCents: 16667,
  });
  expect(a.rows.at(-1)).toMatchObject({ line: null, name: 'Starý', billedCents: 10000 });
  expect(a.unpriced).toBe(1);
  const all = actualCosts(p, lines, null, invoices);
  expect(all).toMatchObject({ planCents: 140000, billedCents: 70000, unassignedCents: 35000 });
  expect(all.rows[0]).toMatchObject({ ordered: 100, delivered: 50, sharedCents: 0 });
  const parts = [roomA, roomB, 'none'].map((r) => actualCosts(p, lines, r, invoices));
  expect(parts.reduce((n, v) => n + v.planCents, 0)).toBe(all.planCents);
  // bez souhlasu se z faktur nic neukáže, ani zrušená položka
  expect(actualCosts(p, lines, roomA).rows.some((r) => r.billedCents || !r.line)).toBe(false);
});

it('neznámé množství nedá falešný plán', () => {
  const partial = line('cable:x', 'm', 10, [[roomA, 5]], 1);
  expect(projectCost(project(), [partial]).incomplete).toEqual(['cable:x']);
  expect(actualCosts(project(), [partial], roomA).rows[0]!.planCents).toBeNull();
});

it('svépomoc počítá s DPH, bez přirážek a nabídek; přepnutí na firmu nic neztratí', () => {
  const company = project({
    materialPricesCzk: { 'device:s': 121 },
    costItems: { 'cable:x': { offerId: first, salePriceCzk: 99, packQty: 100 } },
    offers: { [first]: offer(first, 'A', 1, [{ key: 'cable:x', name: 'K', priceCzk: 8 }]) },
    costSettings: { materialMarkupPct: 50, materialVatPct: 21, reservePct: 10 },
  });
  const self: Project = {
    ...company,
    costSettings: { ...company.costSettings, mode: 'selfBuild' },
  };
  const cost = projectCost(self, lines);
  // kabel 100 m × 10 Kč z katalogu, zásuvky 4 × 121 Kč, rezerva 10 %
  expect(cost.material).toMatchObject({
    costCents: 148400,
    marginCents: 0,
    reserveCents: 14840,
    netCents: 163240,
    vatCents: 0,
    grossCents: 163240,
  });
  expect(cost.unsold).toEqual(cost.unpriced);
  expect(() => compareOffers(self, lines)).toThrow('režimu firmy');
  // výchozí režim je svépomoc
  const plain = createProject({ name: 'T' }, createSeededIdGenerator(1));
  expect(projectCost(plain, lines).total).toMatchObject({ costCents: 130000, grossCents: 130000 });
  const bill = { id: first, supplier: 'A', number: '1', date: '2026-01-01', paid: 0 };
  const invoice = { ...bill, amount: 12100, net: 10000 };
  expect(invoiceNet(self, invoice).net).toBe(12100);
  expect(invoiceNet(company, invoice).net).toBe(10000);
  expect(lineCost(company, cable)).toMatchObject({ source: 'offer', sale: 99 });
});

it('štítek doplní množství do plánu a částečnou dodávku nesmaže', () => {
  const p = project({
    costItems: { 'cable:x': { packQty: 100 } },
    procurement: { 'cable:x': { [roomA]: { ordered: 80, delivered: 5, installed: 0 } } },
  });
  const row = (q: Project, room: string | null) => actualCosts(q, lines, room).rows[0]!;
  const set = (q: Project, room: string | null, statusId: string | null): Project => ({
    ...q,
    procurement: {
      'cable:x': {
        ...q.procurement?.['cable:x'],
        ...(Object.fromEntries(
          statusChanges(q, row(q, room), statusId).map(({ key: _key, roomId, ...v }) => [
            roomId,
            {
              ordered: 0,
              delivered: 0,
              installed: 0,
              ...q.procurement?.['cable:x']?.[roomId],
              ...v,
            },
          ]),
        ) as Record<string, { ordered: number; delivered: number; installed: number }>),
      },
    },
  });
  const a = (q: Project) => q.procurement!['cable:x']![roomA];
  const ordered = set(p, roomA, 'ordered');
  // víc objednáno i částečně dodáno zůstává
  expect(a(ordered)).toEqual({ ordered: 80, delivered: 5, installed: 0, statusId: 'ordered' });
  expect(row(ordered, null)).toMatchObject({ statusId: null, mixedStatus: true });
  const installed = set(ordered, null, 'installed');
  // montuje se 60 m z výkresu, nakupuje 66,667 m
  expect(a(installed)).toMatchObject({ ordered: 80, delivered: 66.667, installed: 60 });
  expect(row(installed, null)).toMatchObject({ statusId: 'installed', mixedStatus: false });
  // omylem nastavený štítek jde vrátit o krok, celé kroky se vynulují
  expect(a(set(installed, roomA, 'ordered'))).toMatchObject({ delivered: 0, installed: 0 });
  expect(a(set(installed, roomA, 'approved'))).toMatchObject({ delivered: 66.667, installed: 60 });
  expect(() => statusChanges(p, row(p, roomA), 'neznámý')).toThrow('Neznámý štítek');
});

it('práce: pracnost krát sazba, ruční cena má přednost', () => {
  const p = project({
    costSettings: { workRateCzk: 500 },
    costItems: { 'work:hole': { minutes: 10 } },
  });
  // 10 min × 500 Kč/h = 83,33 Kč za kus
  expect(lineCost(p, work)).toMatchObject({ price: 83.33, source: 'rate', costCents: 33332 });
  expect(workHours(p, lines)).toEqual({ hours: 40 / 60, missing: 0 });
  expect(workHours(project(), lines)).toEqual({ hours: 0, missing: 1 });
  expect(lineCost(project({ costItems: p.costItems! }), work).price).toBeNull();
  expect(lineCost({ ...p, materialPricesCzk: { 'work:hole': 50 } }, work)).toMatchObject({
    price: 50,
    source: 'own',
  });
});

it('původ ceny a zastarání po půl roce', () => {
  const info = { date: '2026-01-01', source: 'A' };
  const p = project({ materialPricesCzk: { 'cable:x': 9 }, priceInfo: { 'cable:x': info } });
  expect(lineCost(p, cable).info).toEqual(info);
  expect(lineCost(project(), cable).info).toBeNull();
  expect(isPriceOld(info, '2026-06-30')).toBe(false);
  expect(isPriceOld(info, '2026-07-01')).toBe(true);
  expect(isPriceOld(null, '2030-01-01')).toBe(false);
});
