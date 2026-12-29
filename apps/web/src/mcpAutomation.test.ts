import 'fake-indexeddb/auto';
import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type Id,
  type Project,
  addFloor,
  connectionOfDevice,
  createProject,
  createSeededIdGenerator,
  execute,
  renameProject,
} from '@ed/core';
import {
  addPanelDevice,
  connectDevice,
  createPanel,
  planStripSwap,
  proposeRoutes,
  setAutoRoute,
  planBulk,
  proposeWiring,
} from '@ed/electrical';
import { addRoutePath, addWalls, placeDevice, setDeviceFlags, updateDevice } from '@ed/geometry';
import { addRackDevice, createRack } from '@ed/lowvoltage';
import { loadBuiltinProfile } from '@ed/rules';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Proposal } from './mcpData';
import { type McpSession, createMcpSession } from './mcpSession';
import { useProjectStore } from './store';

const routing = {
  profile: loadBuiltinProfile('CZ-2026-12'),
  itemOf: (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null,
};
const store = () => useProjectStore.getState();
const project = () => store().project;

let ids: ReturnType<typeof createSeededIdGenerator>;
let p: Project;
let session: McpSession | undefined;
let pending: Proposal | null;
const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
function place(catalogCode: string, x: number, y: number): Id {
  const id = ids.next();
  run(
    placeDevice({
      id,
      floorId: p.floorOrder[0]!,
      catalogCode,
      placement: { kind: 'free', x, y, rotationDeg: 0 },
      mounting: 'wall',
      heightMm: 300,
    }),
  );
  return id;
}
const breaker = (panelId: Id, label: string) => {
  const id = ids.next();
  run(addPanelDevice({ id, panelId, kind: 'breaker', label }));
  return id;
};
const link = (deviceId: Id, panelDeviceId: Id, channel = 1, more?: number[]) =>
  run(
    connectDevice({
      deviceId,
      to: { kind: 'panelDevice', panelDeviceId, channel, ...(more ? { more } : {}) },
    }),
  );
const connectionOf = (id: Id) => connectionOfDevice(project(), id);

async function call(name: string, args: object = {}) {
  const raw = await session!.handle(JSON.stringify({ key: 'k', name, args, guiScope: false }));
  const { result } = JSON.parse(raw!) as {
    result: { isError?: boolean; content: { text: string }[] };
  };
  const text = result.content[0]!.text;
  if (result.isError) throw Error(text);
  return JSON.parse(text) as { proposalId: string; status: string };
}
/** Vloží rozpracovaný projekt do aplikace a otevře relaci. */
function start() {
  session?.dispose();
  store().replace(p);
  pending = null;
  session = createMcpSession({
    routing: () => routing,
    catalog: () => DEFAULT_CATALOG_CZ,
    trades: null,
    gui: null,
    onPending: (next) => (pending = next),
    onMessage: () => {},
    openDialog: () => {},
    closeDialog: () => {},
    onProjectClosed: () => {},
  });
}

let panelId: Id;
let sockets: Id[];
beforeEach(() => {
  ids = createSeededIdGenerator(90);
  p = createProject({ name: 'Automatika' }, ids);
  run(addFloor({ name: '1.NP' }));
  run(
    addWalls({
      floorId: p.floorOrder[0]!,
      points: [
        { x: 0, y: 0 },
        { x: 8000, y: 0 },
        { x: 8000, y: 6000 },
        { x: 0, y: 6000 },
      ],
      closed: true,
      thicknessMm: 200,
    }),
  );
  panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: place('GEN-RZV', 500, 500), label: 'RP' }));
  sockets = [
    place('GEN-ZAS-1', 7000, 500),
    place('GEN-ZAS-1', 7000, 5000),
    place('GEN-ZAS-1', 1000, 5000),
  ];
});
afterEach(() => session?.dispose());

function rackSwitch() {
  const rackId = ids.next();
  run(createRack({ id: rackId, deviceId: place('GEN-DR', 4000, 500), label: 'DR', heightU: 12 }));
  const id = ids.next();
  run(addRackDevice({ id, rackId, kind: 'switch', ports: 24 }));
  return id;
}

