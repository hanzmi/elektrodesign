import { expect, it } from 'vitest';
import { applyPatches, editorCommand, execute, type Command } from './command';
import {
  removeCostStatus,
  removeOffer,
  saveCostStatus,
  saveOffer,
  setGroupWaste,
  setOfferLocked,
  setPrices,
  setProcurement,
  updateCostItem,
  updateCostSettings,
  useOffer as chooseOffer,
} from './cost-commands';
import { isBomKey, saveInvoice, setMaterialPrice } from './commands';
import type { Id } from './ids';
import type { Project } from './model';
import { fixture } from './testing';

const offer = {
  supplier: 'Elektro A',
  number: 'N1',
  date: '2026-05-01',
  validUntil: '2026-06-01',
  items: [
    { key: 'device:a', name: 'Zásuvka', priceCzk: 80 },
    { key: 'cable:b', name: 'Kabel', priceCzk: 20, packQty: 100 },
  ],
};
function setup() {
  const { project, user, auto } = fixture();
  let p: Project = { ...project, costSettings: { mode: 'company' } };
  const run = (c: Command, ctx = user) => {
    const result = execute(p, c, ctx);
    expect(applyPatches(result.state, result.inversePatches)).toEqual(p);
    return (p = result.state);
  };
  const id = (version = 1) => Object.values(p.offers).find((o) => o.version === version)!.id;
  return { run, id, auto, get: (): Project => p };
}

it('koeficienty rozlišují nulu a nezadáno', () => {
  const { run } = setup();
  expect(run(updateCostSettings({ reservePct: 0, workVatPct: 12 })).costSettings).toEqual({
    mode: 'company',
    reservePct: 0,
    workVatPct: 12,
  });
  expect(run(updateCostSettings({ reservePct: null })).costSettings).toEqual({
    mode: 'company',
    workVatPct: 12,
  });
  expect(run(setGroupWaste({ group: 'cable', pct: 5 })).costSettings!.wastePct).toEqual({
    cable: 5,
  });
  expect(run(setGroupWaste({ group: 'cable', pct: null })).costSettings!.wastePct).toEqual({});
  expect(() => run(setGroupWaste({ group: 'work', pct: 5 }))).toThrow('skupina');
  for (const group of ['foundation', 'stairs', 'roof', 'pv', 'earthJoint'])
    expect(run(setGroupWaste({ group, pct: 5 })).costSettings!.wastePct).toMatchObject({
      [group]: 5,
    });
  expect(() => editorCommand('cost.updateSettings', { reservePct: -1 })).toThrow();
  expect(() => run(updateCostItem({ key: 'work:hole', wastePct: 5 }))).toThrow('Práce');
});

it('nová nabídka stejného čísla je další verze, zamčená se nemění', () => {
  const { run, id, get, auto } = setup();
  run(saveOffer(offer));
  run(saveOffer({ ...offer, supplier: 'ELEKTRO A' }));
  expect(Object.values(get().offers).map((o) => o.version)).toEqual([1, 2]);
  run(setOfferLocked({ id: id(), locked: true }));
  expect(() => run(saveOffer({ ...offer, id: id() }))).toThrow('zamčená');
  expect(() => run(removeOffer({ id: id() }))).toThrow('zamčená');
  // automatika ruční nabídku nepřepíše ani neodemkne
  expect(() => run(saveOffer({ ...offer, id: id(2), date: '2026-05-02' }), auto)).toThrow();
  expect(() => run(removeOffer({ id: id(2) }), auto)).toThrow();
  expect(() => run(setOfferLocked({ id: id(), locked: false }), auto)).toThrow();
  for (const bad of [
    { validUntil: '2026-04-01' },
    { items: [] },
    { items: [offer.items[0]!, offer.items[0]!] },
    { supplier: ' ' },
  ])
    expect(() => run(saveOffer({ ...offer, number: 'N2', ...bad }))).toThrow();
});

it('výběr nabídky nechá ruční cenu a zmizí s nabídkou nebo její položkou', () => {
  const { run, id, get } = setup();
  run(setMaterialPrice({ key: 'device:a', price: 99 }));
  run(updateCostItem({ key: 'device:a', salePriceCzk: 150 }));
  run(saveOffer(offer));
  run(chooseOffer({ offerId: id() }));
  expect(get().materialPricesCzk).toEqual({ 'device:a': 99 });
  expect(get().costItems).toEqual({
    'device:a': { salePriceCzk: 150, offerId: id() },
    'cable:b': { offerId: id() },
  });
  run(saveOffer({ ...offer, id: id(), items: [offer.items[0]!] }));
  expect(Object.keys(get().costItems!)).toEqual(['device:a']);
  expect(() => run(chooseOffer({ offerId: id(), keys: ['cable:b'] }))).toThrow('neobsahuje');
  expect(() => run(updateCostItem({ key: 'cable:b', offerId: id() }))).toThrow('neobsahuje');
  run(updateCostSettings({ mode: 'selfBuild' }));
  expect(() => run(saveOffer(offer))).toThrow('režimu firmy');
  expect(() => run(chooseOffer({ offerId: id() }))).toThrow('režimu firmy');
  run(removeOffer({ id: id() }));
  expect(get().costItems).toEqual({ 'device:a': { salePriceCzk: 150 } });
});

