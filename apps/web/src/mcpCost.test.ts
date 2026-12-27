import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type Id,
  createSeededIdGenerator,
  execute,
  saveInvoice,
  setMaterialPrice,
  setOfferLocked,
  updateCostSettings,
} from '@ed/core';
import { loadEdc, migrateProject, parseProject, saveEdc } from '@ed/io';
import { loadBuiltinProfile } from '@ed/rules';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { costSheet } from './bomView';
import i18n from './i18n';
import type { Proposal } from './mcpData';
import { type McpSession, createMcpSession } from './mcpSession';
import { useProjectStore } from './store';
import { projectBom, cableTable } from '@ed/electrical';

const reference = loadEdc(
  readFileSync(new URL('../../../fixtures/m4/reference.edc', import.meta.url)),
).project;
const routing = {
  profile: loadBuiltinProfile('CZ-2026-12'),
  itemOf: (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null,
};
const project = () => useProjectStore.getState().project;
let session: McpSession;
let pending: Proposal | null;

beforeEach(() => {
  useProjectStore.getState().replace(reference);
  useProjectStore.getState().dispatch(updateCostSettings({ mode: 'company' }));
  pending = null;
  session = createMcpSession({
    routing: () => routing,
    catalog: () => DEFAULT_CATALOG_CZ,
    trades: null,
    gui: {
      state: () => ({}),
      preview: () => ({}) as Proposal,
      screenshot: async () => ({ data: '' }),
    },
    onPending: (next) => (pending = next),
    onMessage: () => {},
    openDialog: () => {},
    closeDialog: () => {},
    onProjectClosed: () => {},
  });
});
afterEach(() => session.dispose());

async function call<T>(name: string, args: object = {}): Promise<T> {
  const raw = await session.handle(JSON.stringify({ key: 'k', name, args, guiScope: true }));
  const { result } = JSON.parse(raw!) as {
    result: { isError?: boolean; content: { text: string }[] };
  };
  if (result.isError) throw Error(result.content[0]!.text);
  return JSON.parse(result.content[0]!.text) as T;
}
const preview = (...commands: [string, object][]) =>
  call<{ proposalId: string }>('preview_edit', {
    operations: commands.map(([type, payload]) => ({
      action: 'update',
      entity: 'command',
      data: { type, payload },
    })),
  });
async function apply(...commands: [string, object][]) {
  const { proposalId } = await preview(...commands);
  session.approve(pending!);
  expect(await call('proposal_status', { proposalId })).toMatchObject({ status: 'applied' });
  return proposalId;
}
const run = (command: Command) => useProjectStore.getState().dispatch(command);

interface Report {
  total: number;
  unpriced: number;
  summary: { total: { costCzk: number; netCzk: number; grossCzk: number | null } };
  items: { key: string; buyQty: number; priceCzk: number | null; priceSource: string | null }[];
}
const report = (args = {}) => call<Report>('cost_report', { limit: 500, ...args });
const offerOf = (key: string, priceCzk: number) => ({
  supplier: 'Dodavatel',
  number: 'N1',
  date: '2026-05-01',
  validUntil: null,
  items: [{ key, name: 'Položka', priceCzk }],
});

it('nabídka přes MCP: schválení, výběr, ruční cena, zámek, zastarání a vrácení', async () => {
  const { items, unpriced } = await report();
  expect(unpriced).toBe((await report({ only: 'unpriced' })).total);
  const key = items.find((i) => i.key.startsWith('device:'))!.key;
  const price = async () => (await report()).items.find((i) => i.key === key)!;
  await preview(['offer.save', offerOf(key, 80)]);
  // bez schválení se nic nezapíše
  expect(project().offers).toEqual({});
  session.approve(pending!);
  const offerId = Object.keys(project().offers)[0] as Id;
  const applied = await apply(['offer.use', { offerId }]);
  expect(await price()).toMatchObject({ priceCzk: 80, priceSource: 'offer' });

  await call('undo_proposal', { proposalId: applied });
  session.approve(pending!);
  expect(await price()).not.toMatchObject({ priceSource: 'offer' });

  await apply(['offer.use', { offerId }], ['offer.save', offerOf(key, 70)]);
  run(setMaterialPrice({ key, price: 99 }));
  expect(await price()).toMatchObject({ priceCzk: 99, priceSource: 'own' });
  const compared = await call<{ offers: { version: number }[]; items: { cells: object[] }[] }>(
    'compare_offers',
  );
  expect(compared.offers.map((o) => o.version)).toEqual([1, 2]);
  expect(compared.items[0]!.cells).toMatchObject([{ priceCzk: 80 }, { priceCzk: 70, best: true }]);

  // zamčenou nabídku klient nezmění, nesmaže ani neodemkne
  run(setOfferLocked({ id: offerId, locked: true }));
  await expect(preview(['offer.save', { ...offerOf(key, 1), id: offerId }])).rejects.toThrow(
    'zamčená',
  );
  await expect(preview(['offer.remove', { id: offerId }])).rejects.toThrow('zamčená');
  await expect(preview(['offer.setLocked', { id: offerId, locked: false }])).rejects.toThrow(
    'odemykání',
  );

  const stale = await preview(['cost.updateSettings', { reservePct: 5 }]);
  run(setMaterialPrice({ key, price: 98 }));
  expect(await call('proposal_status', { proposalId: stale.proposalId })).toMatchObject({
    status: 'stale',
  });
  expect(project().costSettings?.reservePct).toBeUndefined();
});

it('plnění místnosti je veřejné, faktury jen se souhlasem a vše projde přes .edc', async () => {
  type Rows = { items: { key: string; planQty: number }[] };
  const roomId = Object.keys(project().rooms)[0] as Id;
  const { items } = await call<Rows>('procurement_report', { roomId });
  const { key, planQty } = items.find((i) => i.key.startsWith('device:') && i.planQty > 0)!;
  await apply(
    ['project.materialPrice', { key, price: 100 }],
    [
      'cost.updateSettings',
      { materialMarkupPct: 20, workMarkupPct: 0, materialVatPct: 21, workVatPct: 12 },
    ],
    ['cost.updateItem', { key, packQty: 10 }],
    ['procurement.set', { key, roomId, ordered: planQty, delivered: 1 }],
  );
  run(
    saveInvoice({
      supplier: 'Tajný dodavatel',
      number: '1',
      date: '2026-05-01',
      amount: 12100,
      net: 10000,
      paid: 0,
      allocations: [{ key, name: 'Položka', cents: 12100, roomId }],
    }),
  );
  const open = await call<object>('procurement_report', { roomId });
  expect(open).toMatchObject({
    items: expect.arrayContaining([
      expect.objectContaining({ key, ordered: planQty, delivered: 1 }),
    ]),
  });
  expect(JSON.stringify(open)).not.toMatch(/billed|Tajný/);
  const actual = () =>
    call('read_private_section', { section: 'invoicePlan', id: roomId, limit: 100 });
  await expect(actual()).rejects.toThrow('Povol přístup');
  session.allowRecords(true);
  expect(await actual()).toMatchObject({
    billedCzk: 100,
    items: expect.arrayContaining([expect.objectContaining({ key, billedCzk: 100 })]),
  });
  await expect(call('procurement_report', { roomId: 'x' })).rejects.toThrow('Neznámá místnost');

  const before = await report();
  expect(before.summary.total.grossCzk).toBeGreaterThan(before.summary.total.netCzk);
  const { project: restored } = loadEdc(
    saveEdc(project(), { savedAt: '2026-01-01T00:00:00.000Z' }),
  );
  expect(restored).toEqual(project());
  // Excel nese stejné součty jako MCP
  const lines = projectBom(restored, DEFAULT_CATALOG_CZ, cableTable(restored, routing)).lines;
  const rows = costSheet(restored, lines, i18n.t).rows;
  expect(rows.find((r) => r[0] === i18n.t('cost.grossCents'))![3]).toBe(
    before.summary.total.grossCzk,
  );
});

it('projekt v26 bez nabídek se otevře beze změny výkazu', () => {
  const old: Record<string, unknown> = { ...reference, schemaVersion: 26 };
  delete old['offers'];
  const migrated = parseProject(migrateProject(old));
  expect(migrated).toEqual(reference);
  expect(
    execute(migrated, setMaterialPrice({ key: 'device:x', price: 1 }), {
      actor: 'user',
      ids: createSeededIdGenerator(1),
    }).state.offers,
  ).toEqual({});
});

it('svépomoc: ceny s DPH, bez prodeje a nabídek; režim jde změnit přes MCP po schválení', async () => {
  await apply(['cost.updateSettings', { mode: 'selfBuild' }]);
  const self = await report();
  expect(self).toMatchObject({ mode: 'selfBuild', vatIncluded: true });
  expect(Object.keys(self.summary.total)).toEqual(['costCzk', 'reserveCzk', 'totalCzk']);
  expect(self.items[0]).not.toHaveProperty('salePriceCzk');
  await expect(call('compare_offers')).rejects.toThrow('režimu firmy');
  await expect(preview(['offer.save', offerOf(self.items[0]!.key, 1)])).rejects.toThrow(
    'režimu firmy',
  );
});

it('štítky přes MCP: návrh doplní množství, vlastní název projde přes .edc', async () => {
  type Rows = {
    statuses: { id: string; name: string }[];
    items: { key: string; planQty: number; ordered: number; statusId: string | null }[];
  };
  const roomId = Object.keys(project().rooms)[0]!;
  const before = await call<Rows>('procurement_report', { roomId });
  expect(before.statuses.map((s) => s.name)).toEqual([
    'Schváleno',
    'Objednáno',
    'Dodáno',
    'Instalováno',
  ]);
  const { key, planQty } = before.items.find((i) => i.planQty > 0)!;
  await call('preview_item_status', { keys: [key], roomId, statusId: 'ordered' });
  expect(project().procurement).toBeUndefined();
  session.approve(pending!);
  await apply(['cost.saveStatus', { id: 'ordered', name: 'Na cestě', color: '#123456' }]);
  const { project: restored } = loadEdc(
    saveEdc(project(), { savedAt: '2026-01-01T00:00:00.000Z' }),
  );
  expect(restored).toEqual(project());
  const after = await call<Rows>('procurement_report', { roomId });
  expect(after.statuses[1]).toMatchObject({ name: 'Na cestě' });
  expect(after.items.find((i) => i.key === key)).toMatchObject({
    ordered: planQty,
    statusId: 'ordered',
  });
  await expect(
    call('preview_item_status', { keys: ['device:není'], statusId: null }),
  ).rejects.toThrow('ve výkazu není');
});