/** Ruční a zamčené zapojení a trasa, které automatika nesmí změnit. */
function manualWork() {
  const fa = breaker(panelId, 'FA1');
  link(sockets[0]!, fa);
  run(setDeviceFlags({ id: sockets[0]!, locked: true }));
  run(
    addRoutePath({
      floorId: p.floorOrder[0]!,
      laying: 'floorConduit',
      zMm: -50,
      points: [
        { x: 500, y: 1000 },
        { x: 7000, y: 1000 },
      ],
    }),
  );
}
function strips(second = 'GEN-LED24-CCT') {
  const act = ids.next();
  run(
    addPanelDevice({
      id: act,
      panelId,
      kind: 'knxActuator',
      label: 'AK1',
      channelType: 'ledCv',
      channels: 4,
    }),
  );
  const a = place('GEN-LED24-CCT', 2000, 2000);
  const b = place(second, 3000, 2000);
  for (const id of [a, b]) run(updateDevice({ id, lightGroupId: a }));
  link(a, act, 1, [2]);
  return { a, b, act };
}

describe('společné chování automatických návrhů', () => {
  const cases: [string, () => object][] = [
    ['preview_circuits', () => ({})],
    ['preview_route_network', () => ({})],
    [
      'preview_strip_swap',
      () => ({ deviceId: strips().a, catalogCode: 'GEN-LED24-1', scope: 'light' }),
    ],
    ['preview_replace_product', () => ({ id: sockets[1], code: 'GEN-ZAS-2' })],
    [
      'preview_bulk_edit',
      () => ({ deviceIds: sockets, set: { heightMm: 450, cableEntry: 'ceilingConduit' } }),
    ],
    ['preview_replace_product', () => ({ id: breaker(panelId, 'FA9'), code: 'OEZ-41640' })],
    ['preview_replace_product', () => ({ id: rackSwitch(), code: 'USW-Pro-Max-24-PoE' })],
  ];
  it.each(cases)('%s čeká na schválení a vrátí se jedním krokem', async (name, args) => {
    const input = args();
    start();
    const before = project();
    const { proposalId } = await call(name, input);
    expect(project()).toBe(before);
    expect(await call('proposal_status', { proposalId })).toMatchObject({ status: 'pending' });
    session!.approve(pending!);
    expect(project()).not.toEqual(before);
    expect(await call('proposal_status', { proposalId })).toMatchObject({ status: 'applied' });
    store().undo();
    expect(project()).toEqual(before);
  });
  it.each(cases)('%s odmítne schválit zastaralý návrh', async (name, args) => {
    const input = args();
    start();
    const { proposalId } = await call(name, input);
    const old = pending!;
    store().dispatch(renameProject({ name: 'Jinak' }));
    const changed = project();
    session!.approve(old);
    expect(project()).toBe(changed);
    expect(await call('proposal_status', { proposalId })).toMatchObject({ status: 'stale' });
  });
});

