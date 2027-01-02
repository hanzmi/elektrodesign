import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import { type Id, type Project, emptySite, renameProject, emptyContact } from '@ed/core';
import { setDeviceFlags } from '@ed/geometry';
import { loadEdc } from '@ed/io';
import { loadBuiltinProfile } from '@ed/rules';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Proposal } from './mcpData';
import { type McpSession, createMcpSession } from './mcpSession';
import { toolsFor } from './mcpTools';
import { useProjectStore } from './store';

const reference = loadEdc(
  readFileSync(new URL('../../../fixtures/m4/reference.edc', import.meta.url)),
).project;
const routing = {
  profile: loadBuiltinProfile('CZ-2026-12'),
  itemOf: (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null,
};
const store = () => useProjectStore.getState();
const project = () => store().project;

let session: McpSession;
let pending: Proposal | null;
let messages: string[];
const clicked = vi.fn<() => void>();
const closed = vi.fn<() => void>();

function open(gui = false) {
  pending = null;
  messages = [];
  session = createMcpSession({
    routing: () => routing,
    catalog: () => DEFAULT_CATALOG_CZ,
    trades: null,
    gui: gui
      ? {
          state: () => ({ controls: [] }),
          preview: () => ({
            proposalId: crypto.randomUUID(),
            project: project(),
            commands: [],
            lines: ['Klik'],
            perform: clicked,
          }),
          screenshot: async () => ({ data: '' }),
        }
      : null,
    onPending: (next) => (pending = next),
    onMessage: (text) => messages.push(text),
    openDialog: () => {},
    closeDialog: () => {},
    onProjectClosed: closed,
  });
}
/** Požadavek tak, jak ho přepošle Worker. */
async function call(name: string, args: object = {}, guiScope = false) {
  const raw = await session.handle(JSON.stringify({ key: 'k', name, args, guiScope }));
  const { result } = JSON.parse(raw!) as {
    result: { isError?: boolean; content: { type: string; text: string }[] };
  };
  const text = result.content[0]!.text;
  if (result.isError) throw Error(text);
  return text === undefined ? result.content[0] : JSON.parse(text);
}
const edit = (operations: object[], guiScope = false) =>
  call('preview_edit', { operations }, guiScope) as Promise<{
    proposalId: string;
    status: string;
    impact: { ids: Record<string, Id> };
  }>;
const status = async (proposalId: string) =>
  ((await call('proposal_status', { proposalId })) as { status: string }).status;
const command = (type: string, payload: object) => ({
  action: 'update',
  entity: 'command',
  data: { type, payload },
});
const rename = (name: string) => command('project.rename', { name });
const diary = command('project.saveDiaryEntry', {
  date: '2026-04-04',
  work: 'Omítky',
  crew: '',
  weather: '',
  photos: [],
  invoiceIds: [],
});

beforeEach(() => {
  clicked.mockReset();
  closed.mockReset();
  store().replace(reference);
  open();
});
afterEach(() => session.dispose());

describe('obsluha nástrojů', () => {
  it('každý nabízený nástroj má obsluhu', async () => {
    session.dispose();
    open(true);
    const missing: string[] = [];
    for (const { name } of toolsFor('gui')) {
      const error = await call(name, {}, true).then(
        () => '',
        (e: Error) => e.message,
      );
      if (error.includes('Neznámý nástroj')) missing.push(name);
      if (pending) session.reject(pending);
    }
    expect(missing).toEqual([]);
  });
  it('neznámý nástroj skončí chybou, ne odpovědí jiného', async () => {
    for (const name of ['list_neco', 'approve_proposal', 'toString', 'constructor', '__proto__'])
      await expect(call(name)).rejects.toThrow('Neznámý nástroj');
  });
  it('list_history vrací názvy kroků od nejnovějšího bez hodnot', async () => {
    const { proposalId } = await edit([rename('Tajný název')]);
    session.approve(pending!);
    expect(await status(proposalId)).toBe('applied');
    const list = () =>
      call('list_history') as Promise<{ total: number; items: Record<string, unknown>[] }>;
    const first = await list();
    expect(first).toMatchObject({
      total: 1,
      items: [
        {
          name: 'Schválený návrh MCP',
          undone: false,
          commands: [{ type: 'project.rename', count: 1 }],
        },
      ],
    });
    expect(JSON.stringify(first)).not.toContain('Tajný');
    store().undo();
    expect((await list()).items[0]).toMatchObject({ undone: true });
    await expect(call('list_history', { limit: 1000 })).rejects.toThrow();
  });
  it('čtení nezaloží návrh a nezmění projekt', async () => {
    for (const { name } of toolsFor('read')) await call(name).catch(() => {});
    expect(pending).toBeNull();
    expect(project()).toBe(reference);
  });
  it('odkaz bez povoleného editoru jeho nástroje nepustí ani při chybném rozsahu', async () => {
    for (const name of ['gui_state', 'gui_screenshot', 'preview_gui', 'read_private_section'])
      await expect(call(name, {}, true)).rejects.toThrow('není pro tento odkaz povolené');
    session.dispose();
    open(true);
    await expect(call('gui_state', {}, false)).rejects.toThrow('není pro tento odkaz povolené');
    expect(await call('gui_state', {}, true)).toEqual({ controls: [] });
  });
});

describe('schvalování', () => {
  /** Podlaží → stěna → zásuvka → přístroj rozvaděče → připojení a obvod. */
  const chain = (): { action: string; entity: string; tempId: string; data: object }[] => [
    { action: 'create', entity: 'floor', tempId: '$f', data: { name: 'Garáž' } },
    {
      action: 'create',
      entity: 'wall',
      tempId: '$w',
      data: {
        floorId: '$f',
        points: [
          { x: 0, y: 0 },
          { x: 5000, y: 0 },
        ],
        thicknessMm: 300,
      },
    },
    {
      action: 'create',
      entity: 'device',
      tempId: '$s',
      data: {
        catalogCode: 'GEN-ZAS-1',
        floorId: '$f',
        placement: { kind: 'wall', wallId: '$w', side: 'right', offsetMm: 700 },
      },
    },
    {
      action: 'create',
      entity: 'panelDevice',
      tempId: '$fa',
      data: { panelId: Object.keys(reference.panels)[0], kind: 'breaker', label: 'FA90' },
    },
    {
      action: 'create',
      entity: 'connection',
      tempId: '$c',
      data: {
        deviceId: '$s',
        to: { kind: 'panelDevice', panelDeviceId: '$fa', channel: 1 },
      },
    },
    {
      action: 'create',
      entity: 'circuit',
      tempId: '$o',
      data: { panelDeviceId: '$fa', phase: 'L2' },
    },
  ];

  it('dávka se závislostmi se provede až po schválení a vrátí jedním krokem', async () => {
    const next = await edit(chain());
    expect(next.status).toBe('pending');
    expect(project()).toBe(reference);

    session.approve(pending!);
    const { ids } = next.impact;
    const after = project();
    expect(await status(next.proposalId)).toBe('applied');
    // náhled slíbil stejná ID, jaká v projektu opravdu vznikla
    expect(after.devices[ids['$s']!]).toMatchObject({
      floorId: ids['$f'],
      placement: { wallId: ids['$w'] },
    });
    expect(after.connections[ids['$c']!]).toMatchObject({
      deviceId: ids['$s'],
      to: { panelDeviceId: ids['$fa'] },
    });
    expect(after.circuits[ids['$o']!]!.phase).toBe('L2');

    const undo = await call('undo_proposal', { proposalId: next.proposalId });
    expect(project()).toBe(after);
    session.approve(pending!);
    expect(project()).toEqual(reference);
    expect(await status(undo.proposalId)).toBe('applied');
    expect(await status(next.proposalId)).toBe('undone');
    await expect(call('undo_proposal', { proposalId: next.proposalId })).rejects.toThrow(
      'Zastaralý',
    );
  });

  it('chyba uprostřed dávky nic nezaloží a uvede operaci', async () => {
    const ops = chain();
    ops[4]!.data = { deviceId: '$nic', to: {} };
    await expect(edit(ops)).rejects.toThrow('Operace 5');
    await expect(edit(chain().reverse())).rejects.toThrow('Neznámý dočasný odkaz');
    expect(pending).toBeNull();
    expect(project()).toBe(reference);
  });

  it('změna výkresu návrh zneplatní a staré okno ho už nepotvrdí', async () => {
    const { proposalId } = await edit([rename('Chata')]);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    expect(pending).toBeNull();
    expect(await status(proposalId)).toBe('stale');
    session.approve(old);
    expect(project().name).toBe('Ručně');
    expect(await status(proposalId)).toBe('stale');
  });

  it('po ruční úpravě nejde dávku vrátit, aby se úprava neztratila', async () => {
    const { proposalId } = await edit([rename('Chata')]);
    session.approve(pending!);
    const undo = await call('undo_proposal', { proposalId });
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    expect(await status(undo.proposalId)).toBe('stale');
    session.approve(old);
    expect(project().name).toBe('Ručně');
    await expect(call('undo_proposal', { proposalId })).rejects.toThrow('Zastaralý');
  });

  it('zámek odmítne přímou změnu, kaskádu, odemčení i vrácení', async () => {
    const id = Object.keys(reference.devices)[0] as Id;
    const { floorId } = reference.devices[id]!;
    store().dispatch(setDeviceFlags({ id, locked: true }));
    const locked = project();
    const refused = [
      [{ action: 'update', entity: 'device', id, data: { label: 'X' } }],
      [rename('Chata'), { action: 'delete', entity: 'floor', id: floorId }],
      [command('device.update', { id, label: 'X' })],
      [command('device.setFlags', { id, locked: false })],
    ];
    for (const ops of refused) await expect(edit(ops)).rejects.toThrow(/[Zz]amčen|odemykání/);
    await expect(call('preview_changes', { changes: [{ id, label: 'X' }] })).rejects.toThrow();
    expect(pending).toBeNull();
    expect(project()).toBe(locked);

    const other = Object.keys(reference.devices)[1] as Id;
    const { proposalId } = await edit([
      { action: 'update', entity: 'device', id: other, data: { label: 'Nový' } },
    ]);
    session.approve(pending!);
    store().dispatch(setDeviceFlags({ id: other, locked: true }));
    await expect(call('undo_proposal', { proposalId })).rejects.toThrow('Zastaralý');
  });

  it('klient svůj návrh neschválí žádným nástrojem, jen ho může stáhnout', async () => {
    session.dispose();
    open(true);
    session.allowRecords(true);
    const { proposalId } = await edit([rename('Chata')], true);
    const waiting = pending;
    for (const { name } of toolsFor('gui')) {
      if (name === 'withdraw_proposal') continue;
      for (const args of [{}, { proposalId }, { proposalId, status: 'applied', approve: true }])
        await call(name, args, true).catch(() => {});
    }
    expect(clicked).not.toHaveBeenCalled();
    expect(pending).toBe(waiting);
    expect(project()).toBe(reference);
    expect(await status(proposalId)).toBe('pending');
    // ovládání editoru nejde použít jako oklika k tlačítku Použít změny
    await expect(call('preview_gui', { ref: 'x', action: 'click' }, true)).rejects.toThrow(
      'Čeká návrh',
    );
    await expect(edit([rename('Jiný')])).rejects.toThrow('Čeká návrh');

    expect((await call('withdraw_proposal', { proposalId })).status).toBe('withdrawn');
    session.approve(waiting!);
    expect(project()).toBe(reference);
    await expect(call('withdraw_proposal', { proposalId })).rejects.toThrow('jen čekající');
  });

  it('odmítnutí nic neprovede a uvolní místo dalšímu návrhu', async () => {
    const { proposalId } = await edit([rename('Chata')]);
    session.reject(pending!);
    expect(await status(proposalId)).toBe('rejected');
    expect(project()).toBe(reference);
    expect((await edit([rename('Další')])).status).toBe('pending');
  });

  it('akce editoru se provede až po schválení a chyba se ohlásí', async () => {
    session.dispose();
    open(true);
    const first = await call('preview_gui', { ref: 'x', action: 'click' }, true);
    expect(clicked).not.toHaveBeenCalled();
    session.approve(pending!);
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(await status(first.proposalId)).toBe('dispatched');
    clicked.mockImplementation(() => {
      throw Error('Prvek se změnil.');
    });
    const second = await call('preview_gui', { ref: 'x', action: 'click' }, true);
    session.approve(pending!);
    expect(await status(second.proposalId)).toBe('failed');
    expect(messages.at(-1)).toBe('Prvek se změnil.');
  });
});

describe('soukromá data a konec relace', () => {
  it('poloha domu na mapě potřebuje souhlas', async () => {
    session.dispose();
    open(true);
    session.allowRecords(true);
    // poloha domu na mapě je soukromá stejně jako adresa stavby
    const points = [
      { y: 743120, x: 1043210 },
      { y: 743085, x: 1043210 },
      { y: 743085, x: 1043240 },
    ];
    await expect(edit([command('georef.setBoundary', { points })])).rejects.toThrow('souhlas');
    await expect(call('read_project_section', { section: 'georef' }, true)).rejects.toThrow(
      'Nedostupná',
    );
    await edit([command('georef.setBoundary', { points })], true);
    session.approve(pending!);
    const geo = await call('read_private_section', { section: 'georef' }, true);
    expect(JSON.stringify(geo)).toContain('topAzimuthDeg');
    expect(project().plot!.boundary).toHaveLength(3);
  });

  it('deník vyžaduje třetí odkaz i zaškrtnutý souhlas, také pro vrácení', async () => {
    session.dispose();
    open(true);
    const read = (scope: boolean) => call('read_private_section', { section: 'diary' }, scope);
    await expect(read(true)).rejects.toThrow('Povol přístup');
    await expect(edit([diary], true)).rejects.toThrow('souhlas');
    session.allowRecords(true);
    await expect(read(false)).rejects.toThrow('není pro tento odkaz povolené');
    await expect(edit([diary])).rejects.toThrow('souhlas');
    await expect(call('read_project_section', { section: 'diary' }, true)).rejects.toThrow(
      'Nedostupná',
    );

    const { proposalId } = await edit([diary], true);
    session.approve(pending!);
    expect((await read(true)).total).toBe(1);
    await expect(call('undo_proposal', { proposalId })).rejects.toThrow('souhlas pro deník');
    // karta stavby má stejnou ochranu jako deník
    const card = { ...emptySite(), name: 'Dům' };
    const site = command('site.save', { card, author: '', at: '2026-12-28T08:00:00.000Z' });
    await expect(edit([site])).rejects.toThrow('souhlas');
    await expect(call('read_private_section', { section: 'site' }, false)).rejects.toThrow();
    // nabídky obsahují ceny a kontakty dodavatelů
    const tender = { name: 'Okna', scope: '', stageId: null, due: '', note: '' };
    await expect(edit([command('tender.save', tender)])).rejects.toThrow('souhlas');
    await expect(call('read_project_section', { section: 'tenders' }, true)).rejects.toThrow(
      'Nedostupná',
    );
    const contract = {
      name: 'Okna',
      supplier: 'A',
      contact: '',
      number: '',
      signedOn: '',
      dueOn: '',
      doneOn: '',
      stageId: null,
      tenderId: null,
      cents: 100,
      vat: 'incl',
      vatPct: null,
      warranty: '',
      warrantyMonths: null,
      handover: '',
      note: '',
    };
    await expect(edit([command('contract.save', contract)])).rejects.toThrow('souhlas');
    const contact = { ...emptyContact(), name: 'Tesař Novák' };
    await expect(edit([command('contact.save', contact)])).rejects.toThrow('souhlas');
    await expect(call('read_project_section', { section: 'contracts' }, true)).rejects.toThrow(
      'Nedostupná',
    );
    session.allowRecords(false);
    await expect(read(true)).rejects.toThrow('Povol přístup');
    await expect(call('undo_proposal', { proposalId }, true)).rejects.toThrow('souhlas pro deník');
    session.allowRecords(true);
    await call('undo_proposal', { proposalId }, true);
    session.approve(pending!);
    expect(project()).toEqual(reference);
  });

  it('jiný otevřený projekt ani ukončený odkaz neodpovídají a návrh neprovedou', async () => {
    const raw = JSON.stringify({ key: 'k', name: 'project_summary', args: {} });
    await edit([rename('Chata')]);
    const old = pending!;
    const other = { ...reference, id: Object.keys(reference.devices)[0] } as Project;
    store().replace(other);
    expect(closed).toHaveBeenCalled();
    expect(await session.handle(raw)).toBeNull();
    session.approve(old);
    expect(project()).toBe(other);

    store().replace(reference);
    session.dispose();
    open();
    await edit([rename('Chata')]);
    const last = pending!;
    session.dispose();
    expect(pending).toBeNull();
    session.approve(last);
    expect(await session.handle(raw)).toBeNull();
    expect(project()).toBe(reference);
  });
});
