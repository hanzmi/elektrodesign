import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { saveStages } from '@ed/core';
import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import { type Id, type Project, addFloor, createProject, isBomKey, renameProject } from '@ed/core';
import { type BomTrade, cableTable, projectBom, projectCatalogItems } from '@ed/electrical';
import {
  addOpening,
  addRoom,
  addRoutePath,
  addWalls,
  interiorPoint,
  placeDevice,
  resolveFloorRooms,
  setDeviceFlags,
} from '@ed/geometry';
import { idToGuid, loadEdc, projectSchema, saveEdc, writeIfc } from '@ed/io';
import {
  addRackDevice,
  alarmOpenings,
  createRack,
  linkPort,
  updateRackDevice,
} from '@ed/lowvoltage';
import { loadBuiltinProfile } from '@ed/rules';
import { saveUnit, setServiceSettings } from '@ed/services';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readXlsx, unpackEdc } from '@ed/io';
import { loadAutosave, saveDocument } from './autosave';
import {
  buildHouseA,
  houseA,
  houseAEarth,
  houseALeads,
} from '../../../fixtures/foundation/house-a';
import { buildHouseB, houseB } from '../../../fixtures/foundation/house-b';
import { foundationSheets } from './export/foundation-xlsx';
import i18n from './i18n';
import type { Proposal } from './mcpData';
import { openDb } from './db';
import { PART_BYTES, exportDocument } from './mcpDocuments';
import { COMPARABLE, features } from './mcpFeatures';
import { listProposals } from './mcpHistory';
import { type McpSession, createMcpSession } from './mcpSession';
import { ids, useProjectStore } from './store';

const reference = loadEdc(
  readFileSync(new URL('../../../fixtures/m4/reference.edc', import.meta.url)),
).project;
const store = () => useProjectStore.getState();
const project = () => store().project;
/** Jako v aplikaci: katalog otevřeného projektu, o rozpracované dávce nic neví. */
const routing = () => {
  const items = projectCatalogItems(project(), DEFAULT_CATALOG_CZ);
  return {
    profile: loadBuiltinProfile('CZ-2026-12'),
    itemOf: (code: string) => items.get(code) ?? null,
  };
};

let session: McpSession;
let pending: Proposal | null;
let messages: string[];
const clicked = vi.fn<() => void>();
function open(trades: BomTrade[] | null = null, gui = false) {
  pending = null;
  messages = [];
  session = createMcpSession({
    routing,
    catalog: () => DEFAULT_CATALOG_CZ,
    trades,
    gui: gui
      ? {
          state: () => ({}),
          preview: () => ({
            proposalId: crypto.randomUUID(),
            project: project(),
            commands: [],
            lines: ['Faktura 123'],
            perform: clicked,
          }),
          screenshot: async () => ({ data: '' }),
        }
      : null,
    onPending: (next) => (pending = next),
    onMessage: (text) => messages.push(text),
    openDialog: () => {},
    closeDialog: () => {},
    onProjectClosed: () => {},
  });
}
async function content(name: string, args: object = {}, guiScope = false) {
  const raw = await session.handle(JSON.stringify({ key: 'k', name, args, guiScope }));
  const { result } = JSON.parse(raw!) as {
    result: {
      isError?: boolean;
      content: {
        text: string;
        resource?: { uri: string; mimeType: string; text?: string; blob?: string };
      }[];
    };
  };
  const text = result.content[0]!.text;
  if (result.isError) throw Error(text);
  return { message: raw!, data: JSON.parse(text), resource: result.content[1]?.resource };
}
const call = async (name: string, args: object = {}, guiScope = false) =>
  (await content(name, args, guiScope)).data;
const edit = (operations: object[]) =>
  call('preview_edit', { operations }) as Promise<{
    proposalId: string;
    impact: { ids: Record<string, Id>; introduced: { code: string }[] };
  }>;
const create = (entity: string, tempId: string, data: object) => ({
  action: 'create',
  entity,
  tempId,
  data,
});
const command = (type: string, payload: object, tempId?: string) => ({
  action: 'update',
  entity: 'command',
  data: { type, payload },
  ...(tempId ? { tempId } : {}),
});

beforeEach(async () => {
  clicked.mockReset();
  await listProposals(''); // doběhnou zápisy předchozího testu
  await openDb().proposals.clear();
  store().replace(reference);
  open();
});
afterEach(() => session.dispose());

const wall = Object.values(reference.walls)[0]!;
const panelId = Object.keys(reference.panels)[0]!;
const breakerId = Object.values(reference.panelDevices).find((d) => d.kind === 'breaker')!.id;
const placed = (catalogCode: string, tempId: string, x: number) =>
  create('device', tempId, {
    catalogCode,
    floorId: wall.floorId,
    placement: { kind: 'free', x, y: 500, rotationDeg: 0 },
  });

describe('výrobek i jeho instance v jedné dávce', () => {
  const batch = () => [
    create('product', '$zasuvka', {
      code: 'TEST-ZAS',
      category: 'socket',
      name: 'Zásuvka Test',
      mounting: 'wall',
      defaultHeightMm: 450,
      priceCzk: 99,
      electrical: {
        powerW: 200,
        phases: 1,
        circuitKind: 'socket',
        ownCircuit: null,
        rcdRequired: null,
      },
      ports: [{ type: 'power', cores: 3, cableTypes: [] }],
    }),
    create('product', '$jistic', {
      catalog: 'din',
      code: 'TEST-B10',
      kind: 'breaker',
      name: 'Jistič Test',
      parameters: { ratedCurrentA: 10, characteristic: 'B', poles: 1, modules: 1 },
    }),
    placed('$zasuvka', '$z', 700),
    command(
      'panelDevice.add',
      { panelId, kind: 'breaker', modelCode: '$jistic', label: 'FA91' },
      '$fa',
    ),
    create('connection', '$c', {
      deviceId: '$z',
      to: { kind: 'panelDevice', panelDeviceId: '$fa', channel: 1 },
    }),
  ];

  it('provede se až po schválení, vrátí se jedním krokem a přežije .edc', async () => {
    const next = await edit(batch());
    const { ids } = next.impact;
    expect(ids['$zasuvka']).toBe('TEST-ZAS');
    expect(project()).toBe(reference);
    // kontroly znají i výrobek, který v otevřeném projektu ještě není
    expect(next.impact.introduced.map((f) => f.code)).not.toContain('missingHeight');

    session.approve(pending!);
    const after = project();
    expect(after.catalogItems.map((v) => v.code)).toEqual(
      expect.arrayContaining(['TEST-ZAS', 'TEST-B10']),
    );
    expect(after.devices[ids['$z']!]).toMatchObject({ catalogCode: 'TEST-ZAS', heightMm: 450 });
    expect(after.panelDevices[ids['$fa']!]).toMatchObject({
      modelCode: 'TEST-B10',
      ratedCurrentA: 10,
    });
    expect(after.connections[ids['$c']!]).toMatchObject({
      deviceId: ids['$z'],
      to: { panelDeviceId: ids['$fa'] },
    });
    expect(loadEdc(saveEdc(after)).project).toEqual(after);

    await call('undo_proposal', { proposalId: next.proposalId });
    session.approve(pending!);
    expect(project()).toEqual(reference);
  });

  it('odvodí výrobek od vzoru založeného ve stejné dávce', async () => {
    const [socket] = batch();
    await edit([
      socket!,
      create('product', '$b', { baseCode: '$zasuvka', code: 'TEST-ZAS-2', name: 'Černá' }),
      placed('$b', '$z', 900),
    ]);
    session.approve(pending!);
    expect(project().catalogItems.find((v) => v.code === 'TEST-ZAS-2')).toMatchObject({
      name: 'Černá',
      defaultHeightMm: 450,
      priceCzk: null,
    });
  });

  it('založí model switche, rack i přístroj a propojí je', async () => {
    const { impact } = await edit([
      create('product', '$model', {
        catalog: 'rack',
        code: 'TEST-SW',
        kind: 'switch',
        manufacturer: 'Test',
        heightU: 1,
        ports: 1,
        portSettings: [{ port: 1, poe: false, sfp: false, speedMbps: 1000 }],
      }),
      placed('GEN-DR', '$skrin', 1200),
      command('rack.create', { deviceId: '$skrin', label: 'DR9', heightU: 12 }, '$rack'),
      command('rackDevice.add', { rackId: '$rack', kind: 'switch', modelCode: '$model' }, '$sw'),
    ]);
    session.approve(pending!);
    expect(project().rackDevices[impact.ids['$sw']!]).toMatchObject({
      rackId: impact.ids['$rack'],
      modelCode: 'TEST-SW',
      ports: 1,
    });
  });

  it('chyba instance nezaloží ani výrobek', async () => {
    const ops = batch();
    await expect(edit([...ops, placed('$nic', '$x', 0)])).rejects.toThrow('Operace 6');
    await expect(edit([ops[0]!, ops[0]!])).rejects.toThrow('Obsazený');
    await expect(edit([ops[2]!, ops[0]!])).rejects.toThrow('Neznámý dočasný odkaz');
    await expect(
      edit([{ ...ops[0]!, action: 'update', id: 'TEST-ZAS', tempId: undefined }]),
    ).rejects.toThrow('jen založit');
    await expect(edit([command('project.rename', { name: 'A' }, '$p')])).rejects.toThrow(
      'právě jednu',
    );
    expect(pending).toBeNull();
    expect(project()).toBe(reference);
  });

  it('zámek a změna výkresu platí i pro složenou dávku', async () => {
    const id = Object.keys(reference.devices)[0] as Id;
    store().dispatch(setDeviceFlags({ id, locked: true }));
    await expect(
      edit([
        ...batch(),
        { action: 'update', entity: 'device', id, data: { catalogCode: '$zasuvka' } },
      ]),
    ).rejects.toThrow(/[Zz]amčen/);
    await edit(batch());
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect(project().catalogItems).toEqual(reference.catalogItems);
  });
});

describe('dimenzování kabelů', () => {
  const sizing = (args: object = {}) =>
    call('cable_sizing', args) as Promise<{
      total: number;
      ampacitySource: string | null;
      settings: { ampacity?: unknown[]; ampacityRows?: number };
      items: {
        deviceId: string;
        circuit: string;
        drop: { status: string | null; missing: string[]; maxPct: number | null };
        load: { status: string; missing: string[] };
      }[];
    }>;
  const setup = [
    command('project.setCableSizing', { powerFactor: 1, source: 'Test' }),
    command('project.setRuleOverride', {
      ruleId: 'CABLE.VOLTAGE_DROP',
      key: 'maxDropPct',
      value: 4,
    }),
  ];

  it('s výchozími tabulkami řekne, co chybí v projektu', async () => {
    const all = await sizing({ limit: 100 });
    expect(all.total).toBeGreaterThan(0);
    expect(all.ampacitySource).toContain('IEC 60364-5-52');
    expect(all.settings).toMatchObject({ ampacityRows: 508 });
    expect((await sizing({ tables: true })).settings.ampacity).toHaveLength(508);
    for (const r of all.items) {
      expect(r.load.status).not.toBe('ok');
      expect(r.drop.status).not.toBe('ok');
      expect(r.load.missing).not.toContain('temperature');
      expect(r.drop.missing).not.toContain('limit');
    }
    const one = all.items[0]!;
    expect((await sizing({ deviceId: one.deviceId })).items).toEqual([one]);
    await expect(sizing({ deviceId: 'x' })).rejects.toThrow(/Neznámý prvek/);
    expect(project()).toBe(reference);
  });

  it('podklady platí až po schválení, přežijí .edc a jdou vrátit', async () => {
    const next = await edit(setup);
    expect(project()).toBe(reference);
    session.approve(pending!);
    expect(project().cableSizing).toMatchObject({ powerFactor: 1, source: 'Test' });
    const after = await sizing();
    expect(after.ampacitySource).toBe('Test');
    expect(after.items.find((r) => r.drop.maxPct === 4)).toBeDefined();
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
    await call('undo_proposal', { proposalId: next.proposalId });
    session.approve(pending!);
    expect(project()).toEqual(reference);
  });

  it('zastaralý návrh ani neplatná hodnota neprojdou', async () => {
    await expect(edit([command('project.setCableSizing', { powerFactor: 3 })])).rejects.toThrow();
    await edit(setup);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect(project().cableSizing).toBeUndefined();
  });
});

describe('bilance příkonů a fází', () => {
  type Report = {
    total: number;
    items: { panelDeviceId: Id; fixed: string | null; installedW: number }[];
    building: { installedW: number; demandW: number; demand: Record<string, number> };
    main: { status: string; recommendedA: number | null; gaps: string[] };
  };
  const report = (args: object = {}) => call('load_balance', args) as Promise<Report>;
  const main = Object.values(reference.panels).find((x) => x.fedFrom === null)!;
  const din = (tempId: string, label: string) =>
    create('panelDevice', tempId, { panelId: main.id, kind: 'breaker', label, poles: 1 });
  /** Tři nové obvody bez fáze s příkonem od uživatele. */
  const setup = [
    command('project.setCableSizing', { powerFactor: 1 }),
    command('project.setLoads', { demand: { fixed: 0.5 }, reservePct: 10, source: 'Test' }),
    ...['$x', '$y', '$z'].flatMap((id, i) => [
      din(id, `FX${i + 1}`),
      command('circuit.setLoad', { panelDeviceId: id, installedW: 3000 }),
    ]),
  ];
  const approve = async () => {
    const next = await edit(setup);
    expect(project()).toBe(reference);
    session.approve(pending!);
    return next;
  };

  it('čtení nic nemění a přizná chybějící podklady', async () => {
    const r = await report({ limit: 100 });
    expect(r.main).toMatchObject({ status: 'unknown', recommendedA: null });
    expect(r.main.gaps).toContain('powerFactor');
    expect((await report({ panelId: main.id })).total).toBeLessThanOrEqual(r.total);
    await expect(report({ panelId: 'x' })).rejects.toThrow(/Neznámý rozvaděč/);
    expect(project()).toBe(reference);
  });

  it('podklady i vyvážení po schválení, přenos přes .edc a vrácení', async () => {
    const before = await report();
    await approve();
    const loaded = await report();
    expect(loaded.building.installedW - before.building.installedW).toBeCloseTo(9000, 6);
    expect(loadEdc(saveEdc(project())).project).toEqual(project());

    const state = project();
    const next = (await call('preview_phase_balance')) as { proposalId: string };
    expect(pending!.lines[0]).toMatch(/^Před: L1/);
    expect(pending!.lines[1]).toMatch(/^Po: L1/);
    expect(project()).toBe(state);
    session.approve(pending!);
    for (const c of Object.values(state.circuits))
      if (c.origin === 'manual' || c.locked) expect(project().circuits[c.id]).toBe(c);
    expect((await report()).main.gaps).not.toContain('phase');
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
    await call('undo_proposal', { proposalId: next.proposalId });
    session.approve(pending!);
    expect(project()).toEqual(state);
  });

  it('zastaralý návrh, zámek a neplatná soudobost neprojdou', async () => {
    await expect(edit([command('project.setLoads', { demand: { socket: 2 } })])).rejects.toThrow();
    const { impact } = await approve();
    await call('preview_phase_balance');
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    const state = project();
    session.approve(old);
    expect(project()).toBe(state);

    const breaker = state.panelDevices[impact.ids['$x']!]!;
    store().replace({
      ...state,
      panelDevices: { ...state.panelDevices, [breaker.id]: { ...breaker, locked: true } },
    });
    await expect(
      edit([command('circuit.setLoad', { panelDeviceId: breaker.id, installedW: 1 })]),
    ).rejects.toThrow(/zamčený/);
    await call('preview_phase_balance');
    session.approve(pending!);
    const phase = Object.values(project().circuits).find((c) => c.panelDeviceId === breaker.id);
    expect(phase!.phase).toBeNull();
  });
});

describe('náprava přetížených kabelů', () => {
  const tight = command('project.setCableSizing', {
    offRouteCircuits: 1,
    powerFactor: 1,
    unknownLoad: 'breaker',
    temperature: { ambientC: 30, PVC: 0.5, XLPE: 0.5 },
  });
  type Rows = { total: number; items: { circuit: string; deviceId: Id; kind: string }[] };
  const over = () => call('cable_sizing', { status: 'over', limit: 100 }) as Promise<Rows>;

  it('bez přetížení nic nenavrhne, jinak zvětší průřez, jde vrátit a ruční kabel nechá', async () => {
    await expect(call('preview_cable_remedy', { kind: 'section' })).rejects.toThrow(
      'nepřekračuje meze',
    );
    await edit([
      tight,
      ...Object.values(reference.panelDevices)
        .filter((d) => d.kind === 'breaker')
        .map((d) => command('panelDevice.update', { id: d.id, ratedCurrentA: 16, poles: 1 })),
    ]);
    session.approve(pending!);
    const rows = (await over()).items.filter((r) => r.kind === 'mains');
    expect(rows.length).toBeGreaterThan(1);
    await edit([
      command('cable.setType', {
        deviceId: rows[0]!.deviceId,
        kind: 'power',
        cableType: 'CYKY-J 3×1,5',
      }),
    ]);
    session.approve(pending!);
    const state = project();
    const mine = Object.values(state.cables).find((c) => c.deviceId === rows[0]!.deviceId)!;
    const { proposalId } = (await call('preview_cable_remedy', { kind: 'section' })) as {
      proposalId: string;
    };
    expect(pending!.lines[0]).toMatch(/^Kabelů mimo meze: dnes \d+, po použití \d+\.$/);
    expect(project()).toBe(state);
    session.approve(pending!);
    expect(project().cables[mine.id]).toBe(mine);
    expect((await over()).total).toBeLessThan(rows.length);
    await call('undo_proposal', { proposalId });
    session.approve(pending!);
    expect(project()).toEqual(state);
    // jističe upravil uživatel
    await expect(call('preview_cable_remedy', { kind: 'breaker' })).rejects.toThrow(
      'Jistič je ruční',
    );
    await expect(
      call('preview_cable_remedy', { kind: 'section', circuits: ['X'] }),
    ).rejects.toThrow('Obvod X');
  });
});