it('plnění mění jen zadaná množství a prázdné se smaže', () => {
  const { run, get } = setup();
  run(setProcurement({ key: 'device:a', roomId: 'none', ordered: 5 }));
  run(setProcurement({ key: 'device:a', roomId: 'none', delivered: 2 }));
  expect(get().procurement).toEqual({
    'device:a': { none: { ordered: 5, delivered: 2, installed: 0 } },
  });
  expect(() => run(setProcurement({ key: 'device:a', roomId: 'x', ordered: 1 }))).toThrow(
    'Neznámá místnost',
  );
  run(setProcurement({ key: 'device:a', roomId: 'none', ordered: 0, delivered: 0 }));
  expect(get().procurement).toEqual({});
});

it('faktura drží základ bez DPH a místnost, jednu položku jde rozdělit do více míst', () => {
  const { run } = setup();
  const bill = { supplier: 'A', number: '1', date: '2026-05-01', amount: 12100, paid: 0 };
  const a = { key: 'device:a', name: 'A', cents: 100 };
  const saved = run(
    saveInvoice({ ...bill, net: 10000, allocations: [a, { ...a, roomId: 'none' }] }),
  );
  expect(saved.invoices![0]).toMatchObject({ net: 10000 });
  for (const bad of [
    { net: 12101 },
    { net: 0 },
    { allocations: [{ ...a, roomId: 'neznámá' as Id }] },
    {
      allocations: [
        { ...a, roomId: 'none' as const },
        { ...a, roomId: 'none' as const },
      ],
    },
  ])
    expect(() => run(saveInvoice({ ...bill, number: '2', ...bad }))).toThrow('Neplatná');
});

it('štítky jde přejmenovat, přidat a smazat i s použitím, množství zůstane', () => {
  const { run, get } = setup();
  const at = { key: 'device:a', roomId: 'none' };
  run(setProcurement({ ...at, statusId: 'approved' }));
  run(setProcurement({ ...at, key: 'cable:b', ordered: 3, statusId: 'approved' }));
  run(saveCostStatus({ id: 'approved', name: 'Odsouhlaseno', color: '#112233' }));
  run(saveCostStatus({ id: 'x', name: 'Reklamace', color: '#ff0000', step: 'delivered' }));
  expect(get().costStatuses!.map((s) => s.name ?? s.id)).toEqual([
    'Odsouhlaseno',
    'ordered',
    'delivered',
    'installed',
    'Reklamace',
  ]);
  expect(() => run(setProcurement({ ...at, statusId: 'neznámý' }))).toThrow('Neznámý štítek');
  expect(() => run(saveCostStatus({ id: 'y', color: '#ff0000' }))).toThrow('název');
  expect(() => editorCommand('cost.saveStatus', { id: 'y', name: 'Y', color: 'red' })).toThrow();
  run(removeCostStatus({ id: 'approved' }));
  expect(get().procurement).toEqual({
    'cable:b': { none: { ordered: 3, delivered: 0, installed: 0 } },
  });
  expect(() => run(removeCostStatus({ id: 'approved' }))).toThrow('Neznámý štítek');
});

it('vlastní cenu přijme každá skupina celkového soupisu', () => {
  for (const key of ['accessory:LISTA', 'pipe:["cold"]', 'fitting:[]', 'unit:[]', 'device:X'])
    expect(isBomKey(key), key).toBe(true);
  expect(isBomKey('neznámé:1')).toBe(false);
});

it('ceník uloží ceny s datem a zdrojem jedním krokem', () => {
  const { run, get } = setup();
  const list = { date: '2026-12-01', source: ' Velkoobchod ' };
  run(
    setPrices({
      ...list,
      rows: [
        { key: 'device:a', price: 100 },
        { key: 'cable:b', price: 0 },
      ],
    }),
  );
  expect(get().materialPricesCzk).toEqual({ 'device:a': 100, 'cable:b': 0 });
  expect(get().priceInfo!['cable:b']).toEqual({ date: '2026-12-01', source: 'Velkoobchod' });
  // cena bez původu nesmí zdědit datum té předchozí
  run(setMaterialPrice({ key: 'device:a', price: 90 }));
  expect(get().priceInfo).not.toHaveProperty('device:a');
  run(setPrices({ ...list, rows: [{ key: 'cable:b', price: null }] }));
  expect(get().materialPricesCzk).toEqual({ 'device:a': 90 });
  expect(get().priceInfo).toEqual({});
  const row = { key: 'device:a', price: 1 };
  expect(() => run(setPrices({ ...list, rows: [row, row] }))).toThrow('dvakrát');
  expect(() => run(setPrices({ ...list, rows: [{ key: 'x', price: 1 }] }))).toThrow('ceník');
  expect(() => run(setPrices({ ...list, date: 'dnes', rows: [row] }))).toThrow('ceník');
});

it('pracnost patří jen k práci', () => {
  const { run } = setup();
  expect(run(updateCostSettings({ workRateCzk: 600 })).costSettings!.workRateCzk).toBe(600);
  expect(run(updateCostItem({ key: 'work:hole', minutes: 5 })).costItems).toEqual({
    'work:hole': { minutes: 5 },
  });
  expect(run(updateCostItem({ key: 'work:hole', minutes: null })).costItems).toEqual({});
  expect(() => run(updateCostItem({ key: 'device:a', minutes: 5 }))).toThrow('Pracnost');
});