describe('preview_circuits', () => {
  it('zapojí totéž co panel návrhu a nechá ruční zapojení', async () => {
    manualWork();
    start();
    const before = project();
    const plan = proposeWiring(before, { ...routing, ids: createSeededIdGenerator(1) });
    await call('preview_circuits');
    expect(pending!.commands.map((c) => c.type)).toEqual(plan.commands.map((c) => c.type));
    expect(pending!.lines.length).toBe(plan.changes.length + plan.warnings.length);
    expect(pending!.lines.join('\n')).not.toMatch(/proposal\.|\{\{|undefined/);
    session!.approve(pending!);
    expect(connectionOf(sockets[0]!)).toEqual(connectionOfDevice(before, sockets[0]!));
    for (const id of sockets.slice(1)) expect(connectionOf(id)?.origin).toBe('auto');
  });
  it('s deviceIds zapojí jen vyjmenované prvky', async () => {
    start();
    await call('preview_circuits', { deviceIds: [sockets[1]] });
    session!.approve(pending!);
    expect(sockets.map((id) => !!connectionOf(id))).toEqual([false, true, false]);
  });
  it('hotové zapojení a neznámý prvek skončí srozumitelnou chybou', async () => {
    start();
    await expect(call('preview_circuits', { deviceIds: ['neni'] })).rejects.toThrow(
      'Neznámý prvek neni',
    );
    await call('preview_circuits');
    session!.approve(pending!);
    await expect(call('preview_circuits')).rejects.toThrow('Návrh nic nemění');
  });
});

describe('preview_route_network', () => {
  it('ruční pořadí mění jen ve vybraném obvodu po schválení a vrací jedním krokem', async () => {
    const fa = breaker(panelId, 'FA1');
    const [far, middle, near] = sockets as [Id, Id, Id];
    link(middle, fa);
    run(connectDevice({ deviceId: far, to: { kind: 'device', deviceId: middle } }));
    run(connectDevice({ deviceId: near, to: { kind: 'device', deviceId: far } }));
    run(setAutoRoute({ topology: 'chain' }));
    start();
    const before = project();
    await expect(call('preview_route_network', { manualSocketCircuit: 'RP/FA2' })).rejects.toThrow(
      /RP\/FA2/,
    );
    await call('preview_route_network', { manualSocketCircuit: 'RP/FA1' });
    expect(project()).toBe(before);
    expect(pending!.manualCommands?.length).toBeGreaterThan(0);
    session!.approve(pending!);
    expect(store().commandError).toBeFalsy();
    expect(connectionOf(middle)?.to.kind).toBe('device');
    for (const id of sockets) expect(connectionOf(id)?.origin).toBe('manual');
    store().undo();
    expect(project()).toEqual(before);
  });
  it('zamčená zásuvka zablokuje změnu pořadí celé ruční větve', async () => {
    link(sockets[0]!, breaker(panelId, 'FA1'));
    run(connectDevice({ deviceId: sockets[1]!, to: { kind: 'device', deviceId: sockets[0]! } }));
    run(setDeviceFlags({ id: sockets[1]!, locked: true }));
    run(setAutoRoute({ topology: 'chain' }));
    start();
    await expect(call('preview_route_network', { manualSocketCircuit: 'RP/FA1' })).rejects.toThrow(
      /RP\/FA1/,
    );
    expect(pending).toBeNull();
  });

  it('nakreslí stejnou síť jako panel tras a nechá ruční úseky i zapojení', async () => {
    manualWork();
    start();
    const before = project();
    const plan = proposeRoutes(before, { ...routing, ids: createSeededIdGenerator(1) });
    await call('preview_route_network');
    expect(pending!.commands.map((c) => c.type)).toEqual(plan.commands.map((c) => c.type));
    expect(pending!.lines.join('\n')).not.toMatch(/autoRoute\.|\{\{|undefined/);
    expect(pending!.lines.join('\n')).toMatch(/Kabely celkem: .* → .* m[^]*Dotčené kabely: [1-9]/);
    session!.approve(pending!);
    const after = project();
    expect(Object.keys(after.routeEdges).length).toBeGreaterThan(
      Object.keys(before.routeEdges).length,
    );
    for (const [id, edge] of Object.entries(before.routeEdges))
      expect(after.routeEdges[id as Id]).toEqual(edge);
    expect(connectionOf(sockets[0]!)).toEqual(connectionOfDevice(before, sockets[0]!));
  });
  it('bez rozvaděče vysvětlí, proč návrh nevznikl', async () => {
    p = createProject({ name: 'Prázdný' }, ids);
    run(addFloor({ name: '1.NP' }));
    place('GEN-ZAS-1', 100, 100);
    start();
    await expect(call('preview_route_network')).rejects.toThrow(/nic nemění.*rozvaděč/);
  });
});

describe('preview_strip_swap', () => {
  const to = 'GEN-LED24-1';
  const codes = (...list: Id[]) => list.map((id) => project().devices[id]!.catalogCode);

  it('vymění celé světlo jako editor a vypíše dopad', async () => {
    const { a, b } = strips();
    start();
    const plan = planStripSwap(project(), routing.itemOf, [a, b], to);
    await call('preview_strip_swap', { deviceId: a, catalogCode: to });
    expect(pending!.commands).toEqual(plan.commands);
    expect(pending!.lines.join('\n')).not.toMatch(/led\.swap|\{\{|undefined/);
    session!.approve(pending!);
    expect(codes(a, b)).toEqual([to, to]);
    expect(connectionOf(a)).toBeTruthy();
  });
  it('dodrží rozsah a zamčené sousedy vynechá', async () => {
    const { a, b } = strips();
    const other = place('GEN-LED24-CCT', 5000, 2000);
    run(setDeviceFlags({ id: b, locked: true }));
    start();
    await call('preview_strip_swap', { deviceId: a, catalogCode: to, scope: 'type' });
    session!.approve(pending!);
    expect(codes(a, b, other)).toEqual([to, 'GEN-LED24-CCT', to]);
    store().undo();
    await call('preview_strip_swap', { deviceId: other, catalogCode: to, scope: 'one' });
    session!.approve(pending!);
    expect(codes(a, b, other)).toEqual(['GEN-LED24-CCT', 'GEN-LED24-CCT', to]);
  });
  it('odpojení uvede předem s důvodem', async () => {
    const { a, b, act } = strips();
    link(b, act, 3, [4]);
    start();
    // čtyřbarevný pásek se vedle druhého na čtyři kanály nevejde
    await call('preview_strip_swap', { deviceId: a, catalogCode: 'GEN-LED24-RGBW', scope: 'one' });
    expect(pending!.lines[0]).toMatch(/^Výměnou se odpojí: .+: .+/);
    session!.approve(pending!);
    expect([!!connectionOf(a), !!connectionOf(b)]).toEqual([false, true]);
  });
  it('odmítne zamčený pásek, jiný prvek, jiný druh položky i stejný typ', async () => {
    const { a, b } = strips();
    run(setDeviceFlags({ id: b, locked: true }));
    start();
    const swap = (deviceId: Id, catalogCode: string) =>
      call('preview_strip_swap', { deviceId, catalogCode });
    await expect(swap(b, to)).rejects.toThrow('Zamčeno');
    await expect(swap(sockets[0]!, to)).rejects.toThrow('Neznámý LED pásek');
    await expect(swap(a, 'GEN-ZAS-1')).rejects.toThrow('Neznámý typ LED pásku');
    await expect(swap(a, 'GEN-LED24-CCT')).rejects.toThrow('už tento typ má');
    expect(pending).toBeNull();
  });
});

describe('preview_replace_product', () => {
  it('řekne, proč výrobek použít nejde, a projekt nezmění', async () => {
    const { a, act } = strips();
    const sw = rackSwitch();
    start();
    const before = project();
    for (const [id, code, why] of [
      [sockets[0]!, 'GEN-SP-1', 'jiné použití'],
      [sockets[0]!, null, 'list_catalog'],
      [a, 'GEN-LED24-1', 'preview_strip_swap'],
      [act, 'OEZ-41640', 'neodpovídající'],
      [sw, 'NENI', 'Neznámý'],
      ['x', 'GEN-ZAS-2', 'Neznámý'],
    ] as const) {
      await expect(call('preview_replace_product', { id, code })).rejects.toThrow(why);
    }
    expect(project()).toBe(before);
  });
});

describe('preview_bulk_edit', () => {
  it('dá stejnou dávku jako editor a odmítne ji celou i se všemi důvody', async () => {
    run(updateDevice({ id: sockets[0]!, socketLoad: 'pc', heightMm: 700 }));
    run(setDeviceFlags({ id: sockets[2]!, locked: true }));
    start();
    const copyFrom = { deviceId: sockets[0], fields: ['heightMm', 'socketLoad'] };
    await expect(call('preview_bulk_edit', { deviceIds: sockets, copyFrom })).rejects.toThrow(
      'Prvek je zamčený.',
    );
    expect(pending).toBeNull();
    const deviceIds = [sockets[1]!];
    await call('preview_bulk_edit', { deviceIds, copyFrom });
    expect(pending!.commands).toEqual(
      planBulk(project(), routing.itemOf, deviceIds, { heightMm: 700, socketLoad: 'pc' }).commands,
    );
    expect(pending!.lines.join()).toContain('300 mm → 700 mm');
  });
  it('chybné zadání', async () => {
    start();
    const deviceIds = sockets;
    for (const [args, why] of [
      [{ deviceIds: ['neni'], set: { heightMm: 1 } }, 'Neznámý prvek'],
      [{ deviceIds }, 'Zadejte set'],
      [{ deviceIds, set: { heightMm: 300 } }, 'už odpovídá'],
      [{ deviceIds, set: { label: 'X' } }, 'label'],
      [{ deviceIds, copyFrom: { deviceId: sockets[0], fields: ['light'] } }, 'Vlastní svícení'],
    ] as const)
      await expect(call('preview_bulk_edit', args)).rejects.toThrow(why);
  });
});