describe('konkrétní výrobek v rozvaděči', () => {
  const breaker = () => Object.values(project().panelDevices).find((d) => d.kind === 'breaker')!;
  const assign = (id: Id) => command('panelDevice.setModel', { id, modelCode: 'OEZ-41640' });

  it('najde se v katalogu, přiřadí po schválení, je ve výkazu, přežije .edc a jde vrátit', async () => {
    const found = await call('list_products', { search: 'OEZ:41640' });
    expect(found).toMatchObject({
      total: 1,
      items: [{ code: 'OEZ-41640', manufacturer: 'OEZ', catalog: 'din', priceCzk: null }],
    });
    const { id } = breaker();
    const { proposalId } = await edit([assign(id)]);
    expect(project()).toBe(reference);
    session.approve(pending!);
    expect(project().panelDevices[id]).toMatchObject({
      modelCode: 'OEZ-41640',
      ratedCurrentA: 16,
      breakingKa: 10,
    });
    const bom = await call('bill_of_materials', { group: 'panel', limit: 100 });
    expect(JSON.stringify(bom)).toContain('LTN-16B-1');
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
    await call('undo_proposal', { proposalId });
    session.approve(pending!);
    expect(project()).toEqual(reference);
  });

  it('zámek a zastaralý návrh neprojdou', async () => {
    const { id } = breaker();
    await edit([assign(id)]);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    const state = project();
    session.approve(old);
    expect(project()).toBe(state);
    store().replace({
      ...state,
      panelDevices: { ...state.panelDevices, [id]: { ...state.panelDevices[id]!, locked: true } },
    });
    await expect(edit([assign(id)])).rejects.toThrow(/zamčený/);
  });
});

describe('ochrany a podmínky odpojení', () => {
  type Row = {
    panelDeviceId: Id;
    loop: { status: string; missing: string[] } | null;
    breaking: { status: string; missing: string[] };
    selectivity: { status: string };
  };
  const report = (args: object = {}) =>
    call('protection_report', { limit: 100, ...args }) as Promise<{
      total: number;
      items: Row[];
      settings: { loopOhm: unknown };
      spds: { panelDeviceId: Id; status: string }[];
    }>;
  const main = Object.values(reference.panels).find((x) => x.fedFrom === null)!;
  const din = (tempId: string, label: string, data: object) =>
    create('panelDevice', tempId, { panelId: main.id, label, ...data });
  const setup = [
    command('project.setProtection', {
      loopOhm: { value: 0.4, basis: 'measured', source: 'Test' },
      shortCircuitKa: { value: 6, basis: 'documented', source: 'Test' },
    }),
    command('project.updateSettings', { mainBreakerA: 25 }),
    din('$x', 'FX1', { kind: 'breaker', ratedCurrentA: 16, characteristic: 'B', breakingKa: 6 }),
    din('$v', 'FVX', { kind: 'spd' }),
    command('panelDevice.setProtection', {
      panelDeviceId: '$x',
      changes: {
        breaking: { ka: 6, source: 'Test' },
        upstream: { id: 'main', selectiveToKa: 1, backupKa: null, source: 'Test' },
      },
    }),
    command('panelDevice.setProtection', {
      panelDeviceId: '$v',
      changes: {
        spd: { type: 'T1+T2', maxFuseA: 125, isccrKa: 25, fuseA: null, source: 'Test' },
      },
    }),
  ];

  it('čtení nic nemění a bez podkladů nic nepotvrdí', async () => {
    const r = await report();
    expect(r.items.length).toBeGreaterThan(0);
    for (const b of r.items)
      for (const c of [b.loop, b.breaking, b.selectivity])
        if (c) expect(['unknown', 'over']).toContain(c.status);
    expect((await report({ status: 'ok' })).total).toBe(0);
    await expect(report({ panelId: 'x' })).rejects.toThrow(/Neznámý rozvaděč/);
    expect(project()).toBe(reference);
  });

  it('podklady platí až po schválení, přežijí .edc a jdou vrátit', async () => {
    const { proposalId, impact } = await edit(setup);
    expect(project()).toBe(reference);
    session.approve(pending!);
    const r = await report();
    const row = r.items.find((b) => b.panelDeviceId === impact.ids['$x'])!;
    expect(row).toMatchObject({
      loop: null,
      breaking: { status: 'ok' },
      selectivity: { status: 'over' },
    });
    expect(r.spds.find((s) => s.panelDeviceId === impact.ids['$v'])!.status).toBe('ok');
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
    await call('undo_proposal', { proposalId });
    session.approve(pending!);
    expect(project()).toEqual(reference);
  });

  it('zámek, zastaralý návrh a doklad bez zdroje neprojdou', async () => {
    const { impact } = await edit(setup);
    session.approve(pending!);
    const panelDeviceId = impact.ids['$x']!;
    const measure = (source: string) =>
      command('panelDevice.setProtection', {
        panelDeviceId,
        changes: { measuredLoop: { ohm: 1, source } },
      });
    await expect(edit([measure('')])).rejects.toThrow();
    await edit([measure('Revize')]);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    const state = project();
    session.approve(old);
    expect(project()).toBe(state);
    const pd = state.panelDevices[panelDeviceId]!;
    store().replace({
      ...state,
      panelDevices: { ...state.panelDevices, [pd.id]: { ...pd, locked: true } },
    });
    await expect(edit([measure('Revize')])).rejects.toThrow(/zamčený/);
  });
});

/** Další relace v témže projektu, např. po obnovení stránky nebo s jiným oprávněním. */
function reopen(trades: BomTrade[] | null = null, gui = false) {
  session.dispose();
  open(trades, gui);
}
const switchDevice = 'GEN-SP-1';

describe('porovnání alternativ', () => {
  const socket = (price: number, code: string) => [
    create('product', '$p', {
      code,
      category: 'socket',
      name: code,
      mounting: 'wall',
      priceCzk: price,
      ports: [{ type: 'power', cores: 3, cableTypes: [] }],
    }),
    placed('$p', '$z', 700),
  ];

  it('vrátí nálezy s příčinou a opravou, délky a náklady a nic nezmění', async () => {
    const connected = [
      ...socket(300, 'DRAHA'),
      create('panelDevice', '$fa', { panelId, kind: 'breaker', label: 'FA91' }),
      create('connection', '$c', {
        deviceId: '$z',
        to: { kind: 'panelDevice', panelDeviceId: '$fa', channel: 1 },
      }),
      command('cable.setFree', { deviceId: '$z', kind: 'power', port: 0, free: true }),
    ];
    const result = await call('compare_alternatives', {
      alternatives: [
        { name: 'Levná bez obvodu', args: { operations: socket(100, 'LEVNA') } },
        { name: 'Drahá s obvodem', args: { operations: connected } },
        { name: 'Nemožná', args: { operations: [placed('NENI', '$x', 0)] } },
        { name: 'Automatika', tool: 'preview_circuits' },
      ],
    });
    const [cheap, full, broken, auto] = result.alternatives;
    expect(cheap).toMatchObject({ ok: true, change: { materialCzk: 100, cablesMm: 0 } });
    const cause = cheap.introduced.items.find((f: { code: string }) => f.code === 'missingCircuit');
    expect(cause.cause).toContain('Chybí obvod');
    expect(cause).toHaveProperty('fix');
    expect(cause.deviceId).toBeTruthy();

    expect(full.change.materialCzk).toBeGreaterThanOrEqual(300);
    expect(full.change.cablesMm).toBeGreaterThan(0);
    expect(full.introduced.items.map((f: { code: string }) => f.code)).not.toContain(
      'missingCircuit',
    );
    const breaker = full.introduced.items.find((f: { code: string }) => f.code === 'noRating');
    expect(breaker.fix).toContain('Doplňte jmenovitý proud');
    expect(broken).toMatchObject({ ok: false, error: expect.stringContaining('NENI') });
    expect(auto).toHaveProperty('ok');
    expect(full.cables.totalMm - result.base.cables.totalMm).toBe(full.change.cablesMm);

    expect(pending).toBeNull();
    expect(project()).toBe(reference);
    expect((await call('list_proposals')).total).toBe(0);

    // schvalovaný návrh ukáže stejná čísla jako porovnání
    const next = await call('preview_edit', { operations: connected });
    expect(next.comparison).toEqual({
      before: result.base,
      after: { findings: full.findings, cables: full.cables, cost: full.cost },
    });
    expect(pending!.comparison).toEqual(next.comparison);
  });

  it('zná každý návrh kromě záloh, soukromé změny a duplicitní názvy odmítne', async () => {
    const offered = Object.entries(features).flatMap(([name, f]) =>
      f.mode === 'proposal' && !name.endsWith('_backup') ? [name] : [],
    );
    expect(COMPARABLE).toEqual(expect.arrayContaining(offered));
    const operations = [command('project.deleteInvoice', { id: panelId })];
    const { alternatives } = await call('compare_alternatives', {
      alternatives: [{ name: 'A', args: { operations } }],
    });
    expect(alternatives[0]).toMatchObject({ ok: false, error: expect.stringContaining('souhlas') });
    await expect(
      call('compare_alternatives', { alternatives: [{ name: 'A' }, { name: 'A' }] }),
    ).rejects.toThrow('různé názvy');
  });
});

describe('oprávnění podle profesí', () => {
  it('povolenou profesi pustí, cizí i společné nastavení odmítne bez návrhu', async () => {
    reopen(['lighting']);
    expect((await call('project_summary')).allowedTrades).toEqual(['lighting']);
    for (const ops of [
      [placed(switchDevice, '$a', 700)],
      [placed('GEN-SV-STROP', '$l', 700), placed('GEN-DZ-2', '$d', 900)],
      [create('floor', '$f', { name: 'Patro' })],
      [command('project.rename', { name: 'X' })],
      [
        placed('GEN-SV-STROP', '$l', 700),
        create('connection', '$c', {
          deviceId: '$l',
          to: { kind: 'panelDevice', panelDeviceId: breakerId, channel: 1 },
        }),
      ],
    ])
      await expect(edit(ops)).rejects.toThrow('smí měnit jen profese Osvětlení');
    expect(pending).toBeNull();
    expect((await call('list_proposals')).total).toBe(0);

    const next = await call('preview_edit', { operations: [placed('GEN-SV-STROP', '$l', 700)] });
    expect(next.trades).toEqual(['lighting']);
    session.approve(pending!);
    expect(Object.keys(project().devices)).toHaveLength(Object.keys(reference.devices).length + 1);
    await call('undo_proposal', { proposalId: next.proposalId });
    session.approve(pending!);
    expect(project()).toEqual(reference);
  });

  it('platí i pro automatické návrhy, šablony, ovládání obrazovky a obnovu záloh', async () => {
    reopen(['construction'], true);
    await expect(call('preview_circuits')).rejects.toThrow(/jen profese Stavba|Není co|Žádn/);
    await expect(call('preview_gui', { ref: 'x', action: 'click' }, true)).rejects.toThrow(
      'nejde ověřit',
    );
    expect(pending).toBeNull();
    expect(clicked).not.toHaveBeenCalled();
    // záloha výkres nemění
    expect((await call('preview_create_backup')).status).toBe('pending');
  });
});

describe('historie návrhů', () => {
  const light = (x: number) => [placed('GEN-SV-STROP', '$l', x)];
  const history = async () => (await call('list_proposals')).items as Record<string, unknown>[];

  it('drží nástroj, profese, dopad i výsledek a přežije novou relaci', async () => {
    const first = await edit(light(1));
    session.approve(pending!);
    const undo = await call('undo_proposal', { proposalId: first.proposalId });
    session.approve(pending!);
    const second = await edit(light(2));
    session.reject(pending!);
    const third = await edit(light(3));
    store().dispatch(renameProject({ name: 'Ručně' }));
    const fourth = await edit(light(4));
    reopen();

    const rows = await history();
    expect(rows.map((r) => [r['proposalId'], r['status']]).reverse()).toEqual([
      [first.proposalId, 'undone'],
      [undo.proposalId, 'applied'],
      [second.proposalId, 'rejected'],
      [third.proposalId, 'stale'],
      [fourth.proposalId, 'stale'],
    ]);
    expect(rows.at(-1)).toMatchObject({
      tool: 'preview_edit',
      trades: ['lighting'],
      private: false,
      comparison: { before: expect.anything(), after: expect.anything() },
    });
    expect(JSON.stringify(rows.at(-1)!['lines'])).toContain('GEN-SV-STROP');
    expect(rows.find((r) => r['proposalId'] === undo.proposalId)).toMatchObject({
      undoOf: first.proposalId,
    });
    expect((await call('list_proposals', { offset: 1, limit: 2 })).items).toHaveLength(2);
    expect(messages).toEqual([]);
  });

  it('nezveřejní deník ani akce editoru a jiný projekt nevidí nic', async () => {
    reopen(null, true);
    session.allowRecords(true);
    const operations = [
      command('project.saveDiaryEntry', {
        date: '2026-04-04',
        work: 'Tajná práce',
        crew: '',
        weather: '',
        photos: [],
        invoiceIds: [],
      }),
    ];
    await call('preview_edit', { operations }, true);
    session.approve(pending!);
    await call('preview_gui', { ref: 'x', action: 'click' }, true);
    session.reject(pending!);
    const rows = await history();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r['private'] === true)).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/Tajná|Faktura/);

    store().replace({ ...reference, id: Object.keys(reference.devices)[0] as Id });
    reopen();
    expect(await history()).toEqual([]);
  });

  it('nedostupné úložiště návrh nezastaví, jen to oznámí', async () => {
    const put = vi.spyOn(openDb().proposals, 'put').mockRejectedValue(new Error('plno'));
    await edit(light(1));
    await vi.waitFor(() => expect(messages).toContain('Historii návrhů se nepodařilo uložit.'));
    session.approve(pending!);
    expect(project()).not.toBe(reference);
    put.mockRestore();
  });
});

