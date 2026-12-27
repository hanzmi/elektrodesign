import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import { type Id, renameProject } from '@ed/core';
import { projectCatalogItems } from '@ed/electrical';
import { setDeviceFlags } from '@ed/geometry';
import { loadEdc, saveEdc } from '@ed/io';
import { loadBuiltinProfile } from '@ed/rules';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Proposal } from './mcpData';
import { type McpSession, createMcpSession } from './mcpSession';
import { useProjectStore } from './store';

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
function open() {
  pending = null;
  session = createMcpSession({
    routing,
    catalog: () => DEFAULT_CATALOG_CZ,
    gui: null,
    onPending: (next) => (pending = next),
    onMessage: () => {},
    openDialog: () => {},
    closeDialog: () => {},
    onProjectClosed: () => {},
  });
}
async function call(name: string, args: object = {}) {
  const raw = await session.handle(JSON.stringify({ key: 'k', name, args, guiScope: false }));
  const { result } = JSON.parse(raw!) as {
    result: { isError?: boolean; content: { text: string }[] };
  };
  const text = result.content[0]!.text;
  if (result.isError) throw Error(text);
  return JSON.parse(text);
}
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

beforeEach(() => {
  store().replace(reference);
  open();
});
afterEach(() => session.dispose());

const wall = Object.values(reference.walls)[0]!;
const panelId = Object.keys(reference.panels)[0]!;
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