describe('export dokumentace', () => {
  beforeEach(() => {
    // písmo si aplikace stahuje ze svého webu, v testu ho čteme z balíčku
    vi.stubGlobal('fetch', async (url: string) => {
      const file = /NotoSans_\w+\.ttf/.exec(url)![0];
      const dir = file.includes('Bold') ? '700Bold' : '400Regular';
      return new Response(
        readFileSync(
          new URL(
            '../node_modules/@expo-google-fonts/noto-sans/' + dir + '/' + file,
            import.meta.url,
          ),
        ),
      );
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  const floorId = reference.floorOrder[0]!;

  it('SVG a DXF vrátí jako text se stejnými listy jako aplikace', async () => {
    const { data, resource } = await content('export_document', {
      document: 'floor',
      format: 'svg',
      floorId,
    });
    expect(data).toMatchObject({ mimeType: 'image/svg+xml', parts: 1 });
    expect(resource!.mimeType).toBe('image/svg+xml');
    expect(resource!.text).toContain('<svg');
    expect(resource!.text).toContain(reference.floors[floorId]!.name);
    const dxf = await content('export_document', { document: 'floor', format: 'dxf', floorId });
    expect(dxf.resource!.text).toMatch(/SECTION[^]*EOF/);
    const set = await content('export_document', {
      ...{ document: 'drawings', format: 'svg', mono: true, anonymous: true },
      ...{ sheets: ['A101'], trades: ['electrical', 'gas' as never].slice(0, 1) },
    });
    expect(set.data.sheets).toEqual(expect.arrayContaining(['A101', 'E101']));
    expect(set.data.omitted.join()).toContain('Nevybraný list A401');
    expect(set.resource!.text).not.toContain(reference.name);
    const house = { document: 'building', layers: ['conduit'], lights: true };
    const ifc = await content('export_document', { ...house, format: 'ifc', lights: undefined });
    expect(ifc.resource!.text).toContain('IFCCABLECARRIERSEGMENT');
    const glb = await content('export_document', { ...house, format: 'glb' });
    expect(glb.data).toMatchObject({ mimeType: 'model/gltf-binary', parts: 1 });
    expect(glb.data.omitted.join()).toContain('Vybavení není vybrané');
    const utc = '2026-06-21T12:00:00Z';
    const pack = await content('export_document', { ...house, format: 'zip', utc });
    expect(pack.data.mimeType).toBe('application/zip');
    await expect(call('export_document', { document: 'image', format: 'png' })).rejects.toThrow(
      'viewId',
    );
    await expect(call('export_document', { document: 'drawings', sheets: ['Z9'] })).rejects.toThrow(
      'Z9',
    );
    const docs = await content('export_document', {
      document: 'panelDocs',
      format: 'svg',
      panelId,
    });
    expect(docs.resource!.text).toContain(reference.panels[panelId as Id]!.label);
    const walls = await content('export_document', {
      document: 'walls',
      format: 'svg',
      wallId: wall.id,
      side: 'left',
    });
    expect(walls.resource!.text).toContain('<svg');
    expect(project()).toBe(reference);
    expect(pending).toBeNull();
  });

  it('společné PDF má podlaží i rozvaděče a vejde se do odpovědi', async () => {
    const { data, message, resource } = await content('export_document', { document: 'complete' });
    expect(data.fileName).toMatch(/^Dokumentace .*\.pdf$/);
    expect(message.length).toBeLessThan(990_000);
    const file = Buffer.from(resource!.blob!, 'base64');
    expect(file).toHaveLength(data.bytes);
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const pdf = await getDocument({ data: new Uint8Array(file) }).promise;
    const panels = await content('export_document', { document: 'panelDocs', format: 'svg' });
    const sheets = panels.resource!.text!.split('<g transform="translate(').length - 1;
    // titulní strana, podlaží, rozvaděče, kabelová tabulka a soupis
    expect(pdf.numPages).toBeGreaterThanOrEqual(1 + reference.floorOrder.length + sheets + 2);
    const text = async (n: number) =>
      (await (await pdf.getPage(n)).getTextContent()).items
        .map((i) => ('str' in i ? i.str : ''))
        .join(' ');
    const cover = await text(1);
    expect(cover).toContain('Dokumentace elektroinstalace');
    expect(cover).toContain(reference.name);
    // stránka v obsahu sedí na začátek části
    const at = (title: string) => Number(cover.match(new RegExp(title + '\\s+(\\d+)'))![1]);
    expect(at('štítky')).toBe(2 + reference.floorOrder.length);
    expect(at('Kabelová tabulka')).toBe(2 + reference.floorOrder.length + sheets);
    const cables = await text(at('Kabelová tabulka'));
    expect(cables).toContain('ID kabelu');
    expect(cables).toMatch(/T\d – S\d/);
    const bom = await text(at('Soupis materiálu'));
    expect(bom).toContain('CYKY');
    expect(bom).not.toContain('Kč');
  });

  it('velký soubor rozdělí na části, které dají celek i po změně výkresu', async () => {
    // plná část v base64 se s popisem vejde pod limit zprávy
    expect(Math.ceil(PART_BYTES / 3) * 4).toBeLessThan(970_000);
    type Part = [{ text: string }, { resource: { blob: string; mimeType: string } }];
    const read = async (args: object, p = project()) =>
      (await exportDocument(p, args, routing(), 5_000)) as unknown as Part;
    const first = await read({ document: 'complete', format: 'svg' });
    const { documentId, parts, bytes } = JSON.parse(first[0].text);
    expect(parts).toBeGreaterThan(1);
    expect(first[1].resource.mimeType).toBe('application/octet-stream');
    store().dispatch(renameProject({ name: 'Ručně' }));
    const chunks = [first];
    for (let part = 2; part <= parts; part++) chunks.push(await read({ documentId, part }));
    const file = Buffer.concat(chunks.map((c) => Buffer.from(c[1].resource.blob, 'base64')));
    expect(file).toHaveLength(bytes);
    expect(file.toString('utf8')).toMatch(/<\/svg>\s*$/);
    await expect(read({ documentId, part: parts + 1 })).rejects.toThrow('části');
    const other = { ...project(), id: panelId as Id };
    await expect(read({ documentId, part: 1 }, other)).rejects.toThrow('není k dispozici');
  });

  it('výkres podlaží podle profese; prázdná profese je chyba', async () => {
    store().dispatch(
      saveUnit({ floorId, x: 1000, y: 1000, kind: 'washbasin', name: 'Umyvadlo host' }),
    );
    const water = await content('export_document', {
      document: 'floor',
      format: 'svg',
      trade: 'water',
    });
    expect(water.resource!.text).toContain('voda a kanalizace');
    expect(water.resource!.text).toContain('Umyvadlo host');
    await expect(
      call('export_document', { document: 'floor', format: 'svg', trade: 'ventilation' }),
    ).rejects.toThrow('nic nakresleného');
  });

  it('A1 – společné souřadnice scény a řezu bez GUI', async () => {
    const house = loadEdc(
      readFileSync(new URL('../../../fixtures/twin/house.edc', import.meta.url)),
    ).project;
    store().replace(house);
    reopen();
    const r = await call('space_check', {
      scene: true,
      section: { projectCoordinates: true, from: { x: 1000, y: 1500 }, to: { x: 3000, y: 1500 } },
    });
    expect(r.scene.items).toContainEqual(
      expect.objectContaining({
        role: 'window',
        opening: expect.objectContaining({
          center: { x: 2000, y: 1500 },
          schematic: true,
          parts: expect.arrayContaining([expect.objectContaining({ role: 'glass' })]),
          axis: { x: expect.closeTo(0, 5), y: 1 },
          normal: { x: expect.closeTo(1, 5), y: expect.closeTo(0, 5) },
          outsideInferred: true,
        }),
      }),
    );
    expect(r.section).toContainEqual(
      expect.objectContaining({ floorId: house.floorOrder[1], z1: 3900 }),
    );
  });
  it('A1 – orientace a vazba FV panelu z MCP přežijí EDC', async () => {
    const house = loadEdc(
      readFileSync(new URL('../../../fixtures/twin/house.edc', import.meta.url)),
    ).project;
    store().replace(house);
    reopen();
    expect((await call('space_check', { scene: true })).scene.orientation).toBeNull();
    const { roofId, side } = (await call('energy_check', {})).surfaces[0];
    const mount = { roofId, side, portrait: true, marginMm: 0, gapMm: 10, without: [] as string[] };
    const energy = {
      topAzimuthDeg: 0,
      panel: { name: 'Panel', wp: 400, widthMm: 1000, heightMm: 1700 },
      pv: [{ id: 'p', name: 'P', kwp: 1, tiltDeg: 0, azimuthDeg: 0, lossPct: 0, mount }],
    };
    store().replace({ ...house, energy });
    reopen();
    const scene = (await call('space_check', { scene: true })).scene;
    expect(scene.floors[1].orientation.topAzimuthDeg).toBe(90);
    const { anchor } = (await call('energy_check', { slots: true })).roof[0].slots[0];
    const edited = structuredClone(energy);
    edited.pv[0]!.mount.without = [anchor, '@0:0'];
    store().replace(loadEdc(saveEdc({ ...house, energy: edited })).project);
    reopen();
    const field = (await call('energy_check', { slots: true })).roof[0];
    expect(field.unmatched).toEqual(['@0:0']);
    expect(field.slots[0]).toMatchObject({ anchor, used: false });
  });
  it('svislý dosah prutu v MCP, uložení a vrácení', async () => {
    const house = buildHouseA();
    store().replace(house);
    reopen();
    const id = house.foundation!.bars[1]!.id;
    const read = async () => (await call('foundation_check', {})).rebar.items[1].vertical;
    expect(await read()).toBeNull();
    const { proposalId } = await edit([
      command('foundation.saveBars', { id, verticalStartMm: -750 }),
    ]);
    expect(await read()).toBeNull();
    session.approve(pending!);
    expect(await read()).toMatchObject({ startMm: -750, endMm: expect.any(Number) });
    const model = (await call('foundation_check', {})).rebar.verticalModel;
    expect(model.bars[0]).toMatchObject({ groupId: id, z0: -750, diameterMm: 12 });
    expect(model.omitted).toContain(house.foundation!.bars[0]!.id);
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
    await call('undo_proposal', { proposalId });
    session.approve(pending!);
    expect(await read()).toBeNull();
  });

  it('vývody v bednění přes MCP po schválení a vrácení výztuže', async () => {
    const house = buildHouseA();
    store().replace(house);
    reopen();
    const read = () => call('earthing_check', { view: 'leads' });
    const before = await read();
    const { proposalId } = await edit([
      command('foundation.saveBars', {
        mark: 'P3',
        typeId: house.foundation!.barTypes[0]!.id,
        targets: [{ kind: 'blocks', wallId: null }],
        placing: {
          kind: 'along',
          levels: [],
          rows: [{ row: 1, count: 2 }],
          startAddMm: 0,
          endAddMm: 0,
          lapZones: null,
          staggerMm: null,
        },
      }),
    ]);
    expect(await read()).toEqual(before);
    session.approve(pending!);
    expect(await read()).toMatchObject({
      items: [true, false].map((profileKnown) => ({
        issues: expect.arrayContaining(['rebarReview']),
        rebarReview: [{ mark: 'P3', row: 1, profileKnown }],
      })),
    });
    await call('undo_proposal', { proposalId });
    session.approve(pending!);
    expect(await read()).toEqual(before);
  });

  it('počty pokusů pokládky přes MCP', async () => {
    const house = buildHouseA();
    store().replace(house);
    reopen();
    const result = await call('foundation_check', { layMesh: house.foundation!.meshes[0]!.id });
    expect(result.meshProposal.search.patterns).toBeGreaterThan(0);
    expect(result.meshProposal.search.checks).toBeGreaterThan(0);
  });

  it('nákupní sešit základů vydá bez DOM a stejný jako aplikace', async () => {
    const house = buildHouseA();
    store().replace(house);
    reopen();
    const { data, resource } = await content('export_document', {
      document: 'foundationOrder',
      stage: 1,
    });
    expect(data).toMatchObject({ fileName: expect.stringMatching(/^Z.klady.*\.xlsx$/) });
    const sheets = readXlsx(Uint8Array.from(atob(resource!.blob!), (c) => c.charCodeAt(0)));
    const own = foundationSheets(house, { stage: 1, prices: false }, i18n.t);
    expect(sheets.map((x) => x.name)).toEqual(own.map((x) => x.name));
    expect(sheets.find((x) => x.name === 'Nákup')!.rows.flat()).toContain(8.75);
    await expect(
      call('export_document', { document: 'foundationOrder', format: 'pdf' }),
    ).rejects.toThrow('Formát pdf');
    await expect(call('export_document', { document: 'floor', stage: 1 })).rejects.toThrow(
      'nepatří',
    );
  });

  it('značku z montážního listu najde i s číslem kusu a řekne, kam patří', async () => {
    store().replace(buildHouseA());
    reopen();
    const find = async (query: string) =>
      ((await call('find_objects', { query })) as { items: Record<string, unknown>[] }).items[0];
    const { foundation } = project();
    const [strip] = foundation!.strips;
    expect(await find('P1.2')).toMatchObject({
      ...{ kind: 'foundation', label: 'P1.2' },
      part: { kind: 'strip', id: strip!.id, runId: expect.any(String) },
    });
    const [wall] = foundation!.blockWalls;
    expect(await find('b1-r2-3')).toMatchObject({ label: 'B1', part: { id: wall!.id } });
    expect(await find('S1-T2')).toMatchObject({ label: 'S1', part: { kind: 'mesh' } });
    expect(await find('U1')).toMatchObject({ label: 'U1', part: { kind: 'earthing' } });
    expect(await find('V1')).toMatchObject({ detail: expect.stringMatching(/^Vývod/) });
  });

  it('dům A postavený po krocích přes MCP má stejný výkaz jako přes příkazy', async () => {
    store().replace(createProject({ name: 'Dům A' }, ids));
    reopen();
    for (const steps of [houseA, houseAEarth, houseALeads])
      for (const { type, payload } of steps(project)) {
        await edit([command(type, payload as object)]);
        session.approve(pending!);
      }
    const direct = buildHouseA();
    const list = (p: Project) =>
      foundationSheets(p, { stage: null, prices: true }, i18n.t)
        .slice(1)
        .map((x) => [x.name, x.rows]);
    expect(list(project())).toEqual(list(direct));
    // po uložení a otevření totéž
    const { project: again } = loadEdc(saveEdc(project(), { assets: {} }));
    expect(list(again)).toEqual(list(direct));
    // každý krok schvaluje úplný návrh s nálezy i rozdílem nákupu
  }, 20_000);

  it('vizualizace: slunce a plochy bez změny projektu, výrobek líce s dopadem na cenu', async () => {
    const bytes = readFileSync(new URL('../../../fixtures/twin/house.edc', import.meta.url));
    store().replace(loadEdc(bytes).project);
    reopen(['construction']);
    const before = project();
    const sun = await call('visual_check', { view: 'sun', date: '2027-06-21', time: '12:00' });
    expect(sun).toMatchObject({
      utc: '2027-06-21T10:00:00.000Z',
      utcOffsetMin: 120,
      note: null,
      setup: { sample: ['place', 'timeZone', 'north'] },
    });
    expect(sun.shadowMm).toBeCloseTo(2000 / Math.tan((sun.elevationDeg * Math.PI) / 180), 6);
    await expect(call('visual_check', { view: 'sun' })).rejects.toThrow('date a time');
    const { items } = await call('visual_check', { view: 'faces', limit: 200 });
    const face = items.find((f: { roomId: Id | null }) => !f.roomId);
    const scene = await call('visual_check', { view: 'scene' });
    expect(scene.triangles).toBeGreaterThan(100);
    expect((await call('visual_check', {})).items[0]).toHaveProperty('areaM2');
    expect(project()).toBe(before);
    const target = { kind: 'face', wallId: face.wallId, side: face.side };
    const change = await edit([command('visual.assign', { target, product: 'Omítka A' })]);
    const { purchase } = change.impact as unknown as {
      purchase: { name: string; after: { qty: number }; costDeltaCents: number | null }[];
    };
    expect(purchase[0]).toMatchObject({ name: 'Fasáda · Omítka A', costDeltaCents: null });
    expect(purchase[0]!.after.qty).toBeCloseTo(face.netM2, 9);
    expect(project()).toBe(before);
    session.approve(pending!);
    expect(project().visual!.surfaces).toEqual([{ target, product: 'Omítka A' }]);
    expect((await call('visual_check', { view: 'scene' })).revision).not.toBe(scene.revision);
    store().undo();
    expect(project().visual).toBeUndefined();
  });

  it('sada výkresů: čtení, řez přes okno, vydání a jeden krok zpět', async () => {
    const bytes = readFileSync(new URL('../../../fixtures/twin/house.edc', import.meta.url));
    store().replace(loadEdc(bytes).project);
    reopen(['construction']);
    const before = project();
    const { items, warnings } = await call('drawing_set', {});
    const numbers = ['A101', 'A102', 'A103', 'A201', 'A301', 'A401'];
    expect(items.map((s: { number: string }) => s.number)).toEqual(numbers);
    expect(warnings.join()).toContain('Sever není zadaný');
    const schedule = await call('drawing_set', { view: 'schedule' });
    const { id: through } = schedule.items[0].rows[0];
    const hits = await call('drawing_set', { view: 'hits', sheet: 'A401' });
    expect(hits.items.map((h: { id: string }) => h.id)).toContain(through);
    const cut = await call('drawing_set', { view: 'section', through });
    await expect(call('drawing_set', { view: 'hits', sheet: 'X1' })).rejects.toThrow('X1');
    const { command: issue } = await call('drawing_set', { view: 'issue', note: 'První' });
    expect(project()).toBe(before);
    await edit([
      command('drawing.saveSection', { id: 's', name: 'B', ...cut }),
      command(issue.type, issue.payload),
    ]);
    expect(project()).toBe(before);
    session.approve(pending!);
    expect(project().drawings!.issues[0]).toMatchObject({ rev: 1, note: 'První' });
    const after = await call('drawing_set', {});
    // řez přibyl ve stejném návrhu až po přečtení otisků
    const states = after.items.map((s: { state: string }) => s.state);
    expect(states).toContain('issued');
    expect(states).toContain('changed');
    store().undo();
    expect(project()).toEqual(before);
  });

  it('pozemek a vybavení: návrh, čtení bez změny projektu a jeden krok zpět', async () => {
    const bytes = readFileSync(new URL('../../../fixtures/twin/house.edc', import.meta.url));
    store().replace(loadEdc(bytes).project);
    reopen(['construction']);
    const before = project();
    expect(await call('plot_check', {})).toEqual({ plot: null });
    const spot = (id: string, x: number, y: number, zMm: number) =>
      command('plot.save', { list: 'points', row: { id, state: 'existing', x, y, zMm } });
    await edit([
      spot('a', -20_000, -20_000, -500),
      spot('b', 30_000, -20_000, -500),
      spot('c', 30_000, 30_000, -500),
      spot('d', -20_000, 30_000, -500),
      command('plot.save', {
        list: 'profiles',
        row: {
          ...{ id: 'p', name: 'Příjezd' },
          points: [
            { x: 0, y: 25_000, zMm: -500 },
            { x: 10_000, y: 25_000, zMm: 0 },
          ],
        },
      }),
      command('plot.save', {
        list: 'areas',
        row: {
          ...{ id: 'l', name: 'Trávník', kind: 'lawn', cut: false, layers: [] },
          polygon: [
            { x: 15_000, y: 20_000 },
            { x: 25_000, y: 20_000 },
            { x: 25_000, y: 28_000 },
            { x: 15_000, y: 28_000 },
          ],
        },
      }),
    ]);
    expect(project()).toBe(before);
    session.approve(pending!);
    const report = await call('plot_check', {});
    expect(report.profiles[0].segments[0].pct).toBe(5);
    expect(report.profiles[0].steps).toEqual([{ index: 1, mm: 500 }]);
    expect(report.areas[0]).toMatchObject({ projectedM2: 80, slopedM2: 80 });
    const terrain = await call('plot_check', { view: 'terrain', at: { x: 0, y: 25_000 } });
    expect(terrain.at.zMm).toBeCloseTo(-500, 6);
    expect((await call('plot_check', { view: 'inputs' })).points).toHaveLength(4);

    const floorId = project().floorOrder[0]!;
    const box = { floorId, kind: 'cabinet', y: 3000, widthMm: 600, heightMm: 600 };
    await edit([
      command('equipment.save', { ...box, x: -3000 }),
      command('equipment.save', { ...box, x: -2800, elevationMm: 850 }),
    ]);
    session.approve(pending!);
    const { items } = await call('equipment_check', { view: 'items' });
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ shape: 'box', widthMm: 600 });
    const issues = await call('equipment_check', { floorId });
    expect(issues.items[0]).toMatchObject({ kind: 'overlap', shape: 'box', heightUnknown: true });
    await expect(call('equipment_check', { floorId: 'x' })).rejects.toThrow('Neznámé podlaží');
    expect(await call('visual_check', { view: 'models' })).toEqual({ models: [] });
    store().undo();
    expect(Object.keys(project().equipment)).toHaveLength(0);
    store().undo();
    expect(project().plot).toBeUndefined();
  });

  it('procházka a skryté rozvody: cesta, překážka, větev a délky bez změny projektu', async () => {
    const bytes = readFileSync(new URL('../../../fixtures/twin/house.edc', import.meta.url));
    store().replace(loadEdc(bytes).project);
    const floorId = project().floorOrder[0]!;
    for (const [zMm, discipline] of [
      [-400, 'waste'],
      [-700, 'water'],
    ] as const)
      store().dispatch(
        addRoutePath({
          ...{ floorId, laying: 'floorConduit', zMm },
          points: [
            { x: -3000, y: 1000, zMm },
            { x: 0, y: 1000, zMm },
            { x: 0, y: 5000, zMm },
          ],
          pipe: { discipline, diameterMm: 110 },
        }),
      );
    reopen(['construction']);
    const before = project();
    const { doors } = await call('walk_check', { view: 'doors' });
    const door = doors.find((x: { kind: string }) => x.kind === 'door');
    const inside = { x: -1000, y: 4000 };
    const path = { points: [door.center, inside] };
    const closed = await call('walk_check', path);
    expect(closed).toMatchObject({
      reached: false,
      stopped: { block: { reason: 'closed', sourceId: door.id } },
    });
    const through = await call('walk_check', { ...path, open: [door.id] });
    expect(through).toMatchObject({ startFree: true, floorId });
    expect(through.lengthMm).toBeGreaterThan(closed.lengthMm);
    await expect(call('walk_check', { open: ['x'] })).rejects.toThrow('Neznámé dveře');
    expect(await call('walk_check', { view: 'cameras' })).toEqual({ view: 'cameras', cameras: [] });

    const sum = await call('hidden_lines', {});
    expect(sum.layers).toEqual([
      { layer: 'sewage', parts: 3, lengthMm: 10000, conflictIds: [] },
      { layer: 'water', parts: 2, lengthMm: 7000, conflictIds: [] },
    ]);
    const { items } = await call('hidden_lines', { view: 'parts', layer: 'sewage' });
    // třetí díl má dům už ve vzoru, s novou větví spojený není
    const own = items.filter((x: { a: number[] }) => x.a[2] === -400);
    expect(own).toHaveLength(2);
    const branch = await call('hidden_lines', { view: 'parts', branchOf: own[0].key });
    expect(branch.items.map((x: { sourceId: string }) => x.sourceId)).toEqual(
      own.map((x: { sourceId: string }) => x.sourceId),
    );
    await expect(call('hidden_lines', { branchOf: 'x' })).rejects.toThrow('Neznámý díl');
    expect(project()).toBe(before);
    expect(pending).toBeNull();
  });

  it('stavba v čase: kroky, kontrola před zakrytím, soukromé termíny a návrh postupu', async () => {
    const bytes = readFileSync(
      new URL('../../../fixtures/foundation/house-a.edc', import.meta.url),
    );
    store().replace(loadEdc(bytes).project);
    const dates = { from: '2027-04-01', to: '2027-04-10' };
    store().dispatch(
      saveStages({
        stages: [
          {
            ...{ id: 'zaklady', name: 'Tajná etapa', state: 'todo', ...dates },
            ...{ budgetCents: null, note: '', tasks: [], docs: [] },
          },
        ],
      }),
    );
    session.dispose();
    open(null, true);
    const before = project();
    const plain = await call('build_timeline', {});
    expect(plain.schedule).toBe(false);
    expect(JSON.stringify(plain)).not.toMatch(/Tajná|2027-04/);
    const names = plain.steps.map((s: { id: string }) => s.id);
    const at = { kind: 'step', index: names.indexOf('rebar') };
    const step = await call('build_timeline', { at });
    expect(step.built).toContain('earthing');
    expect(step.built).not.toContain('slab');
    expect(step.check).toContain('rebar');
    expect(step.total).toEqual(plain.total);
    const day = { at: { kind: 'day', day: '2027-04-10' } };
    await expect(call('build_timeline', day)).rejects.toThrow('Povol přístup k deníku');
    expect(project()).toBe(before);

    const steps = (await call('build_timeline', {})).steps.map((s: Record<string, unknown>) => ({
      ...{ id: s['id'], name: s['name'], parts: s['parts'], after: s['after'], hold: s['hold'] },
      stageId: s['id'] === 'slab' ? 'zaklady' : null,
    }));
    const loop = steps.map((s: { id: string }) =>
      s.id === 'terrain' ? { ...s, after: ['slab'] } : s,
    );
    await expect(
      edit([command('build.savePlan', { plan: { steps: loop, moves: [] } })]),
    ).rejects.toThrow('do kruhu');
    await edit([command('build.savePlan', { plan: { steps, moves: [] } })]);
    session.approve(pending!);
    session.allowRecords(true);
    const dated = await call('build_timeline', day, true);
    expect(dated).toMatchObject({ schedule: true, built: ['slab'] });
    expect(dated.undated).toHaveLength(14);
    store().undo();
    expect(project().buildPlan).toBeUndefined();
  });

  it('prezentace: 1 080 snímků, kamera, kresba bez jmen a uložení přes návrh', async () => {
    const bytes = readFileSync(new URL('../../../fixtures/twin/house.edc', import.meta.url));
    store().replace({ ...loadEdc(bytes).project, name: 'Tajný <dům>' });
    reopen(['construction']);
    const before = project();
    const clip = await call('presentation', {});
    expect(clip).toMatchObject({ total: 1080, fps: 30, width: 1920, height: 1080 });
    expect(clip.revision).toBe((await call('visual_check', { view: 'scene' })).revision);
    const flat = await call('presentation', { view: 'frame', index: 400, svg: true });
    expect(flat).toMatchObject({ kind: 'sheets', camera: { fovDeg: 0 }, house: 0 });
    expect(flat.svg).toMatch(/^<svg .*<path .*<\/svg>$/s);
    expect(flat.svg).not.toContain('Tajný');
    const last = await call('presentation', { view: 'frame', index: 1079 });
    expect(last).toMatchObject({ kind: 'dusk', lamps: 1, grow: 1 });
    await expect(call('presentation', { view: 'frame', index: 1080 })).rejects.toThrow('0 až 1079');
    const setting = { ...clip.presentation, fps: 24, format: '9:16', anonymous: false };
    const other = await call('presentation', { setting });
    expect(other).toMatchObject({ total: 864, width: 1080, height: 1920 });
    const named = await call('presentation', { setting, view: 'frame', index: 300, svg: true });
    expect(named.svg).toContain('Tajný &lt;dům&gt;');
    expect(project()).toBe(before);
    await edit([command('visual.savePresentation', { presentation: setting })]);
    session.approve(pending!);
    expect((await call('presentation', {})).total).toBe(864);
    store().undo();
    expect(project().visual?.presentation).toBeUndefined();
  });

  it('EDC 66 s LPS: oddělené profese čtou společný výkaz a mění jen svou část', async () => {
    const bytes = readFileSync(
      new URL('../../../fixtures/foundation/house-lps-v66.edc', import.meta.url),
    );
    const { project: original, migratedFrom } = loadEdc(bytes);
    expect(migratedFrom).toBe(66);
    store().replace(original);
    const strip = command('foundation.saveStrip', {
      id: original.foundation!.strips[0]!.id,
      widthMm: 600,
    });
    const lps = command('project.setEarthing', { earthing: { ...original.earthing, minDowns: 3 } });
    const inspect = async () => {
      const foundation = await call('foundation_check', {});
      const downs = await call('earthing_check', { view: 'downs' });
      const review = await call('earthing_check', {});
      expect(foundation.strips[0].concreteM3).toBeCloseTo(14.4, 6);
      expect(downs.items).toMatchObject([{ lengthM: 3.8, air: true, earth: true, joint: true }]);
      expect(review.items).toContainEqual(expect.objectContaining({ code: 'downsFew' }));
      expect(review.gaps).toContain('lpsSource');
      return { foundation, downs, review };
    };
    reopen(['construction']);
    const initial = await inspect();
    expect(project()).toEqual(original);
    for (const ops of [[lps], [strip, lps]]) {
      await expect(edit(ops)).rejects.toThrow('smí měnit jen profese');
      expect(pending).toBeNull();
      expect(project()).toEqual(original);
    }
    const change = await edit([strip]);
    expect(project()).toEqual(original);
    // rozdíl nákupu je v návrhu ještě před schválením
    const { purchase } = change.impact as unknown as {
      purchase: { unit: string; before: { qty: number }; after: { qty: number } }[];
    };
    const concrete = purchase.find((x) => x.unit === 'm³')!;
    expect(concrete.before.qty).toBeCloseTo(14.4, 6);
    expect(concrete.after.qty).toBeCloseTo(17.28, 6);
    const list = await call('foundation_check', { section: 'materials', limit: 1, offset: 1 });
    expect(list).toMatchObject({ section: 'materials', offset: 1 });
    expect(list.items).toEqual([initial.foundation.materials[1]]);
    await expect(call('foundation_check', { section: 'slab' })).rejects.toThrow('není seznam');
    session.approve(pending!);
    expect((await call('foundation_check', {})).strips[0].concreteM3).toBeCloseTo(17.28, 6);
    expect(project().earthing).toEqual(original.earthing);
    expect(project().routeEdges).toEqual(original.routeEdges);
    await call('undo_proposal', { proposalId: change.proposalId });
    session.approve(pending!);
    expect(project()).toEqual(original);
    reopen(['electrical']);
    expect(await inspect()).toEqual(initial);
    await expect(edit([strip])).rejects.toThrow('smí měnit jen profese');
    expect(pending).toBeNull();
    await edit([lps]);
    const old = pending!;
    const previous = session;
    reopen(['construction']);
    previous.approve(old);
    expect(project()).toEqual(original);
    reopen(['electrical']);
    const approved = await edit([lps]);
    session.approve(pending!);
    expect(project().earthing?.minDowns).toBe(3);
    expect(project().foundation).toEqual(original.foundation);
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
    await call('undo_proposal', { proposalId: approved.proposalId });
    session.approve(pending!);
    expect(project()).toEqual(original);
    reopen(['construction', 'electrical']);
    const both = await edit([strip, lps]);
    session.approve(pending!);
    expect(project().earthing?.minDowns).toBe(3);
    expect(project().foundation!.strips[0]!.widthMm).toBe(600);
    await call('undo_proposal', { proposalId: both.proposalId });
    session.approve(pending!);
    expect(project()).toEqual(original);
    expect(await inspect()).toEqual(initial);
  });

  it('EDC 66: import a lokální obnova zachovají pas, zamítnutí, zastarání a vrácení návrhu', async () => {
    const bytes = readFileSync(
      new URL('../../../fixtures/foundation/house-v66.edc', import.meta.url),
    );
    const { raw, assets } = unpackEdc(bytes);
    const imported = loadEdc(bytes);
    expect(imported.migratedFrom).toBe(66);
    const db = openDb();
    const row = {
      key: 'current' as const,
      project: raw as Project,
      assets,
      savedAt: '2026-01-01T00:00:00Z',
    };
    await db.autosave.put(row);
    try {
      const restored = await loadAutosave();
      expect(restored).toEqual({ status: 'ok', doc: { project: imported.project, assets } });
      expect(await db.autosave.get('current')).toEqual(row);
      store().replace(imported.project);
      reopen();
      const before = project();
      const check = () => call('foundation_check', {});
      const report = await check();
      expect(report.strips).toMatchObject([
        { lengthM: expect.closeTo(36, 6), concreteM3: expect.closeTo(14.4, 6) },
      ]);
      const ops = [
        command('foundation.saveStrip', { id: before.foundation!.strips[0]!.id, widthMm: 600 }),
      ];
      await edit(ops);
      session.reject(pending!);
      expect(project()).toEqual(before);
      const change = await edit(ops);
      session.approve(pending!);
      expect((await check()).strips[0].concreteM3).toBeCloseTo(17.28, 6);
      await call('undo_proposal', { proposalId: change.proposalId });
      session.approve(pending!);
      expect(project()).toEqual(before);
      expect(await check()).toEqual(report);
      await saveDocument({ project: project(), assets });
      expect(await loadAutosave()).toEqual(restored);
      const current = loadEdc(saveEdc(project(), { assets }));
      expect(current.migratedFrom).toBeNull();
      expect(current.project).toEqual(before);
      await edit(ops);
      const obsolete = pending!;
      store().dispatch(renameProject({ name: 'Ruční změna' }));
      session.approve(obsolete);
      expect(project().name).toBe('Ruční změna');
      expect(project().foundation).toEqual(before.foundation);
    } finally {
      await db.autosave.delete('current');
      await loadAutosave();
    }
  });

  it('dům B přes MCP zachová zdroje, etapy i rozpis po otevření EDC', async () => {
    store().replace(createProject({ name: 'Dům B' }, ids));
    reopen();
    for (const { type, payload } of houseB(project)) {
      await edit([command(type, payload as object)]);
      session.approve(pending!);
    }
    const direct = buildHouseB();
    const again = loadEdc(saveEdc(project())).project;
    expect(again).toEqual(project());
    for (const stage of [null, 1, 2, 'none'] as const) {
      const list = (q: Project) =>
        foundationSheets(q, { stage, prices: true }, i18n.t)
          .slice(1)
          .map((s) => [s.name, s.rows]);
      expect(list(again)).toEqual(list(direct));
    }
  }, 30000);

  it('montážní listy vydá jako SVG i PDF pro vybranou část', async () => {
    store().replace(buildHouseA());
    reopen();
    const svg = await content('export_document', {
      document: 'foundationSheets',
      format: 'svg',
      foundationPart: 'blocks',
    });
    expect(svg.resource!.text).toContain('Tvárnice: řada 1 z 2');
    expect(svg.resource!.text).not.toContain('Zemnič: díly');
    await expect(
      call('export_document', { document: 'foundationSheets', paper: 'A2' }),
    ).rejects.toThrow('A4 nebo A3');
    await expect(call('export_document', { document: 'floor', paper: 'A4' })).rejects.toThrow(
      'jen montážní listy',
    );
    await expect(
      call('export_document', { document: 'foundationSheets', format: 'svg', stage: 9 }),
    ).rejects.toThrow('žádný list');
  });

  it('odmítne nesmyslné kombinace a cizí dokument', async () => {
    const refused: [object, string][] = [
      [{}, 'Zadej document'],
      [{ document: 'floor', format: 'glb' }, 'Formát glb'],
      [{ document: 'floor', format: 'dxf', floorId: 'x' }, 'Neznámé podlaží'],
      [{ document: 'floor', panelId }, 'nepatří'],
      [{ document: 'panelSchema', panelId: 'x' }, 'Neznámý rozvaděč'],
      [{ document: 'walls' }, 'roomId, nebo wallId'],
      [{ document: 'walls', wallId: wall.id }, 'side'],
      [{ documentId: 'x' }, 'není k dispozici'],
      [{ documentId: 'x', document: 'floor' }, 'patří jen part'],
    ];
    for (const [args, message] of refused)
      await expect(call('export_document', args), JSON.stringify(args)).rejects.toThrow(message);
  });
});

describe('příslušenství rozvaděče', () => {
  const panelId = Object.keys(reference.panels)[0] as Id;
  const ops = [command('panel.setAccessory', { panelId, code: 'OEZ-37379', qty: 2 })];

  it('najde se v katalogu, po schválení je ve výkazu, přežije .edc a jde vrátit', async () => {
    const found = (await call('list_products', { catalog: 'accessory', search: '37379' })) as {
      items: { code: string; orderCode: string }[];
    };
    expect(found.items).toMatchObject([{ code: 'OEZ-37379', orderCode: 'OEZ:37379' }]);

    const next = await edit(ops);
    expect(project()).toBe(reference);
    session.approve(pending!);
    expect(project().panels[panelId]!.accessories).toEqual({ 'OEZ-37379': 2 });
    expect(await call('bill_of_materials', { group: 'accessory' })).toMatchObject({
      total: 1,
      items: [{ group: 'accessory', qty: 2, parameters: { kind: 'comb', orderCode: 'OEZ:37379' } }],
    });
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
    await call('undo_proposal', { proposalId: next.proposalId });
    session.approve(pending!);
    expect(project()).toEqual(reference);
  });

  it('zastaralý návrh ani neznámý výrobek neprojdou', async () => {
    await expect(
      edit([command('panel.setAccessory', { panelId, code: 'NENI', qty: 1 })]),
    ).rejects.toThrow('Neznámé příslušenství');
    await edit(ops);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect(project().panels[panelId]).not.toHaveProperty('accessories');
  });
});

describe('přehled a osazení rozvaděče', () => {
  const panel = Object.values(reference.panels)[0]!;
  type Row = {
    id: string;
    label: string;
    slot: { row: number; index: number } | null;
    modules: number;
    above: string[];
    circuits: string[];
  };
  type View = { panelId: string; total: number | null; used: number; devices: Row[] };
  const view = async () => ((await call('panel_overview', { panelId: panel.id })) as View[])[0]!;

  it('řekne obsazení a souvislosti, odmítnutý přesun má stejný důvod jako v aplikaci', async () => {
    const fi = ids.next();
    const breaker = Object.values(reference.panelDevices).find(
      (d) => d.panelId === panel.id && d.kind === 'breaker',
    )!;
    await edit([
      command('panel.enclosure', { panelId: panel.id, rows: 1, modulesPerRow: 60 }),
      command('panelDevice.add', { id: fi, panelId: panel.id, kind: 'rcd', label: 'FI9' }),
      command('panelDevice.update', { id: breaker.id, rcdId: fi }),
      command('panel.layout', { panelId: panel.id, resetManual: true }),
    ]);
    session.approve(pending!);
    const before = await view();
    expect(before.total).toBe(60);
    expect(before.used).toBe(
      before.devices.filter((d) => d.slot).reduce((n, d) => n + d.modules, 0),
    );
    expect(before.devices.find((d) => d.id === breaker.id)!.above).toEqual([fi]);
    expect(before.devices.find((d) => d.id === fi)!.circuits).toEqual([breaker.id]);
    const wide = before.devices.find((d) => d.modules > 1)!;
    await expect(
      edit([command('panelDevice.move', { id: wide.id, row: 0, index: 59 })]),
    ).rejects.toThrow(/od modulu 60 zbývá do konce řady 1 TE/);
    await expect(call('panel_overview', { panelId: 'NENI' })).rejects.toThrow('Neznámý rozvaděč');
  });
});

describe('kontrola skříně', () => {
  const panel = Object.values(reference.panels)[0]!;
  type Check = {
    label: string;
    dimensions: { axis: string; status: string; needMm: number; haveMm: number }[];
    loss: { status: string; limitW: number | null; missing: string[] };
    order: { complete: boolean; devices: string[] };
  };
  const check = async (args: object = {}) => (await call('panel_check', args)) as Check[];
  const ops = [
    command('panel.enclosure', {
      panelId: panel.id,
      rows: 3,
      modulesPerRow: 24,
      dimensionsMm: [300, 600, 100],
      maxLossW: 40,
      maxRiseK: 30,
    }),
  ];

  it('bez údajů skříně nic netvrdí a čtení projekt nezmění', async () => {
    const all = await check();
    expect(all).toHaveLength(Object.keys(reference.panels).length);
    const [one] = await check({ panelId: panel.id });
    expect(one!.loss).toMatchObject({ status: 'unknown', limitW: null });
    expect(one!.order.complete).toBe(false);
    await expect(check({ panelId: 'x' })).rejects.toThrow('Neznámý rozvaděč');
    expect(project()).toBe(reference);
  });

  it('údaje skříně platí po schválení, přežijí .edc, jdou vrátit a zastaralé neprojdou', async () => {
    const next = await edit(ops);
    expect(project()).toBe(reference);
    session.approve(pending!);
    const [one] = await check({ panelId: panel.id });
    expect(one!.dimensions[0]).toMatchObject({ status: 'over', needMm: 420, haveMm: 300 });
    expect(one!.loss.limitW).toBe(40);
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
    await call('undo_proposal', { proposalId: next.proposalId });
    session.approve(pending!);
    expect(project()).toEqual(reference);

    await edit(ops);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect(project().panels[panel.id]!.enclosure).toEqual(panel.enclosure);

    store().replace({
      ...reference,
      panels: { ...reference.panels, [panel.id]: { ...panel, locked: true } },
    });
    await expect(edit(ops)).rejects.toThrow('zamčený');
  });
});

describe('propojení přístrojů ve dvou racích', () => {
  type Net = {
    nodes: { id: Id; connected: boolean; ends: { issues: { code: string }[] }[] }[];
    links: { id: Id; speedMbps: number | null; issues: string[] }[];
  };
  const topology = async () => (await call('network_topology')) as Net;

  /** DR1: router a switch s AP, DR2: switch. Router a switche zatím nejsou propojené. */
  const setup = () => {
    const floorId = reference.floorOrder[0]!;
    const id = () => ids.next();
    const made = {
      d1: id(),
      d2: id(),
      ap: id(),
      r1: id(),
      r2: id(),
      router: id(),
      s1: id(),
      s2: id(),
      pp: id(),
    };
    const place = (deviceId: Id, catalogCode: string, x: number) =>
      store().dispatch(
        placeDevice({
          id: deviceId,
          floorId,
          catalogCode,
          placement: { kind: 'free', x, y: 500, rotationDeg: 0 },
          mounting: 'wall',
          heightMm: 300,
        }),
      );
    place(made.d1, 'GEN-DR', 500);
    place(made.d2, 'GEN-DR', 5000);
    place(made.ap, 'U7-Pro', 2000);
    const s = store();
    s.dispatch(createRack({ id: made.r1, deviceId: made.d1, label: 'DX1', heightU: 12 }));
    s.dispatch(createRack({ id: made.r2, deviceId: made.d2, label: 'DX2', heightU: 12 }));
    s.dispatch(addRackDevice({ id: made.router, rackId: made.r1, kind: 'router', ports: 4 }));
    s.dispatch(addRackDevice({ id: made.pp, rackId: made.r1, kind: 'patchPanel', ports: 24 }));
    for (const [sw, rackId] of [
      [made.s1, made.r1],
      [made.s2, made.r2],
    ] as const)
      s.dispatch(addRackDevice({ id: sw, rackId, kind: 'switch', modelCode: 'USW-Pro-24-PoE' }));
    s.dispatch(
      linkPort({
        deviceId: made.ap,
        kind: 'data',
        port: 0,
        rackDeviceId: made.pp,
        rackPort: 0,
        switchDeviceId: made.s1,
        switchPort: 0,
      }),
    );
    return made;
  };
  const link = (args: object) => call('preview_rack_link', args) as Promise<{ proposalId: string }>;

  it('VLAN a adresy: konflikt, schválení, .edc, vrácení, zastarání a zámek', async () => {
    const m = setup();
    const start = project();
    const vlan = command(
      'vlan.set',
      { vid: 10, name: 'Domácí', subnet: '192.168.10.0/24', gateway: '192.168.10.1' },
      '$v',
    );
    const next = await edit([
      vlan,
      command('netAddress.set', { vlanId: '$v', deviceId: m.ap, ip: '192.168.10.1' }, '$a'),
      command('netAddress.set', { vlanId: '$v', rackDeviceId: m.router }, '$r'),
    ]);
    expect(project()).toBe(start);
    session.approve(pending!);
    const plan = (await call('network_plan', { offset: 0, limit: 10 })) as {
      vlans: { id: Id; issues: string[] }[];
      items: { id: Id; deviceId: Id; issues: string[] }[];
      total: number;
    };
    expect(plan).toMatchObject({ total: 2, vlans: [{ issues: [] }] });
    expect(plan.items[0]).toMatchObject({ deviceId: m.ap, issues: ['gateway'] });
    const net = (await call('validate_network', { offset: 0, limit: 100 })) as {
      summary: Record<string, number>;
    };
    expect(net.summary).toMatchObject({ 'address.gateway': 1 });
    await expect(call('network_plan', { offset: 0, limit: 10, vlanId: 'x' })).rejects.toThrow(
      'Neznámá VLAN',
    );
    const made = project();
    expect(loadEdc(saveEdc(made)).project).toEqual(made);
    await call('undo_proposal', { proposalId: next.proposalId });
    session.approve(pending!);
    expect(project()).toEqual(start);

    await edit([vlan]);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect(project().vlans).toEqual({});

    const router = next.impact.ids['$r']!;
    const change = [command('netAddress.set', { id: router, ip: '192.168.10.2' })];
    store().replace({
      ...made,
      racks: { ...made.racks, [m.r1]: { ...made.racks[m.r1]!, locked: true } },
    });
    await expect(edit(change)).rejects.toThrow('Zamčený rack');
    store().replace({
      ...made,
      netAddresses: {
        ...made.netAddresses,
        [router]: { ...made.netAddresses[router]!, locked: true },
      },
    });
    await expect(edit(change)).rejects.toThrow(/zamčen/i);
  });

  it('centrální funkce KNX: zápis, .edc, vrácení, zastarání a zámek', async () => {
    const before = project();
    const data = {
      kind: 'central',
      name: 'Vše vypnout',
      scope: { kind: 'project' },
      role: 'light.switch',
      except: [],
    };
    type List = { functions: { id: Id; address: string | null; issues: string[] }[] };
    const list = async () => ((await call('knx_functions', {})) as List).functions;
    expect(await list()).toEqual([]);
    const made = await edit([command('knxFunction.set', { data }, '$f')]);
    expect(project()).toBe(before);
    session.approve(pending!);
    const id = made.impact.ids['$f']!;
    expect(await list()).toMatchObject([{ id, address: null }]);
    const saved = project();
    expect(loadEdc(saveEdc(saved)).project).toEqual(saved);
    await expect(
      edit([command('knxFunction.set', { data: { ...data, role: 'light.dim' } })]),
    ).rejects.toThrow();

    await edit([command('knxFunction.remove', { id })]);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect(project().knxFunctions[id]).toBeDefined();

    store().replace({
      ...saved,
      knxFunctions: { [id]: { ...saved.knxFunctions[id]!, locked: true } },
    });
    await expect(edit([command('knxFunction.remove', { id })])).rejects.toThrow(/[Zz]amčen/);
  });

  it('simulace KNX jen čte: nic nečeká na schválení a neznámou událost ohlásí', async () => {
    const before = project();
    const info = (await call('simulate_knx', {})) as { links: unknown[]; assumptions: string[] };
    expect(info.links).toEqual([]);
    expect(info.assumptions.length).toBeGreaterThan(3);
    const r = (await call('simulate_knx', {
      events: [{ kind: 'press', linkId: ids.next() }, { kind: 'elapse' }],
    })) as { steps: { issues: { code: string }[] }[] };
    expect(r.steps.map((s) => s.issues.map((i) => i.code))).toEqual([['unknown'], []]);
    expect(r).toMatchObject({ rooms: expect.any(Array), blinds: expect.any(Array) });
    expect(project()).toBe(before);
  });

  it('osvětlení: odrazy a denní světlo jen čtou, křivku ukládá schválený návrh', async () => {
    const polygon = [
      { x: 50000, y: 0 },
      { x: 54000, y: 0 },
      { x: 54000, y: 3000 },
      { x: 50000, y: 3000 },
    ];
    const floorId = reference.floorOrder[0]!;
    store().dispatch(
      addRoom({
        floorId,
        number: '900',
        name: 'Zkušební',
        type: 'room',
        boundary: { kind: 'manual', polygon },
      }),
    );
    const roomId = Object.values(project().rooms).find((r) => r.number === '900')!.id;
    const lampId = ids.next();
    store().dispatch(
      placeDevice({
        id: lampId,
        floorId,
        catalogCode: 'GEN-SV-STROP',
        placement: { kind: 'free', x: 52000, y: 1500, rotationDeg: 0 },
        mounting: 'ceiling',
        heightMm: null,
      }),
    );
    const before = project();
    type Lux = {
      averageLux: number;
      assumptions: { ceilingPct: number };
      daylightFactorPct?: { average: number; min: number };
    };
    const lux = async (args: object) => (await call('simulate_lighting', args)) as Lux;
    const direct = await lux({ roomId });
    const full = await lux({ roomId, reflections: true, daylight: true });
    expect(full.averageLux).toBeGreaterThan(direct.averageLux);
    expect(full.daylightFactorPct!.min).toBeGreaterThanOrEqual(0);
    expect(direct.daylightFactorPct).toBeUndefined();
    expect(project()).toBe(before);

    const data = {
      name: 'Kužel',
      manufacturer: '',
      format: 'ies',
      fileName: 'kuzel.ies',
      lumens: 900,
      watts: 9,
      cAngles: [0],
      gammaAngles: [0, 60, 90],
      candelas: [[600, 200, 0]],
      luminous: null,
    };
    const save = command('photometry.save', { data, deviceIds: [lampId] }, '$c');
    const made = await edit([save]);
    expect(project()).toBe(before);
    session.approve(pending!);
    const id = made.impact.ids['$c']!;
    expect(project().devices[lampId]!.light).toMatchObject({ photometryId: id, lumens: 900 });
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
    await edit([command('room.update', { id: roomId, lighting: { ceilingPct: 80 } })]);
    session.approve(pending!);
    expect((await lux({ roomId })).assumptions.ceilingPct).toBe(80);
    const sceneId = ids.next();
    const lightScenes = [
      { id: sceneId, name: 'Noc', hoursPerYear: 100, levels: { [lampId]: { levelPct: 10 } } },
    ];
    await edit([command('room.update', { id: roomId, lightScenes })]);
    session.approve(pending!);
    const night = (await call('simulate_lighting', { roomId, sceneId })) as {
      watts: number;
      uniformity: number;
      yearly: { kwh: number };
    };
    expect(night.watts).toBeCloseTo(0.9);
    expect(night.yearly.kwh).toBeCloseTo(0.09);
    expect(night.uniformity).toBeGreaterThan(0);

    await edit([save]);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect(Object.keys(project().photometries)).toEqual([id]);
    const state = project();
    store().replace({
      ...state,
      devices: { ...state.devices, [lampId]: { ...state.devices[lampId]!, locked: true } },
    });
    await expect(edit([save])).rejects.toThrow(/[Zz]amčen/);
  });

  it('LED pásek: údaje výrobce a profil přes návrh, délka, výkaz, zámek a zastarání', async () => {
    const id = ids.next();
    store().dispatch(
      placeDevice({
        id,
        floorId: reference.floorOrder[0]!,
        catalogCode: 'GEN-LED24-1',
        placement: { kind: 'free', x: 52000, y: 1500, rotationDeg: 0 },
        mounting: 'ceiling',
        heightMm: 2600,
      }),
    );
    const before = project();
    const led = {
      lengthM: 8,
      wattsPerM: 12,
      connectors: true,
      profile: { stickM: 2, diffuser: true },
    };
    const spec = command('project.setStripSpec', {
      code: 'GEN-LED24-1',
      spec: { maxRunM: 5, rollM: 5, loopOhmPerM: 0.05 },
    });
    await edit([spec, command('device.update', { id, led })]);
    expect(project()).toBe(before);
    session.approve(pending!);
    const { strips } = (await call('power_report', { strips: true })) as {
      strips: {
        strips: { id: Id; length: string; bothHelps: boolean; gaps: string[] }[];
        rolls: {
          code: string;
          plan: { units: number; bins: { pieces: { id: Id; mm: number }[] }[] } | null;
        }[];
        profiles: { plan: { units: number } }[];
      };
    };
    expect(strips.strips.find((x) => x.id === id)).toMatchObject({
      length: 'over',
      bothHelps: true,
      gaps: ['forward'],
    });
    const { units, bins } = strips.rolls.find((x) => x.code === 'GEN-LED24-1')!.plan!;
    // referenční dům už má jeden pásek 2,5 m: 5 + 3 + 2,5 m se do dvou rolí nevejde
    expect(units).toBe(3);
    const own = bins.flatMap((b) => b.pieces).filter((x) => x.id === id);
    expect(own.map((x) => x.mm)).toEqual([5000, 3000]);
    expect(strips.profiles[0]!.plan.units).toBe(4);
    expect(loadEdc(saveEdc(project())).project).toEqual(project());

    await edit([command('device.update', { id, led: { ...led, feed: 'both' } })]);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect(project().devices[id]!.led).toEqual(led);
    store().dispatch(setDeviceFlags({ id, locked: true }));
    await expect(edit([command('device.update', { id, led })])).rejects.toThrow(/[Zz]amčen/);
  });

  it('zdivo: údaje k tvárnici přes návrh, objednávka, bilance řad, zámek a zastarání', async () => {
    const wall = Object.values(project().walls).find(
      (w) => w.type !== 'drywall' && !w.locked && w.thicknessMm >= 100,
    )!;
    const masonry = {
      name: 'Zkouška',
      length: 500,
      height: 250,
      depth: wall.thicknessMm,
      bed: 0,
      joint: 0,
      shift: 250,
      minBond: 0,
      left: 0,
      right: 0,
      base: 0,
      top: 0,
      reverse: false,
    };
    await edit([command('wall.update', { id: wall.id, masonry })]);
    session.approve(pending!);
    type Order = {
      key: string;
      total: number;
      saved: number;
      cutBlocks: number;
      pallets: { count: number } | null;
      packs: { item: string; packs: number }[];
    };
    const orders = async () =>
      ((await call('masonry_order', {})) as { orders: Order[] }).orders.find((o) =>
        o.key.startsWith('Zkouška|'),
      )!;
    const first = await orders();
    expect(first.pallets).toBeNull();
    const spec = command('project.setMasonrySpec', {
      block: first.key,
      spec: { shareCuts: true, palletPcs: 60, glueKgPerM3: 20, glueBagKg: 25 },
    });
    const before = project();
    await edit([spec]);
    expect(project()).toBe(before);
    session.approve(pending!);
    const after = await orders();
    expect(after.total).toBe(first.total - first.saved);
    expect(after.pallets!.count).toBe(Math.ceil(after.total / 60));
    expect(after.packs[0]).toMatchObject({ item: 'glue' });
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
    const plan = (await call('masonry_plan', { wallId: wall.id })) as {
      pieces: unknown[];
      balance: { full: number; cuts: number }[];
    };
    expect(plan.balance.reduce((s, r) => s + r.full + r.cuts, 0)).toBe(plan.pieces.length);

    await edit([command('project.setMasonrySpec', { block: first.key, spec: null })]);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect((await orders()).pallets).not.toBeNull();
    const state = project();
    store().replace({
      ...state,
      walls: { ...state.walls, [wall.id]: { ...state.walls[wall.id]!, locked: true } },
    });
    await expect(edit([command('wall.update', { id: wall.id, masonry })])).rejects.toThrow(
      /[Zz]amčen/,
    );
  });

  it('prostupy: kolize s překladem, návrh, schválení, řez, zámek a zastarání', async () => {
    const floorId = ids.next();
    const wallsBefore = new Set(Object.keys(project().walls));
    store().dispatch(
      addFloor({ id: floorId, name: 'Zkouška', elevationMm: 90000, clearHeightMm: 2600 }),
    );
    store().dispatch(
      addWalls({
        floorId,
        points: [
          { x: 0, y: 0 },
          { x: 6000, y: 0 },
        ],
        closed: false,
        thicknessMm: 200,
        heightMm: 2600,
        type: 'loadBearing',
      }),
    );
    const wallId = Object.keys(project().walls).find((x) => !wallsBefore.has(x)) as Id;
    store().dispatch(
      addOpening({
        wallId,
        kind: 'window',
        offsetMm: 3000,
        widthMm: 1000,
        heightMm: 1200,
        sillMm: 900,
      }),
    );
    const known = new Set(Object.keys(project().routes));
    store().dispatch(
      addRoutePath({
        floorId,
        points: [
          { x: 2300, y: -500 },
          { x: 2300, y: 500 },
        ],
        laying: 'trunking',
        zMm: 2200,
      }),
    );
    const routeId = Object.keys(project().routes).find((x) => !known.has(x)) as Id;
    await edit([
      {
        action: 'update',
        entity: 'route',
        id: routeId,
        data: { discipline: 'water', diameterMm: 32 },
      },
    ]);
    session.approve(pending!);
    type Item = { kind: string; state: string; floorId: Id; passageId: Id | null };
    const check = async (args = {}) =>
      (await call('space_check', { limit: 200, ...args })) as {
        items: Item[];
        collisions: number;
        section?: { kind: string; from: number; to: number; z0: number }[];
      };
    const mine = async () =>
      (await check()).items.filter((x) => x.floorId === floorId).map((x) => x.kind + ':' + x.state);
    expect((await mine()).sort()).toEqual(['lintel:open', 'wall:open']);
    const { collisions } = await check();

    const passage = {
      name: 'Voda',
      floorId,
      x: 2300,
      y: 0,
      zMm: 2200,
      shape: 'round',
      widthMm: 60,
      heightMm: 60,
    };
    const before = project();
    await edit([command('passage.save', passage)]);
    expect(project()).toBe(before);
    session.approve(pending!);
    const [id] = Object.keys(project().passages) as [Id];
    expect((await mine()).sort()).toEqual(['lintel:planned', 'wall:planned']);
    const approve = command('passage.approve', {
      id,
      approval: { by: 'Statik', on: '2026-12-28' },
    });
    await edit([approve]);
    session.approve(pending!);
    expect((await mine()).sort()).toEqual(['lintel:approved', 'wall:approved']);
    expect((await check()).collisions).toBe(collisions - 1);
    expect(loadEdc(saveEdc(project())).project).toEqual(project());

    const { section } = await check({
      section: { from: { x: 1000, y: -1000 }, to: { x: 1000, y: 1000 } },
    });
    expect(section!.filter((x) => x.z0 >= 90000)).toMatchObject([
      { kind: 'wall', from: 900, to: 1100, z0: 90000, z1: 92600 },
    ]);

    await edit([command('passage.remove', { id })]);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect(project().passages[id]).toBeTruthy();
    const state = project();
    store().replace({
      ...state,
      passages: { [id]: { ...state.passages[id]!, locked: true } },
    });
    await expect(edit([command('passage.remove', { id })])).rejects.toThrow();
  });

  type Place = { id: Id; x: number; y: number };
  it('rozvody TZB na referenčním domě: bilance, prostupy, soupis, .edc, vrácení a zámek', async () => {
    // ukázkový dům s devíti místnostmi; ID projektu drží sezení MCP
    const house = JSON.parse(
      readFileSync(new URL('../../../fixtures/knx/house.project.json', import.meta.url), 'utf8'),
    ) as Project;
    store().replace(projectSchema.parse({ ...house, id: project().id }) as Project);
    const floorId = project().floorOrder[0]!;
    const [one, two] = ['104', '102'].map((number) => {
      const r = resolveFloorRooms(project(), floorId).rooms.find(
        (x) => project().rooms[x.id]!.number === number,
      )!;
      const point = interiorPoint(r.polygon!)!;
      return { id: r.id, x: Math.round(point.x), y: Math.round(point.y) };
    }) as [Place, Place];
    // dům stěny nemá, jedna stojí mezi místnostmi
    store().dispatch(
      addWalls({
        floorId,
        points: [
          { x: 9500, y: 0 },
          { x: 9500, y: 4000 },
        ],
        closed: false,
        thicknessMm: 200,
        heightMm: 2600,
      }),
    );
    const pipe = (medium: string, dy: number) =>
      command('route.addPath', {
        floorId,
        points: [one, two].map(({ x, y }) => ({ x, y: y + dy })),
        laying: 'trunking',
        zMm: 2300 + dy,
        pipe: { discipline: 'ventilation', medium, diameterMm: 100, boreMm: 100 },
      });
    const unit = (kind: string, room: Place, dy: number, medium: string, flow: number) =>
      command('unit.save', {
        floorId,
        x: room.x,
        y: room.y + dy,
        kind,
        name: '',
        ports: [{ medium, flow, zMm: 2300 + dy }],
      });
    const before = project();
    await edit([
      pipe('supplyAir', 0),
      pipe('extractAir', 150),
      unit('supplyVent', two, 0, 'supplyAir', 60),
      unit('extractVent', two, 150, 'extractAir', 40),
      command('unit.save', { floorId, x: one.x, y: one.y, kind: 'ahu', name: 'Rekuperace' }),
    ]);
    expect(project()).toBe(before);
    session.approve(pending!);

    const check = (view: string) => call('service_check', { view, limit: 200 });
    expect(await check('balance')).toEqual({
      supply: 60,
      extract: 40,
      difference: 20,
      missing: 0,
      rooms: [{ roomId: two.id, supply: 60, extract: 40 }],
    });
    type Row = { flow: number; velocity: number; lengthMm: number; code: string };
    const edges = ((await check('edges')) as { items: Row[] }).items;
    const length = Math.hypot(one.x - two.x, one.y - two.y);
    expect(edges.map((e) => e.flow).sort()).toEqual([40, 60]);
    for (const e of edges) expect(e.lengthMm).toBeCloseTo(length, 6);
    // 60 m³/h v průměru 100 mm
    expect(edges.find((e) => e.flow === 60)!.velocity).toBeCloseTo(2.1221, 3);
    // jednotka zatím nemá venkovní a odpadní vzduch
    expect(((await check('issues')) as { items: Row[] }).items.map((x) => x.code)).toEqual([
      'portOpen',
      'portOpen',
    ]);

    store().dispatch(
      setServiceSettings({
        sizing: { air: { maxMs: 2, sizes: [{ outerMm: 125, boreMm: 125 }], source: 'podklad' } },
      }),
    );
    expect(await check('sizing')).toMatchObject({
      settings: { waterDemand: 'sum', sizing: { air: { maxMs: 2, source: 'podklad' } } },
      routes: { items: [{ proposed: { boreMm: 125 } }, { proposed: { boreMm: 125 } }] },
      paths: { items: [{ pipePa: null }, { pipePa: null }] },
    });
    store().undo();

    const routes = Object.values(project().routes).filter((r) => r.medium);
    const space = (await call('space_check', { limit: 200 })) as {
      items: { kind: string; state: string; routeIds: Id[] }[];
    };
    for (const r of routes)
      expect(
        space.items.some(
          (x) => x.kind === 'wall' && x.state === 'open' && x.routeIds.includes(r.id),
        ),
      ).toBe(true);

    const bom = projectBom(project(), DEFAULT_CATALOG_CZ, cableTable(project(), routing()));
    expect(bom.lines.filter((l) => !isBomKey(l.key))).toEqual([]);
    const own = bom.lines.filter((l) => l.trade === 'services');
    const metres = own.filter((l) => l.spec.group === 'pipe').reduce((sum, l) => sum + l.qty, 0);
    // odvod je od jednotky 150 mm stranou, přípojka se do soupisu počítá
    expect(metres).toBeCloseTo((2 * length + 150) / 1000, 2);
    expect(own.filter((l) => l.spec.group === 'unit').map((l) => l.qty)).toEqual([1, 1, 1]);
    expect(loadEdc(saveEdc(project())).project).toEqual(project());

    store().undo();
    expect(project().units).toEqual(before.units);
    store().redo();
    const vent = Object.values(project().units).find((u) => u.kind === 'supplyVent')!;
    const state = project();
    store().replace({ ...state, units: { ...state.units, [vent.id]: { ...vent, locked: true } } });
    await expect(edit([command('unit.remove', { id: vent.id })])).rejects.toThrow(/[Zz]amčen/);
    store().replace(state);
    await edit([command('unit.remove', { id: vent.id })]);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect(project().units[vent.id]).toBeTruthy();
  });

  it('dokončovací práce: povrchy více místností, výměry, text poptávky, .edc a zámek', async () => {
    const house = JSON.parse(
      readFileSync(new URL('../../../fixtures/knx/house.project.json', import.meta.url), 'utf8'),
    ) as Project;
    store().replace(projectSchema.parse({ ...house, id: project().id }) as Project);
    const ids = Object.keys(project().rooms) as Id[];
    const before = project();
    await edit([
      command('finish.set', { ids, finish: { floor: 'Vinyl', ceilingPaint: 'Malba' } }),
      command('cost.setGroupWaste', { group: 'finish', pct: 5 }),
    ]);
    session.approve(pending!);
    const read = async <T>(args: object) => (await call('finish_check', args)) as T;
    const { items } = await read<{ items: { floorM2: number; finish: object | null }[] }>({
      limit: 200,
    });
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((r) => r.finish)).toBe(true);
    const area = items.reduce((n, r) => n + r.floorM2, 0);
    const materials = await read<{ items: { name: string; qty: number; buyQty: number }[] }>({
      view: 'materials',
    });
    expect(materials.items.map((x) => x.name)).toEqual(['Podlaha · Vinyl', 'Malba · Malba']);
    expect(materials.items[0]!.qty).toBeCloseTo(area, 1);
    expect(materials.items[0]!.buyQty).toBeCloseTo(area * 1.05, 1);
    expect((await read<{ text: string }>({ view: 'scope', kind: 'floor' })).text).toContain(
      'Podlaha · Vinyl',
    );
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
    store().undo();
    expect(project().rooms).toEqual(before.rooms);
    const id = ids[0]!;
    const state = project();
    store().replace({
      ...state,
      rooms: { ...state.rooms, [id]: { ...state.rooms[id]!, locked: true } },
    });
    await expect(edit([command('finish.set', { ids, finish: { floor: 'Jiná' } })])).rejects.toThrow(
      /[Zz]amčen/,
    );
  });

  it('teplo: doložené vstupy, ztráta, návrh okruhů jako příkazy, .edc, vrácení a zámek', async () => {
    const house = JSON.parse(
      readFileSync(new URL('../../../fixtures/knx/house.project.json', import.meta.url), 'utf8'),
    ) as Project;
    store().replace(projectSchema.parse({ ...house, id: project().id }) as Project);
    const floorId = project().floorOrder[0]!;
    const room = Object.values(project().rooms).find((r) => r.number === '102')!;
    store().dispatch(
      addWalls({
        floorId,
        points: [
          { x: 4900, y: -100 },
          { x: 9100, y: -100 },
          { x: 9100, y: 4100 },
          { x: 4900, y: 4100 },
        ],
        closed: true,
        thicknessMm: 200,
        type: 'exterior',
      }),
    );
    const read = async <T>(view: string) => (await call('heat_check', { view, limit: 200 })) as T;
    const missing = (await read<{ missing: string[] }>('inputs')).missing;
    expect(missing).toContain('wall:exterior:200');
    const surfaces = Object.fromEntries(missing.map((key) => [key, { u: 0.2, source: 'projekt' }]));
    const before = project();
    await edit([
      command('project.setHeat', {
        heat: {
          outdoorC: -12,
          surfaces,
          floor: {
            supplyC: 35,
            returnC: 30,
            boreMm: 12,
            outerMm: 16,
            maxLoopM: 80,
            output: [{ spacingMm: 100, wPerM2: 80 }],
          },
        },
      }),
      command('heat.setRoom', { id: room.id, heat: { tempC: 20, airM3h: 30 } }),
      command('unit.save', { floorId, x: 5000, y: 100, kind: 'manifold', name: 'R1' }),
    ]);
    expect(project()).toBe(before);
    session.approve(pending!);
    type Loss = { roomId: Id; totalW: number | null };
    const loss = (await read<{ items: Loss[] }>('rooms')).items.find((r) => r.roomId === room.id)!;
    // stěny 4 × 4 m, nad přízemím je další podlaží, strop se proto nepočítá
    const walls = 16 * (room.clearHeightMm / 1000);
    expect(loss.totalW).toBeCloseTo((walls + 16) * 0.2 * 32 + 0.335 * 30 * 32, 3);

    const { commands } = await read<{ commands: { type: string; payload: { id: Id } }[] }>(
      'proposal',
    );
    expect(commands.map((x) => x.payload.id)).toEqual([room.id]);
    await edit(commands.map((x) => command(x.type, x.payload)));
    session.approve(pending!);
    const { loops } = await read<{ loops: { lengthM: number }[] }>('floor');
    expect(loops).toHaveLength(3);
    expect(loops.every((l) => l.lengthM <= 80)).toBe(true);
    const bom = projectBom(project(), DEFAULT_CATALOG_CZ, cableTable(project(), routing()));
    const pipe = bom.lines.find((l) => l.spec.group === 'pipe')!;
    expect(pipe.qty).toBeCloseTo(
      loops.reduce((s, l) => s + l.lengthM, 0),
      2,
    );
    expect(loadEdc(saveEdc(project())).project).toEqual(project());

    store().undo();
    expect(project().rooms[room.id]!.heat!.floor).toBeUndefined();
    store().redo();
    // odebraný rozdělovač nezanechá vazbu
    const [unitId] = Object.keys(project().units) as [Id];
    store().dispatch({ type: 'unit.remove', payload: { id: unitId } });
    expect(project().rooms[room.id]!.heat).toEqual({ tempC: 20, airM3h: 30 });
    store().undo();
    const change = command('heat.setRoom', { id: room.id, heat: { tempC: 21 } });
    await edit([change]);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect(project().rooms[room.id]!.heat!.tempC).toBe(20);
    const state = project();
    store().replace({
      ...state,
      rooms: { ...state.rooms, [room.id]: { ...state.rooms[room.id]!, locked: true } },
    });
    await expect(edit([change])).rejects.toThrow(/[Zz]amčen/);

    // radiátor bez typu dostane návrh jako běžný příkaz
    await edit([
      command('project.setHeat', {
        heat: {
          ...project().heat,
          // podlaha ztrátu nepokryje, zbytek zůstane na radiátoru
          floor: { ...project().heat!.floor, output: [{ spacingMm: 100, wPerM2: 5 }] },
          radiators: {
            supplyC: 55,
            returnC: 45,
            ratedSupplyC: 75,
            ratedReturnC: 65,
            ratedRoomC: 20,
            types: [{ name: 'T22', watts: 3000, exponent: 1.3 }],
          },
          source: { points: [{ outdoorC: 0, kw: 8 }] },
        },
      }),
      command('unit.save', { floorId, x: 5500, y: 500, kind: 'radiator', name: 'RAD1' }),
    ]);
    session.approve(pending!);
    const radiators = async () =>
      (await read<{ rows: { type: string | null; issue: string | null }[] }>('radiators')).rows;
    expect(await radiators()).toMatchObject([{ type: null, issue: 'noType' }]);
    const plan = await read<{ commands: { type: string; payload: { radiator?: string } }[] }>(
      'proposal',
    );
    const typed = plan.commands.filter((x) => x.type === 'unit.save');
    expect(typed).toMatchObject([{ payload: { radiator: 'T22' } }]);
    await edit(typed.map((x) => command(x.type, x.payload)));
    session.approve(pending!);
    expect(await radiators()).toMatchObject([{ type: 'T22', issue: null }]);
    expect(await read('source')).toMatchObject({ capacityKw: 8 });
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
  });

  it('trasy potrubí: návrh, schválení a vrácení', async () => {
    const at = { floorId: project().floorOrder[0]!, name: '' };
    await edit([
      command('project.setServices', { minSlopePct: 2 }),
      command('unit.save', { ...at, x: 500, y: 500, kind: 'waterInlet' }),
      command('unit.save', { ...at, x: 5500, y: 500, kind: 'sewerOutlet' }),
      command('unit.save', { ...at, x: 5500, y: 2500, kind: 'wc' }),
    ]);
    session.approve(pending!);
    const state = project();
    const next = (await call('preview_pipes', { groups: ['water', 'waste'] })) as {
      proposalId: string;
    };
    expect(pending!.lines.join(' ')).toMatch(/Studená voda: připojí 1, délka/);
    expect(project()).toBe(state);
    session.approve(pending!);
    const added = Object.values(project().routeEdges).filter((e) => !state.routeEdges[e.id]);
    expect(added.length).toBeGreaterThan(1);
    expect(added.every((e) => e.origin === 'auto')).toBe(true);
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
    await call('undo_proposal', { proposalId: next.proposalId });
    session.approve(pending!);
    expect(project().routeEdges).toEqual(state.routeEdges);
    await expect(call('preview_pipes', { groups: ['air'] })).rejects.toThrow('Není co navrhnout');
    await expect(call('preview_pipes', { shaftUnitId: 'x' })).rejects.toThrow('Neznámé zařízení');
  });

  it('energie: letní a zimní den s wallboxem a výpadkem, schválení, .edc, vrácení a zastarání', async () => {
    const hourly = (kw: number) => new Array<number>(24).fill(kw);
    const energy = {
      latitude: 50,
      pv: [{ id: 'jih', name: 'Jih', kwp: 9, tiltDeg: 35, azimuthDeg: 0, lossPct: 14 }],
      inverter: { acKw: 10, backupKw: 5 },
      battery: { usableKwh: 10, chargeKw: 5, dischargeKw: 5, roundTripPct: 90, reservePct: 20 },
      importKw: 17,
      exportKw: 10,
      loads: [
        { kind: 'profile', id: 'dum', name: 'Dům', backup: true, hourlyKw: hourly(0.5) },
        {
          kind: 'ev',
          id: 'auto',
          name: 'Auto',
          backup: false,
          kwh: 15,
          minKw: 4.2,
          maxKw: 11,
          from: 8,
          to: 20,
          control: 'surplus',
        },
      ],
      days: [
        { id: 'leto', name: 'Letní den', month: 6, day: 21, skyPct: 80, startSocPct: 50 },
        {
          id: 'zima',
          name: 'Zimní den',
          month: 12,
          day: 21,
          skyPct: 20,
          startSocPct: 50,
          outage: { from: 20, to: 23 },
        },
      ],
    };
    const before = project();
    const change = command('project.setEnergy', { energy });
    await edit([change]);
    expect(project()).toBe(before);
    session.approve(pending!);
    type Day = Record<
      'pvKwh' | 'importKwh' | 'exportKwh' | 'unservedKwh' | 'loadKwh' | 'selfSufficiencyPct',
      number
    > & { issues: string[]; loads: { id: string; missingKwh: number }[] };
    const { days } = (await call('energy_check', {})) as { days: [Day, Day] };
    const [summer, winter] = days;
    expect(summer.pvKwh).toBeGreaterThan(5 * winter.pvKwh);
    expect(summer.exportKwh).toBeGreaterThan(0);
    expect(winter.exportKwh).toBe(0);
    expect(winter.importKwh).toBeGreaterThan(summer.importKwh);
    for (const d of days) {
      expect(d.issues).toEqual([]);
      expect(d.unservedKwh).toBe(0);
      expect(d.loads.find((l) => l.id === 'auto')!.missingKwh).toBeCloseTo(0, 6);
      expect(d.loadKwh).toBeCloseTo(27, 6);
    }
    const { day } = (await call('energy_check', { dayId: 'zima' })) as {
      day: { steps: { hour: number; gridKw: number; batteryKw: number }[] };
    };
    const outage = day.steps.filter((s) => s.hour >= 20 && s.hour < 23);
    expect(outage.map((s) => s.gridKw)).toEqual(new Array(12).fill(0));
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
    store().undo();
    expect(project().energy).toBeUndefined();
    await edit([change]);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect(project().energy).toBeUndefined();
  });

  it('kanalizace z dílů: katalog, sestava, návrh k cíli, výkaz, zámek a vrácení bez okna', async () => {
    const floorId = project().floorOrder[0]!;
    const view = (v: string, pipes?: object) =>
      call('service_check', { view: v, ...(pipes && { pipes }) }) as Promise<{
        items: Record<string, unknown>[];
      }>;
    await edit([
      command('pipework.saveProfile', { name: 'Zkušební 110', odMm: 110, wallMm: 3, depthMm: 60 }),
    ]);
    session.approve(pending!);
    const profileId = project().pipework!.profiles[0]!.id;
    await edit([
      command('pipework.saveProduct', {
        ...{ name: 'Trubka 1000', family: 'pipe', seal: 'included', packSize: 4, code: 'KG-1000' },
        dims: { lengthMm: 1000, lengthKind: 'total' },
        ends: [
          { joint: 'spigot', profileId, cut: true },
          { joint: 'socket', profileId },
        ],
      }),
      command('pipework.saveRun', {
        ...{ name: 'Svod', floorId, startEnd: { joint: 'socket', profileId } },
        start: { x: -40000, y: 0, zMm: -900, azimuthDeg: 0, risePct: 2, vertical: null },
      }),
    ]);
    session.approve(pending!);
    const [run] = (await view('pipeRuns')).items;
    const runId = run!['id'];
    await edit([
      command('pipework.saveRules', {
        minRestMm: 400,
        stock: [{ productId: project().pipework!.products[0]!.id, lengthMm: 390, count: 3 }],
      }),
    ]);
    session.approve(pending!);
    expect(await view('pipeCatalog')).toMatchObject({
      stock: [{ count: 3, available: 3, assigned: 0, belowMinimum: true }],
    });
    const matches = await view('pipeCatalog', {
      runId,
      on: null,
      catalog: { search: 'zkusebni 1000', profileId, compatibleOnly: true },
    });
    expect(matches.items).toMatchObject([{ name: 'Trubka 1000', own: 0, reason: null }]);
    expect((await view('pipeCatalog', { catalog: { maker: 'jiný' } })).items).toHaveLength(0);
    await expect(view('pipeCatalog', { catalog: { compatibleOnly: true } })).rejects.toThrow(
      'runId',
    );
    // z 2,5 m se poslední trubka zkrátí
    const target = { kind: 'place', floorId, x: -37500, y: 0, zMm: -850 };
    const fill = (await view('pipeRuns', {
      runId,
      on: null,
      fill: { target, productIds: [project().pipework!.products[0]!.id] },
    })) as unknown as {
      plans: { joints: number; cuts: number; command: { type: string; payload: object } }[];
    };
    expect(fill.plans[0]).toMatchObject({ joints: 3, cuts: 1, minimumProven: false, delta: null });
    const { command: add } = fill.plans[0]!;
    await edit([command(add.type, add.payload)]);
    session.approve(pending!);
    const parts = (await view('pipeParts')).items;
    expect(parts[0]).toMatchObject({
      installation: { step: 1, parentMark: null, ownEndNumber: 1, runId },
    });
    expect(parts[1]).toMatchObject({
      installation: { step: 2, parentMark: 'K1.1', parentEndNumber: 2, ownEndNumber: 1 },
      ends: [
        { end: 0, endNumber: 1, insertMm: 60 },
        { end: 1, endNumber: 2 },
      ],
    });
    expect(parts.map((x) => [x['mark'], x['slopePct']])).toEqual([
      ['K1.1', 2],
      ['K1.2', 2],
      ['K1.3', 2],
    ]);
    expect((await view('pipeFindings')).items).toMatchObject([
      { kind: 'issue', code: 'open', mark: 'K1.3' },
    ]);
    const exported = await content('export_document', { document: 'foundationOrder' });
    const workbook = readXlsx(
      Uint8Array.from(atob(exported.resource!.blob!), (c) => c.charCodeAt(0)),
    );
    expect(workbook.find((s) => s.name === 'Montáž potrubí')?.rows).toHaveLength(4);
    expect(workbook.find((s) => s.name === 'Řezy potrubí')?.rows[1]).toEqual(
      expect.arrayContaining([1000, 1]),
    );
    expect(workbook.find((s) => s.name === 'Řezy potrubí')?.rows[1]?.[5]).toContain('K1.3');
    expect(workbook.find((s) => s.name === 'Nákup potrubí')?.rows[1]?.slice(2, 8)).toEqual([
      'KG-1000',
      3,
      4,
      1,
      4,
      1,
    ]);
    const cuts = (await view('pipeCuts')) as unknown as { buy: object[] };
    expect(cuts.buy).toMatchObject([
      {
        name: 'Trubka 1000',
        count: 3,
        orderedCount: 4,
        surplusCount: 1,
        marks: ['K1.1', 'K1.2', 'K1.3'],
      },
    ]);
    const bill = (await call('bill_of_materials', {})) as {
      items: { name: string; qty: number }[];
    };
    expect(JSON.stringify(bill)).toContain('Trubka 1000');

    // zámek: MCP zamčený díl neodemkne ani neposune
    const partId = parts[2]!['id'];
    await edit([command('pipework.setPart', { id: partId, locked: true })]);
    session.approve(pending!);
    await expect(
      edit([command('pipework.setPart', { id: partId, locked: false })]),
    ).rejects.toThrow('odemykání je jen v aplikaci');
    await expect(
      edit([command('pipework.setPart', { id: parts[0]!['id'], trimMm: 10 })]),
    ).rejects.toThrow('K1.3');
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
    const before = project();
    store().undo();
    store().redo();
    expect(project().pipework).toEqual(before.pipework);
    await edit([
      command('route.addPath', {
        floorId,
        points: [
          { x: -60000, y: 0 },
          { x: -58200, y: 0 },
        ],
        laying: 'floorConduit',
        zMm: -1000,
        pipe: { discipline: 'waste', diameterMm: 110 },
      }),
    ]);
    session.approve(pending!);
    const start = Object.values(project().routeNodes).find((n) => n.x === -60000)!;
    const routeId = Object.values(project().routeEdges).find(
      (e) => e.a === start.id || e.b === start.id,
    )!.routeId;
    expect(
      await view('pipeRuns', {
        split: { routeId, fromNodeId: start.id, profileId, joint: 'socket' },
      }),
    ).toMatchObject({
      estimatedEdgeIds: [],
      boughtMm: 2000,
      cuts: 1,
      command: { type: 'pipework.layRun' },
    });
    expect(project().pipework).toEqual(before.pipework);
  });

  it('odvětrání podloží: pole, cesta ven, způsob ochrany a doklad přes MCP', async () => {
    const strip = (name: string, axes: number[][]) =>
      command('foundation.saveStrip', {
        ...{ name, widthMm: 400, heightMm: 800 },
        axes: axes.map(([ax, ay, bx, by]) => ({
          floorId: project().floorOrder[0]!,
          a: { x: ax! + 200_000, y: ay! },
          b: { x: bx! + 200_000, y: by! },
        })),
      });
    const box = [
      { x: 200_000, y: 0 },
      { x: 208_000, y: 0 },
      { x: 208_000, y: 6000 },
      { x: 200_000, y: 6000 },
    ];
    await edit([
      strip('Obvod radon', [
        [0, 0, 8000, 0],
        [8000, 0, 8000, 6000],
        [8000, 6000, 0, 6000],
        [0, 6000, 0, 0],
      ]),
      strip('Střed radon', [[4000, 0, 4000, 6000]]),
      command('foundation.set', {
        outline: { kind: 'own', polygons: [box] },
        slab: { thicknessMm: 150, overhangMm: 0, concrete: '', mesh: '', meshLayers: 1 },
        layers: [{ name: 'Štěrk', thicknessMm: 200 }],
      }),
      command('radon.save', { mode: 'passive', layer: 'Štěrk' }),
    ]);
    session.approve(pending!);
    const read = () => call('service_check', { view: 'radon' }) as Promise<Record<string, never>>;
    const before = await read();
    expect(before['regions']).toMatchObject([{ areaM2: 20.16 }, { areaM2: 20.16 }]);
    expect(JSON.stringify(before['items'])).toContain('není potvrzená jako pole');
    await edit(
      (before['regions'] as unknown as { at: object }[]).map((x) =>
        command('radon.saveField', { at: x.at }),
      ),
    );
    session.approve(pending!);
    const after = await read();
    expect(after).toMatchObject({
      ...{ connected: 0, total: 2, proof: { effect: 'unverified' } },
      fields: [{ state: 'empty' }, { state: 'empty' }],
    });
    expect(after['note']).toContain('není posouzení koncentrace');
    await edit([
      command('radon.saveRecord', {
        ...{ kind: 'measurement', date: '2026-10-01', person: 'Měřič', value: 90, unit: 'Bq/m³' },
      }),
    ]);
    session.approve(pending!);
    await edit([command('radon.save', { mode: 'active' })]);
    session.approve(pending!);
    expect(await read()).toMatchObject({
      proof: { effect: 'recheck' },
      records: [{ state: 'changed' }],
    });
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
  });

  async function prepareEarthLoop() {
    const floorId = project().floorOrder[0]!;
    const corner = [
      [0, 0],
      [10000, 0],
      [10000, 8000],
      [0, 8000],
    ].map(([x, y]) => ({ x: x! - 40000, y: y! - 40000 }));
    await edit([
      command('foundation.saveStrip', {
        name: 'Zkušební pas',
        widthMm: 500,
        heightMm: 800,
        topMm: -200,
        axes: corner.map((a, i) => ({ floorId, a, b: corner[(i + 1) % 4] })),
      }),
    ]);
    session.approve(pending!);
    const { stripPaths } = (await call('earthing_check', {
      strips: { from: 'axis', aboveMm: 100 },
    })) as { stripPaths: { floorId: string; points: { zMm: number }[]; closed: boolean }[] };
    expect(stripPaths).toHaveLength(1);
    expect(stripPaths[0]!.closed).toBe(true);
    const material = 'FeZn 30 × 4';
    await edit([
      command('route.addPath', {
        ...stripPaths[0]!,
        laying: 'floorConduit',
        zMm: stripPaths[0]!.points[0]!.zMm,
        pipe: { discipline: 'earthing', medium: 'electrode', material },
      }),
      command('earthing.saveDetail', {
        name: 'Podélný',
        kinds: ['splice'],
        clamp: { name: 'SR 02', code: '', count: 2, packSize: null },
        protection: { kind: 'none' },
        materials: [material],
        environments: ['concrete', 'soil', 'air'],
        asDefault: true,
      }),
    ]);
    session.approve(pending!);
    type Net = { items: { nodeId: string }[]; closed: boolean };
    const check = async (view: string) => (await call('earthing_check', { view })) as Net;
    const bends = await check('bends');
    expect(bends.closed).toBe(true);
    expect(bends.items).toHaveLength(4);
    expect((await check('joints')).items).toEqual([]);
    await edit([command('earthing.setJoint', { nodeId: bends.items[0]!.nodeId, split: true })]);
    session.approve(pending!);
    expect((await check('joints')).items).toMatchObject([
      { kind: 'splice', detail: { name: 'Podélný' }, own: false },
    ]);
    expect((await check('purchase')).items).toMatchObject([{ name: 'SR 02', qty: 2, joints: 1 }]);

    return { material, bends, check };
  }

  it('čtyři svorky na spoji a vývodu, změna kóty a schválené vrácení', async () => {
    const { material, bends, check } = await prepareEarthLoop();
    const nodeId = bends.items[0]!.nodeId;
    const edge = Object.values(project().routeEdges).find(
      (e) =>
        project().routes[e.routeId]!.discipline === 'earthing' && e.a !== nodeId && e.b !== nodeId,
    )!;
    const a = project().routeNodes[edge.a]!;
    const b = project().routeNodes[edge.b]!;
    await edit([
      command('earthing.saveDetail', {
        id: project().earthwork!.details[0]!.id,
        kinds: ['splice', 'tee'],
        asDefault: true,
        lapMm: 200,
        axesMm: [50, 150],
        clamp: { name: 'SR 02', code: '', count: 2, packSize: null, lengthMm: 40 },
      }),
      command('earthing.saveRule', {
        name: 'Projektové zadání',
        joints: ['splice', 'teeStrip', 'teeWire'],
        value: 2,
      }),
      command('earthing.addLead', {
        edgeId: edge.id,
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
        endZMm: 300,
        purpose: 'spare',
        parts: [{ material, finish: 'bare', toZMm: null }],
      }),
    ]);
    session.approve(pending!);
    const read = async () =>
      (await call('earthing_check', { view: 'clamps' })) as {
        items: { kind: string; bodies: { mark: string }[]; dims: { id: string; mm: number }[] }[];
      };
    const before = await read();
    expect(before.items).toHaveLength(2);
    expect(before.items.map((x) => x.kind).sort()).toEqual(['splice', 'tee']);
    for (const j of before.items)
      expect(j).toMatchObject({
        norm: 'unverified',
        clamps: { fitted: 2 },
        rules: expect.arrayContaining(['Projekt požaduje 2 ks · zakresleno 2 ks · splněno']),
      });
    expect(new Set(before.items.flatMap((j) => j.bodies.map((x) => x.mark))).size).toBe(4);
    const buy = await check('purchase');
    expect(buy.items).toMatchObject([{ name: 'SR 02', qty: 4, joints: 2 }]);
    const rules = await check('rules');
    expect(rules.items).toMatchObject([{ origin: 'project' }]);
    const splice = (data: typeof before) => data.items.find((j) => j.kind === 'splice')!;
    expect(splice(before).dims).toContainEqual({ id: 'lap', mm: 200 });
    const { proposalId } = await edit([command('earthing.setClamps', { nodeId, lapMm: 160 })]);
    session.approve(pending!);
    const after = await read();
    expect(splice(after).dims).toContainEqual({ id: 'lap', mm: 160 });
    expect(splice(after)).toMatchObject({ issues: ['clampOut'], norm: 'unverified' });
    expect(after.items.find((j) => j.kind === 'tee')).toEqual(
      before.items.find((j) => j.kind === 'tee'),
    );
    await call('undo_proposal', { proposalId });
    expect(await read()).toEqual(after);
    session.approve(pending!);
    expect(await read()).toEqual(before);
    expect(await check('purchase')).toEqual(buy);
    expect(await check('rules')).toEqual(rules);
  });

  it('zemnič podle pasů a spoje: cesta z kontroly, provedení, výjimka a nákup bez okna', async () => {
    const { material, bends, check } = await prepareEarthLoop();
    // dvě svorky v přesahu 200 mm, posun mimo přesah a požadavek projektu
    const { id: detailId } = project().earthwork!.details[0]!;
    const { nodeId } = bends.items[0]!;
    await edit([
      command('earthing.saveDetail', {
        id: detailId,
        lapMm: 200,
        axesMm: [50, 150],
        clamp: { name: 'SR 02', code: '', count: 2, packSize: null, lengthMm: 40 },
      }),
      command('earthing.saveRule', { name: 'Dvě svorky', joints: ['splice'], value: 2 }),
    ]);
    session.approve(pending!);
    const clamps = async () =>
      ((await call('earthing_check', { view: 'clamps', nodeId })) as { items: object[] }).items[0]!;
    expect(await clamps()).toMatchObject({
      ...{ mark: 'U1', norm: 'unverified', issues: [] },
      clamps: { fitted: 2, fits: true, gaps: [{ axisMm: 100, freeMm: 60 }] },
      bodies: [
        { mark: 'U1-A', startMm: 30 },
        { mark: 'U1-B', endMm: 30 },
      ],
      rules: ['Projekt požaduje 2 ks · zakresleno 2 ks · splněno', 'Normový požadavek neověřen'],
    });
    await edit([command('earthing.setClamps', { nodeId, lapMm: 160, fitted: { A: false } })]);
    session.approve(pending!);
    expect(await clamps()).toMatchObject({
      issues: ['clampMissing', 'clampOut', 'ruleUnder'],
      facts: ['1 ze 2 svorek, chybí A', 'Svorka B vyčnívá za konec přesahu o 10 mm'],
    });
    const found = (await call('earthing_check', {})) as { items: { code: string }[] };
    expect(found.items.map((x) => x.code)).toEqual(
      expect.arrayContaining(['clampCount', 'clampFit']),
    );
    expect(await call('earthing_check', { view: 'rules' })).toMatchObject({
      items: [{ origin: 'project', gaps: [] }],
      matrix: expect.arrayContaining([expect.objectContaining({ joint: 'splice' })]),
    });
    await edit([command('earthing.setClamps', { nodeId, reset: true })]);
    session.approve(pending!);
    expect(project().earthwork!.joints[nodeId as Id]!.clamps).toBeUndefined();

    // dělení 36 m smyčky s jedním zamčeným spojem na role po 20 m
    await edit([
      command('earthing.saveDetail', { id: detailId, lapMm: 200 }),
      command('earthing.saveStock', {
        material,
        items: [{ name: '', kind: 'pack', mm: 20_000, count: null, priceCzk: null, on: true }],
      }),
    ]);
    session.approve(pending!);
    const plan = (await call('earthing_check', { layCut: material })) as {
      variants: { joints: object[]; goals: string[]; proven: string }[];
    };
    expect(plan.variants[0]).toMatchObject({ proven: 'all' });
    const { joints, goals } = plan.variants[0]!;
    await edit([command('earthing.applyCut', { material, joints, goal: goals[0] })]);
    session.approve(pending!);
    expect((await check('cut')).items).toMatchObject([
      { totals: { pieces: 2, joints: 2, bought: 2, boughtMm: 40_000 }, issues: [] },
    ]);

    const edge = Object.values(project().routeEdges).find(
      (e) => project().routes[e.routeId]!.discipline === 'earthing',
    )!;
    const { x, y } = project().routeNodes[edge.a]!;
    await edit([
      command('earthing.addLead', {
        edgeId: edge.id,
        x,
        y,
        endZMm: 300,
        purpose: 'spare',
        parts: [{ material: 'CYA 25', finish: 'insulated', toZMm: null }],
      }),
    ]);
    session.approve(pending!);
    expect((await check('leads')).items).toMatchObject([
      { lead: { name: 'V01' }, heightMm: 300, sections: [{ finish: 'insulated' }] },
    ]);
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
  });

  it('uzemnění: vodiče, tyč, přípojnice a podklady, schválení, výkaz, .edc, vrácení, zastarání a zámek', async () => {
    const floorId = project().floorOrder[0]!;
    const wire = (medium: string, zMm: number, points: object[]) =>
      command('route.addPath', {
        floorId,
        points,
        laying: 'floorConduit',
        zMm,
        pipe: { discipline: 'earthing', medium, material: 'FeZn 30 × 4' },
      });
    // ve volném prostoru vedle domu, ať vodiče nejdou stěnami
    const at = (dx: number) => ({ x: -20000 + dx, y: -20000 });
    const inputs = { lps: true, minDowns: 2, maxOhm: 10, limitsSource: 'projektant' };
    const before = project();
    await edit([
      wire('electrode', -800, [at(0), at(5000)]),
      wire('airTermination', 3000, [at(0), at(5000)]),
      command('unit.save', { floorId, ...at(5000), kind: 'earthRod', name: '' }),
      command('project.setEarthing', { earthing: inputs }),
    ]);
    expect(project()).toBe(before);
    session.approve(pending!);
    const node = (zMm: number) => ({
      nodeId: Object.values(project().routeNodes).find((n) => n.x === -20000 && n.zMm === zMm)!.id,
    });
    await edit([
      wire('downConductor', 0, [node(-800), node(3000)]),
      command('unit.save', { floorId, ...at(0), kind: 'testJoint', name: '' }),
    ]);
    session.approve(pending!);

    type Answer = { items: Record<string, unknown>[]; gaps: string[] };
    const check = async (view?: string) =>
      (await call('earthing_check', { ...(view && { view }), limit: 200 })) as Answer;
    expect((await check('downs')).items).toEqual([
      expect.objectContaining({ lengthM: 3.8, air: true, earth: true, joint: true, nextM: null }),
    ]);
    const { items, gaps } = await check();
    const codes = items.map((x) => x['code']);
    expect(codes).toContain('downsFew');
    expect(codes).not.toContain('rodOpen');
    expect(gaps).toEqual(['lpsSource', 'maxSpacingM', 'measuredOhm']);
    expect(await check('inputs')).toEqual({ earthing: inputs, earthwork: null });
    const metres = (await check('quantities')).items.filter((x) => x['item'] === 'pipe');
    expect(metres.map((x) => [x['medium'], x['qty']])).toEqual(
      expect.arrayContaining([
        ['electrode', 5],
        ['airTermination', 5],
        ['downConductor', 3.8],
      ]),
    );
    const bom = projectBom(project(), DEFAULT_CATALOG_CZ, cableTable(project(), routing()));
    expect(bom.lines.filter((l) => !isBomKey(l.key))).toEqual([]);
    expect(loadEdc(saveEdc(project())).project).toEqual(project());

    store().undo();
    expect((await check('downs')).items).toEqual([]);
    store().redo();
    const change = command('project.setEarthing', { earthing: { lps: false } });
    await edit([change]);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect(project().earthing).toEqual(inputs);
    const joint = Object.values(project().units).find((u) => u.kind === 'testJoint')!;
    const state = project();
    store().replace({
      ...state,
      units: { ...state.units, [joint.id]: { ...joint, locked: true } },
    });
    await expect(edit([command('unit.remove', { id: joint.id })])).rejects.toThrow(/[Zz]amčen/);
  });

  it('IFC: export, změna z jiného programu, převzetí, .edc, vrácení, zastarání a zámek', async () => {
    const content = writeIfc(project(), '2026-01-01T00:00:00').text;
    type Check = {
      changes: { table: string; id: Id; state: string }[];
      lost: unknown[];
      command?: { type: string; payload: unknown };
    };
    const check = async (input: object) => (await call('ifc_check', input)) as Check;
    expect(await check({ content })).toMatchObject({ changes: [], missing: [], lost: [] });

    // druhé podlaží posunuté o 150 mm
    const floorId = project().floorOrder[1]!;
    const { elevationMm } = project().floors[floorId]!;
    const changed = content.replace(
      new RegExp(`(IFCBUILDINGSTOREY\\('${idToGuid(floorId).replaceAll('$', '\\$')}'.*,)[^,]+\\);`),
      (_, head: string) => `${head}${elevationMm + 150}.);`,
    );
    const found = await check({ content: changed, all: true });
    expect(found.changes).toEqual([expect.objectContaining({ id: floorId, state: 'changed' })]);
    const change = command(found.command!.type, found.command!.payload as object);
    const before = project();
    await edit([change]);
    expect(project()).toBe(before);
    session.approve(pending!);
    expect(project().floors[floorId]!.elevationMm).toBe(elevationMm + 150);
    expect(project().walls).toEqual(before.walls);
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
    store().undo();
    expect(project().floors[floorId]!.elevationMm).toBe(elevationMm);

    await edit([change]);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect(project().floors[floorId]!.elevationMm).toBe(elevationMm);
    const state = project();
    store().replace({
      ...state,
      floors: { ...state.floors, [floorId]: { ...state.floors[floorId]!, locked: true } },
    });
    expect((await check({ content: changed, all: true })).command).toBeUndefined();
    await expect(edit([change])).rejects.toThrow(/[Zz]amčen/);
  });

  it('zabezpečení: návrh, schválení, .edc, vrácení, zastarání a zámek', async () => {
    const floorId = reference.floorOrder[0]!;
    const place = (catalogCode: string, x: number) => {
      const id = ids.next();
      store().dispatch(
        placeDevice({
          id,
          floorId,
          catalogCode,
          placement: { kind: 'free', x, y: 500, rotationDeg: 0 },
          mounting: 'wall',
          heightMm: 300,
        }),
      );
      return id;
    };
    const [ust, pir, keypad] = [
      place('GEN-EZS-UST', 500),
      place('GEN-EZS-PIR', 1500),
      place('GEN-EZS-KL', 2500),
    ];
    type System = {
      units: { id: Id; usedInputs: number }[];
      unlinked: Id[];
      withoutUnit: Id[];
      items: { id: Id; deviceId: Id; issues: string[] }[];
    };
    const system = async () => (await call('alarm_system', { offset: 0, limit: 50 })) as System;
    expect(await system()).toMatchObject({ withoutUnit: [ust], units: [] });
    await expect(call('preview_alarm', {})).rejects.toThrow('Chybí ústředna');
    const made = await edit([
      command('alarmUnit.set', { deviceId: ust, label: 'EZS1', inputs: 8 }, '$u'),
    ]);
    session.approve(pending!);
    const unit = made.impact.ids['$u']!;
    const before = project();

    const plan = (await call('preview_alarm', {})) as { proposalId: string };
    expect(project()).toBe(before);
    const stale = pending!;
    session.approve(stale);
    const wired = project();
    expect(Object.values(wired.alarmLinks).map((l) => [l.deviceId, l.connection])).toEqual([
      [pir, 'input'],
      [keypad, 'bus'],
    ]);
    expect(await system()).toMatchObject({ units: [{ usedInputs: 1 }], unlinked: [] });
    expect(loadEdc(saveEdc(wired)).project).toEqual(wired);
    const cables = cableTable(wired, routing()).rows.filter((c) => c.kind === 'alarm');
    expect(cables.map((c) => c.id).sort()).toEqual(['EZS1.01', 'EZS Klávesnice EZS'].sort());
    const check = (await call('alarm_check', {})) as {
      supplies: { battery: { status: string; missing: string[] } }[];
      openings: { cover: string }[];
    };
    expect(check.supplies[0]!.battery).toMatchObject({ status: 'unknown' });
    expect(check.supplies[0]!.battery.missing).toHaveLength(3);
    expect(check.openings).toEqual(alarmOpenings(wired, routing().itemOf));
    await call('undo_proposal', { proposalId: plan.proposalId });
    session.approve(pending!);
    expect(project()).toEqual(before);

    await call('preview_alarm', { deviceIds: [pir] });
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect(project().alarmLinks).toEqual({});

    store().replace({
      ...wired,
      alarmUnits: { [unit]: { ...wired.alarmUnits[unit]!, locked: true } },
    });
    const [zone] = Object.values(wired.alarmZones);
    await expect(
      edit([command('alarmZone.set', { id: zone!.id, type: 'delayed' })]),
    ).rejects.toThrow('Zamčená jednotka EZS');
  });

  it('odhad pokrytí Wi-Fi nic neukládá a materiál stěn mění výsledek', async () => {
    setup();
    const start = project();
    const floorId = reference.floorOrder[0]!;
    type Cover = {
      aps: { state: string }[];
      rooms: { coveredPct: number | null; weakestDbm: number | null }[];
      assumptions: { walls: Record<string, { material: string }> };
    };
    const cover = async (args: object = {}) =>
      (await call('wifi_coverage', { floorId, ...args })) as Cover;
    const brick = await cover();
    expect(brick.aps.some((a) => a.state === 'ok')).toBe(true);
    expect(brick.rooms.length).toBeGreaterThan(0);
    const concrete = await cover({
      walls: { exterior: 'concrete', loadBearing: 'concrete', partition: 'concrete' },
    });
    expect(concrete.assumptions.walls['partition']!.material).toBe('concrete');
    const sum = (c: Cover) => c.rooms.reduce((n, r) => n + (r.weakestDbm ?? 0), 0);
    expect(sum(concrete)).toBeLessThan(sum(brick));
    await expect(cover({ floorId: 'x' })).rejects.toThrow('Neznámé podlaží');
    expect(project()).toBe(start);
  });

  it('kontrola racku, patch list a výstupy bez DOM', async () => {
    const m = setup();
    const start = project();
    const check = async () =>
      (await call('rack_check', { rackId: m.r1 })) as {
        depth: { status: string };
        heat: { status: string; missing: string[] };
      }[];
    expect((await check())[0]!.depth.status).toBe('unknown');
    const list = (await call('patch_list', { offset: 0, limit: 10, rackId: m.r1 })) as {
      items: { port: string; deviceId: Id; switchPort: string }[];
    };
    expect(list.items).toMatchObject([{ deviceId: m.ap }]);
    expect(list.items[0]!.port).toMatch(/^DX1\/.*\.01$/);
    await expect(call('rack_check', { rackId: 'x' })).rejects.toThrow('Neznámý rack');
    await expect(call('patch_list', { offset: 0, limit: 5, rackId: 'x' })).rejects.toThrow(
      'Neznámý rack',
    );
    const svg = async (args: object) =>
      (await content('export_document', { format: 'svg', ...args })).resource!.text!;
    expect(await svg({ document: 'rackDocs', rackId: m.r1 })).toContain(list.items[0]!.port);
    const floorId = reference.floorOrder[0]!;
    const plan = await svg({ document: 'floor', floorId, trade: 'lowVoltage' });
    expect(plan).toContain('slaboproud');
    expect(plan).toContain(list.items[0]!.port);
    await expect(svg({ document: 'rackDocs', rackId: 'x' })).rejects.toThrow('Neznámý rack');
    await expect(svg({ document: 'panelDocs', trade: 'lowVoltage' })).rejects.toThrow('nepatří');
    expect(project()).toBe(start);

    const ops = [command('rack.update', { id: m.r1, depthMm: 100, maxHeatW: 10 })];
    const next = await edit(ops);
    expect(project()).toBe(start);
    session.approve(pending!);
    expect((await check())[0]).toMatchObject({
      depth: { status: 'over' },
      heat: { status: 'over' },
    });
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
    const net = (await call('validate_network', { offset: 0, limit: 100 })) as {
      summary: Record<string, number>;
    };
    expect(net.summary).toMatchObject({ rackDepth: 1, rackHeat: 1 });
    await call('undo_proposal', { proposalId: next.proposalId });
    session.approve(pending!);
    expect(project()).toEqual(start);

    await edit(ops);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect(project().racks[m.r1]!.maxHeatW).toBeUndefined();
    store().replace({
      ...start,
      racks: { ...start.racks, [m.r1]: { ...start.racks[m.r1]!, locked: true } },
    });
    await expect(edit(ops)).rejects.toThrow('Zamčená');
  });

  it('konflikt 2,5Gb AP, schválení, výkaz, .edc, vrácení, zastarání a zámek', async () => {
    const m = setup();
    const start = project();
    const issues = (await call('validate_network', { offset: 0, limit: 100 })) as {
      summary: Record<string, number>;
    };
    expect(issues.summary).toMatchObject({ slowSwitchPort: 1, networkSplit: 3 });

    const fiber = {
      a: { rackDeviceId: m.s1, port: 25 },
      b: { rackDeviceId: m.s2, port: 25 },
      medium: 'fiber',
      lengthM: 15,
    };
    const next = await link(fiber);
    expect(project()).toBe(start);
    session.approve(pending!);
    const net = await topology();
    expect(net.links).toMatchObject([{ speedMbps: 10000, issues: [] }]);
    expect(net.nodes.filter((n) => !n.connected)).toHaveLength(3);
    expect(net.nodes.flatMap((n) => n.ends)[0]!.issues[0]).toMatchObject({
      code: 'slowSwitchPort',
    });
    expect(loadEdc(saveEdc(project())).project).toEqual(project());
    expect(await call('network_bom')).toMatchObject({
      rackLinks: [{ medium: 'fiber', lengthM: 15, modules: ['SFP+', 'SFP+'] }],
    });

    await call('undo_proposal', { proposalId: next.proposalId });
    session.approve(pending!);
    expect(project().rackLinks).toEqual({});

    await link(fiber);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Ručně' }));
    session.approve(old);
    expect(project().rackLinks).toEqual({});

    await expect(
      link({
        a: { rackDeviceId: m.s1, port: 24 },
        b: { rackDeviceId: m.s2, port: 25 },
        medium: 'dac',
      }),
    ).rejects.toThrow('RJ45');
    store().dispatch(updateRackDevice({ id: m.s2, locked: true }));
    await expect(link(fiber)).rejects.toThrow('zamčený');
  });
});

it('základy bez GUI – společný řez, průběh zemniče a vrácení návrhu', async () => {
  const floorId = project().floorOrder[0]!;
  const before = project();
  const query = { installations: true, probe: { x: -19500, y: -19980, toleranceMm: 25 } };
  await edit([
    command('foundation.set', { layers: [{ name: 'Podsyp', thicknessMm: 150 }] }),
    command('route.addPath', {
      floorId,
      points: [
        { x: -20000, y: -20000 },
        { x: -19000, y: -20000 },
      ],
      laying: 'floorConduit',
      zMm: -800,
      pipe: { discipline: 'earthing', medium: 'electrode', material: 'FeZn' },
    }),
  ]);
  expect(project()).toBe(before);
  expect(pending).toBeTruthy();
  session.approve(pending!);
  const saved = project();
  const result = await call('foundation_check', query);
  expect(result.levels.slice(-4).map((l: { kind: string }) => l.kind)).toEqual([
    'slab',
    'layers',
    'services',
    'strips',
  ]);
  expect(result.probe.routes).toMatchObject([{ distanceMm: 20 }]);
  expect(result.installations).toContainEqual(
    expect.objectContaining({
      medium: 'electrode',
      a: expect.objectContaining({ zMm: project().floors[floorId]!.elevationMm - 800 }),
    }),
  );
  const [edge] = result.probe.routes;
  expect((await call('foundation_check', { ...query, trace: edge.edgeId })).trace).toMatchObject({
    origin: { x: query.probe.x, y: query.probe.y },
    steps: [{ edgeId: edge.edgeId, link: 'start', fallPct: 0, levels: ['services'] }],
    near: [],
  });
  const cut = await call('space_check', {
    section: {
      projectCoordinates: true,
      from: { x: -20500, y: -20000 },
      to: { x: -18500, y: -20000 },
    },
  });
  expect(Array.isArray(cut.section)).toBe(true);
  expect(
    (await call('foundation_check', { probe: { ...query.probe, toleranceMm: 10 } })).probe.routes,
  ).toEqual([]);
  expect(project()).toBe(saved);
  expect(loadEdc(saveEdc(saved)).project.foundation).toEqual(saved.foundation);
  store().undo();
  expect(project()).toEqual(before);
});

it('skladby bez GUI – uložení, přiřazení zateplení, podlaha a vrácení', async () => {
  const before = project();
  const first = (await call('construction_check')).targets;
  const group = first.walls[0] as { ids: Id[]; thicknessMm: number };
  const floorId = before.floorOrder[0]!;
  await edit([
    command('construction.save', {
      id: 'dek-1',
      name: 'Zateplení (smyšlené)',
      kind: 'wall',
      source: { name: 'Zkušební knihovna', url: 'https://example.com/1', date: '2027-01-02' },
      layers: [
        { name: 'Lepicí tmel', thicknessMm: 5, lambda: 0.8 },
        { name: 'Deska EPS', thicknessMm: 150, lambda: 0.04 },
        { name: 'Kotvy', thicknessMm: 0, look: 'metal' },
      ],
    }),
    command('construction.save', {
      id: 'podlaha',
      name: 'Podlaha',
      kind: 'floor',
      layers: [{ name: 'Dlažba', thicknessMm: 10 }],
    }),
    command('construction.assign', {
      constructionId: 'dek-1',
      target: { kind: 'walls', ids: group.ids, role: 'outside' },
      resize: true,
    }),
    command('construction.assign', {
      constructionId: 'podlaha',
      target: { kind: 'floors', ids: [floorId], surface: 'floor' },
    }),
  ]);
  expect(project()).toBe(before);
  session.approve(pending!);
  const saved = project();
  const { constructions, outdatedWalls } = await call('construction_check');
  expect(outdatedWalls).toEqual([]);
  expect(constructions).toMatchObject([
    { id: 'dek-1', thicknessMm: 155, missingLambda: [], use: { walls: group.ids } },
    { id: 'podlaha', u: null, missingLambda: ['Dlažba'], use: { floors: [floorId] } },
  ]);
  // 1 / (0,13 + 0,005/0,8 + 0,15/0,04 + 0,04)
  expect(constructions[0].u).toBeCloseTo(0.2547, 3);
  expect(constructions[0].layers[1].look).toBe('insulation');
  expect(saved.walls[group.ids[0]!]!.layers.at(-1)).toEqual({
    material: 'Deska EPS',
    thicknessMm: 150,
  });
  expect(loadEdc(saveEdc(saved)).project.constructions).toEqual(saved.constructions);
  store().undo();
  expect(project()).toEqual(before);
});
