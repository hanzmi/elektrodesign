import { runFeature } from './mcpHandlers';
import { describe, it, expect } from 'vitest';
import { History, createProject, createSeededIdGenerator, type Id } from '@ed/core';
import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import { setDeviceFlags } from '@ed/geometry';
import { loadBuiltinProfile } from '@ed/rules';
import { editProposal, prepareProposal, replay, undoProposal } from './mcpEdit';
const opts = {
  profile: loadBuiltinProfile('CZ-2026-12'),
  itemOf: (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null,
};
const create = (entity: string, tempId: string, data: object) => ({
  action: 'create',
  entity,
  tempId,
  data,
});
const floor = create('floor', '$f', { name: 'Garáž' });
const wall = create('wall', '$w', {
  floorId: '$f',
  points: [
    { x: 0, y: 0 },
    { x: 5000, y: 0 },
  ],
  thicknessMm: 300,
});
const at = (offsetMm: number) => ({ kind: 'wall', wallId: '$w', side: 'right', offsetMm });
const socket = create('device', '$s', {
  catalogCode: 'GEN-ZAS-1',
  floorId: '$f',
  placement: at(300),
});
function setup() {
  const initial = createProject({ name: 'Test' }, createSeededIdGenerator(7));
  const history = new History(initial);
  const run = (operations: object[]) => {
    const preview = editProposal(history.state, { operations }, opts);
    const after = history.executeBatch(preview.commands, replay(preview.generated!), 'MCP');
    const info = preview.impact as { ids: Record<string, Id>; deleted: object[] };
    return { ...info, after, proposalId: preview.proposalId, before: preview.project };
  };
  return { initial, history, run };
}
describe('MCP bez DOM', () => {
  it('generované identifikátory odpovídají historii, rámeček a kopie trasy jdou vrátit', () => {
    const { run, initial, history } = setup();
    const result = run([
      floor,
      wall,
      socket,
      { action: 'copy', entity: 'device', id: '$s', tempId: '$s2', data: { placement: at(371) } },
      create('assembly', '$a', {
        deviceIds: ['$s', '$s2'],
        orientation: 'horizontal',
        pitchMm: 71,
      }),
      { action: 'copy', entity: 'assembly', id: '$a', tempId: '$b', data: { placement: at(2000) } },
      create('route', '$r', {
        floorId: '$f',
        laying: 'floorConduit',
        zMm: -50,
        points: [
          { x: 100, y: 100 },
          { x: 500, y: 100 },
          { x: 500, y: 900 },
        ],
      }),
      { action: 'copy', entity: 'route', id: '$r', tempId: '$r2', data: { dxMm: 10, dyMm: 0 } },
      { action: 'update', entity: 'route', id: '$r2', data: { label: 'Kopie' } },
    ]);
    expect(result.after.routes[result.ids['$r2']!]!.label).toBe('Kopie');
    expect(result.after.assemblies[result.ids['$b']!]!.members).toHaveLength(2);
    expect(
      undoProposal(history.state, { proposalId: result.proposalId }, result, opts).undoOf,
    ).toBe(result.proposalId);
    expect(history.undo()).toEqual(initial);
    expect(() =>
      undoProposal(history.state, { proposalId: result.proposalId }, result, opts),
    ).toThrow('Zastaralý');
  });
  it('typ zatížení zásuvky: zápis, kopie prvku i rámečku, neznámý typ odmítne', () => {
    const { run, history, initial } = setup();
    const { after, ids } = run([
      floor,
      wall,
      socket,
      { action: 'update', entity: 'device', id: '$s', data: { socketLoad: 'media' } },
      { action: 'copy', entity: 'device', id: '$s', tempId: '$s2', data: { placement: at(371) } },
      create('assembly', '$a', {
        deviceIds: ['$s', '$s2'],
        orientation: 'horizontal',
        pitchMm: 71,
      }),
      { action: 'copy', entity: 'assembly', id: '$a', tempId: '$b', data: { placement: at(2000) } },
    ]);
    expect(Object.values(after.devices).map((d) => d.socketLoad)).toEqual(Array(4).fill('media'));
    expect(() =>
      run([{ action: 'update', entity: 'device', id: ids['$s'], data: { socketLoad: 'x' } }]),
    ).toThrow();
    expect(history.undo()).toEqual(initial);
  });
  it('odmítne nepřímou změnu zamčeného prvku i s předchozí platnou operací', () => {
    const { run, history } = setup();
    const { ids } = run([floor, wall, socket]);
    history.execute(setDeviceFlags({ id: ids['$s']!, locked: true }), {
      actor: 'user',
      ids: createSeededIdGenerator(8),
    });
    const before = history.state;
    expect(() =>
      run([
        { action: 'update', entity: 'floor', id: ids['$f'], data: { name: 'X' } },
        { action: 'delete', entity: 'floor', id: ids['$f'] },
      ]),
    ).toThrow(/Operace 2.*Zamčen/);
    expect(history.state).toBe(before);
    expect(() =>
      run([{ action: 'move', entity: 'wall', id: ids['$w'], data: { offsetMm: 100 } }]),
    ).toThrow(/zamčen/);
  });
  it('uvádí kaskádu a nepovolí libovolnou změnu modelu', () => {
    const { run, history } = setup();
    const { ids } = run([floor, wall, socket]);
    expect(() =>
      run([{ action: 'update', entity: 'device', id: ids['$s'], data: { locked: false } }]),
    ).toThrow('locked');
    expect(() => run([socket])).toThrow('Neznámý dočasný');
    expect(() => run([floor, floor])).toThrow('Dočasné ID');
    run([floor]);
    const result = run([{ action: 'delete', entity: 'floor', id: ids['$f'] }]);
    expect(result.deleted).toContainEqual({ entity: 'devices', id: ids['$s'] });
    expect(history.undo().devices[ids['$s']!]).toBeDefined();
  });
});

it('garáž bez prohlížeče – okno, přívod, obvod, KNX a návrat jedním krokem', () => {
  const { run, history } = setup();
  const free = (x: number, y: number) => ({ kind: 'free', x, y, rotationDeg: 0 });
  const panel = (name: string, x: number) => [
    create('device', '$d' + name, {
      floorId: '$f',
      placement: free(x, 300),
      catalogCode: 'GEN-RZV',
    }),
    create('panel', '$' + name, { label: name, deviceId: '$d' + name }),
  ];
  const base = run([
    floor,
    wall,
    create('opening', '$o', { wallId: '$w', offsetMm: 2000, widthMm: 1000, kind: 'window' }),
    create('device', '$contact', {
      catalogCode: 'GEN-OKNO-KONTAKT',
      floorId: '$f',
      placement: { kind: 'opening', openingId: '$o', side: 'right', alongMm: 0 },
    }),
    ...panel('RP', 500),
    ...panel('R2', 4500),
  ]);
  const ids = base.ids,
    floorId = ids['$f'],
    wallId = ids['$w'];
  const change = run([
    {
      action: 'move',
      entity: 'device',
      id: ids['$contact'],
      data: { placement: { ...at(3000), wallId } },
    },
    create('panelDevice', '$fuse', { panelId: ids['$RP'], kind: 'breaker', label: 'FA01' }),
    {
      action: 'update',
      entity: 'panel',
      id: ids['$R2'],
      data: { label: 'RG', feedDeviceId: '$fuse' },
    },
    create('device', '$lamp', {
      floorId,
      catalogCode: 'GEN-SV-STROP',
      placement: free(2000, 2000),
    }),
    create('device', '$knx', {
      floorId,
      catalogCode: 'GEN-KNX-TL6',
      placement: { ...at(3500), wallId },
    }),
    create('device', '$socket', {
      floorId,
      catalogCode: 'GEN-ZAS-1',
      placement: { ...at(4100), wallId },
    }),
    create('panelDevice', '$fa', { panelId: ids['$R2'], kind: 'breaker', label: 'FA02' }),
    create('connection', '$wire', {
      deviceId: '$socket',
      to: { kind: 'panelDevice', panelDeviceId: '$fa', channel: 1 },
    }),
    create('circuit', '$phase', { panelDeviceId: '$fa', phase: 'L2' }),
    create('cable', '$cable', { deviceId: '$socket', kind: 'power', cableType: 'CYKY-J 3×2,5' }),
    create('busLine', '$line', { area: 1, line: 1, panelId: ids['$R2'] }),
    create('busMember', '$member', {
      lineId: '$line',
      index: 10,
      member: { kind: 'device', deviceId: '$knx' },
    }),
    create('controlLink', '$link', {
      controllerId: '$knx',
      target: { kind: 'device', deviceId: '$lamp' },
      function: 'switch',
      binding: { key: 1, long: false, action: 'toggle' },
    }),
    create('groupAddress', '$ga', {
      target: { kind: 'device', deviceId: '$lamp' },
      function: 'switch',
      address: '1/1/1',
    }),
  ]);
  expect(change.after.panels[ids['$R2']!]).toMatchObject({ label: 'RG', fedFrom: ids['$RP'] });
  expect(change.after.devices[ids['$contact']!]!.placement).toMatchObject({ offsetMm: 3000 });
  expect(change.after.circuits[change.ids['$phase']!]!.phase).toBe('L2');
  expect(change.after.groupAddresses[change.ids['$ga']!]!.address).toBe('1/1/1');
  expect(undoProposal(history.state, { proposalId: change.proposalId }, change, opts).undoOf).toBe(
    change.proposalId,
  );
  expect(history.undo()).toEqual(base.after);
});

it('nabízí registrované příkazy přes návrh a odmítá obcházení oprávnění', () => {
  const { run, initial } = setup();
  const cmd = (type: string, payload: unknown) => ({
    action: 'update',
    entity: 'command',
    data: { type, payload },
  });
  expect(runFeature('list_editor_commands', initial, opts.itemOf, {})).toContainEqual(
    expect.objectContaining({ type: 'project.rename' }),
  );
  expect(run([cmd('project.rename', { name: 'Chata' })]).after.name).toBe('Chata');
  expect(() => run([cmd('project.rename', { name: 'X', locked: false })])).toThrow();
  expect(() => run([cmd('device.setFlags', { locked: false })])).toThrow(/Nepovolený/);
});
it('počítá CCT bez DOM, sdílí jas a respektuje schválení skupiny', () => {
  const { run, history } = setup();
  const strip = (y: number) => ({
    floorId: '$f',
    placement: { kind: 'free', x: 500, y, rotationDeg: 0 },
    catalogCode: 'GEN-LED24-CCT',
    led: { wattsPerM: 10, lengthM: 2, colorWattsPerM: [4, 6] },
    light: { watts: 10, lumens: 1000, beamDeg: 120, warmShare: 0.4 },
  });
  const { ids, after } = run([
    floor,
    create('room', '$r', {
      floorId: '$f',
      boundary: {
        kind: 'manual',
        polygon: [
          { x: 0, y: 0 },
          { x: 4000, y: 0 },
          { x: 4000, y: 3000 },
          { x: 0, y: 3000 },
        ],
      },
    }),
    create('device', '$a', strip(1000)),
    create('device', '$b', strip(2000)),
  ]);
  const a = ids['$a']!,
    b = ids['$b']!;
  const proposal = runFeature('preview_light_group', after, opts.itemOf, { deviceIds: [a, b] });
  expect(after.devices[a]!.lightGroupId).toBeFalsy();
  expect(Object.values(after.connections)).toHaveLength(0);
  run(proposal.operations);
  expect(Object.values(history.state.connections)).toMatchObject([
    { deviceId: b, to: { kind: 'device', deviceId: a } },
  ]);
  const calc = (settings: object[]) =>
    runFeature('simulate_lighting', history.state, opts.itemOf, { roomId: ids['$r'], settings });
  expect(calc([])).toMatchObject({ watts: 40, averageLux: expect.any(Number) });
  // společné světlo zapojené za sebou, přívod ke zdroji zatím chybí
  expect(calc([])).toMatchObject({
    stripGroups: [
      {
        state: 'none',
        others: [],
        overlaps: [],
        feeds: [
          { id: a, behind: null, to: null },
          { id: b, behind: a, to: null },
        ],
      },
    ],
  });
  expect(calc([{ deviceId: a, levelPct: 50, coolPct: 0 }])).toMatchObject({ watts: 14 });
  expect(() => calc([{ deviceId: a, levelPct: 101 }])).toThrow();
  expect(() =>
    calc([
      { deviceId: a, levelPct: 10 },
      { deviceId: b, levelPct: 20 },
    ]),
  ).toThrow(/Rozporné/);
});

it('publikuje schémata všech 128 projektových příkazů včetně racků', () => {
  const { initial } = setup();
  const commands = runFeature('list_editor_commands', initial, opts.itemOf, { schemas: true }) as {
    type: string;
    inputSchema: object;
  }[];
  expect(commands.map((c) => c.type)).toContain('rack.create');
  expect(commands.length).toBeGreaterThanOrEqual(128);
  expect(commands.every((c) => c.inputSchema)).toBe(true);
  expect(commands.map((c) => c.type)).not.toContain('test.wipeFloors');
});
it('návrh změny vybavení a oddělené oprávnění deníku', () => {
  const { run } = setup();
  const cmd = (type: string, payload: object) => ({
    action: 'update',
    entity: 'command',
    data: { type, payload },
  });
  const { after } = run([
    floor,
    cmd('equipment.save', {
      floorId: '$f',
      kind: 'table',
      x: 10,
      y: 15,
      widthMm: 800,
      heightMm: 700,
    }),
  ]);
  expect(Object.values(after.equipment)).toHaveLength(1);
  const args = {
    operations: [
      cmd('project.saveDiaryEntry', {
        date: '2026-04-04',
        work: 'Omítky',
        crew: '',
        weather: '',
        photos: [],
        invoiceIds: [],
      }),
    ],
  };
  expect(() => editProposal(after, args, opts)).toThrow(/souhlas/);
  expect(editProposal(after, args, opts, true).commands).toHaveLength(1);
  expect(() =>
    runFeature('read_project_section', after, opts.itemOf, { section: 'diary' }),
  ).toThrow();
  expect(() => run([cmd('floor.setFlags', { id: after.floorOrder[0], locked: false })])).toThrow();
});
it('vrací plán zdiva, bilanci a export ETS bez otevření editoru', () => {
  const { run } = setup();
  const { after, ids } = run([floor, wall]);
  const plan = runFeature('masonry_plan', after, opts.itemOf, { wallId: ids['$w'], row: 1 }) as {
    pieces: { row: number }[];
  };
  expect(plan.pieces.length).toBeGreaterThan(0);
  expect(plan.pieces.every((v) => v.row === 1)).toBe(true);
  expect(runFeature('export_ets', after, opts.itemOf, { format: 'csv' })).toMatchObject({
    content: expect.stringContaining('Address'),
  });
  expect(runFeature('power_report', after, opts.itemOf, {})).toHaveProperty('dc');
});

it('ukládá přes MCP vlastní CCT se dvěma kanály a oddělí metry a ceny podle typu', async () => {
  const { initial, run, history } = setup();
  const { projectCatalogItems, billOfMaterials } = await import('@ed/electrical');
  const data = {
    name: 'Zádveří',
    voltage: 24,
    priceCzk: 150,
    profile: { watts: 6, lumens: 600, cool: { watts: 8, lumens: 900 } },
  };
  for (const priceCzk of [150, 200]) {
    const proposal = runFeature('preview_strip_type', history.state, opts.itemOf, {
      ...data,
      priceCzk,
    });
    run(proposal.operations);
  }
  expect(initial.catalogItems).toHaveLength(0);
  const map = projectCatalogItems(history.state, DEFAULT_CATALOG_CZ);
  const ops = history.state.catalogItems.map(({ code }, i) =>
    create('device', '$d' + i, {
      floorId: '$f',
      catalogCode: code,
      placement: { kind: 'free', x: 200 + i * 200, y: 100, rotationDeg: 0 },
      led: { lengthM: 2 + i, wattsPerM: null },
    }),
  );
  const preview = editProposal(
    history.state,
    { operations: [floor, ...ops] },
    { ...opts, itemOf: (code) => map.get(code) ?? null },
  );
  const after = history.executeBatch(preview.commands, replay(preview.generated!), 'MCP');
  expect(Object.values(after.devices)[0]).toMatchObject({
    light: { lumens: 1500, warmShare: 0.4, watts: 14 },
    led: { colorWattsPerM: [6, 8] },
  });
  expect(
    billOfMaterials(after, DEFAULT_CATALOG_CZ)
      .devices.map((d) => d.lengthM! * d.item!.priceCzk!)
      .sort(),
  ).toEqual([300, 600]);
});

it('MCP síť – dvojzásuvka, kamera a TV se připojí až po schválení, porty jsou od 1', () => {
  const { run, history } = setup();
  const placed = run([
    floor,
    ...['GEN-DR', 'GEN-DZ-2', 'GEN-KAM', 'GEN-TV'].map((catalogCode, i) =>
      create('device', '$d' + i, {
        floorId: '$f',
        catalogCode,
        placement: { kind: 'free', x: 200 + i * 800, y: 400, rotationDeg: 0 },
      }),
    ),
  ]);
  const proposal = () => runFeature('preview_cabling', history.state, opts.itemOf, {});
  expect(proposal).toThrow(/noRack/);
  const cmd = (type: string, payload: object) => ({
    action: 'update',
    entity: 'command',
    data: { type, payload },
  });
  const { after: before } = run([
    cmd('rack.create', { deviceId: placed.ids['$d0'], label: 'DR1', heightU: 12 }),
    cmd('lowVoltage.settings', { dataCableType: 'CAT6A', coaxCableType: 'RG6' }),
  ]);
  expect(runFeature('validate_network', before, opts.itemOf, {}, opts)).toMatchObject({
    summary: { missingRackLink: 4 },
  });
  const preview = prepareProposal(proposal(), opts);
  expect(Object.keys(before.portLinks)).toHaveLength(0);
  const p = history.executeBatch(
    preview.commands,
    replay(preview.generated!, preview.automation),
    'auto',
  );
  expect(Object.values(p.portLinks)).toHaveLength(4);
  expect(Object.values(p.portLinks).every((l) => l.origin === 'auto' && !l.locked)).toBe(true);
  expect(runFeature('list_racks', p, opts.itemOf, {})).toMatchObject({ items: [{ freeU: 9 }] });
  const deviceId = placed.ids['$d1']!;
  expect(runFeature('list_network', p, opts.itemOf, { deviceId }, opts)).toMatchObject({
    total: 2,
    items: [
      { port: 1, rackPort: 1, switchPort: 1, cable: { type: 'CAT6A' } },
      { port: 2, rackPort: 2 },
    ],
  });
  expect(runFeature('network_bom', p, opts.itemOf, {}, opts)).toMatchObject({
    dataPorts: 3,
    coaxPorts: 1,
    patchCords: 3,
  });
  expect(runFeature('poe_report', p, opts.itemOf, {})).toMatchObject([
    { devices: 1, poe: true, remainingW: null },
  ]);
  const l = Object.values(p.portLinks).find((l) => l.deviceId === deviceId && l.port === 0)!;
  expect(
    runFeature('list_ports', p, opts.itemOf, {
      rackDeviceId: l.switchDeviceId,
      freeOnly: true,
      limit: 1,
    }),
  ).toMatchObject({ total: 5, items: [{ port: 4 }] });
  expect(
    undoProposal(
      p,
      { proposalId: preview.proposalId },
      { before, after: p, proposalId: preview.proposalId },
      opts,
    ).undoOf,
  ).toBe(preview.proposalId);
  const link = (port: number, rackPort: number) =>
    runFeature('preview_port_link', p, opts.itemOf, {
      deviceId,
      kind: 'data',
      port,
      rackDeviceId: l.rackDeviceId,
      rackPort,
      switchDeviceId: l.switchDeviceId,
      switchPort: 4,
    });
  expect(() => link(0, 4)).toThrow();
  expect(() => link(3, 4)).toThrow(/nemá port/);
  expect(() => run(link(1, 2).operations)).toThrow(/obsazen/);
  const manual = run(link(1, 4).operations);
  expect(manual.after.portLinks[l.id]).toMatchObject({ rackPort: 3, switchPort: 3, locked: true });
  expect(() => run(link(1, 5).operations)).toThrow(/Zamčen/);
  expect(undoProposal(manual.after, { proposalId: manual.proposalId }, manual, opts).undoOf).toBe(
    manual.proposalId,
  );
});

it('MCP rozměry racku a parametry portů přežijí načtení projektu', async () => {
  const { run, history } = setup();
  const { ids } = run([
    floor,
    create('device', '$rack', {
      floorId: '$f',
      catalogCode: 'GEN-DR',
      placement: { kind: 'free', x: 200, y: 400, rotationDeg: 0 },
    }),
  ]);
  const cmd = (type: string, payload: object) => ({
    action: 'update',
    entity: 'command',
    data: { type, payload },
  });
  const r = run([cmd('rack.create', { deviceId: ids['$rack'], label: 'R1', heightU: 12 })]);
  const rackId = Object.values(r.after.racks)[0]!.id;
  run(
    runFeature('preview_rack_size', history.state, opts.itemOf, {
      rackId,
      widthMm: 600,
      depthMm: 800,
      heightU: 24,
    }).operations,
  );
  run([cmd('rackDevice.add', { rackId, kind: 'switch', ports: 24, positionU: 14, poe: true })]);
  const switchDeviceId = Object.values(history.state.rackDevices)[0]!.id;
  run(
    runFeature('preview_switch_port', history.state, opts.itemOf, {
      switchDeviceId,
      port: 24,
      speedMbps: 10000,
      sfp: true,
    }).operations,
  );
  const { parseProject } = await import('@ed/io');
  const p = parseProject(JSON.parse(JSON.stringify(history.state)));
  expect(p.racks[rackId]).toMatchObject({ heightU: 24, widthMm: 600, depthMm: 800 });
  expect(runFeature('list_ports', p, opts.itemOf, { offset: 22 })).toMatchObject({
    items: [
      { port: 23, poe: true, sfp: false },
      { port: 24, poe: false, sfp: true, speedMbps: 10000 },
    ],
  });
  expect(() =>
    run(runFeature('preview_rack_size', p, opts.itemOf, { rackId, heightU: 12 }).operations),
  ).toThrow(/14 U/);
});
it('MCP přidá model UniFi s porty, vlastní kameru a prvky do výkresu', async () => {
  const { run, history } = setup();
  const { ids } = run([
    floor,
    wall,
    create('device', '$rack', { floorId: '$f', catalogCode: 'GEN-DR', placement: at(300) }),
  ]);
  const rackId = Object.values(
    run([
      {
        action: 'update',
        entity: 'command',
        data: {
          type: 'rack.create',
          payload: { deviceId: ids['$rack'], label: 'R1', heightU: 12 },
        },
      },
    ]).after.racks,
  )[0]!.id;
  const { after } = run(
    runFeature('preview_add_switch', history.state, opts.itemOf, {
      rackId,
      modelCode: 'USW-Pro-Max-24-PoE',
    }).operations,
  );
  const sw = Object.values(after.rackDevices)[0]!;
  expect(sw.poeBudgetW).toBe(400);
  expect(sw.portSettings?.[16]).toMatchObject({ speedMbps: 2500, poe: true });
  expect(sw.portSettings?.[24]).toMatchObject({ speedMbps: 10000, poe: false, sfp: true });
  const over = run(
    runFeature('preview_switch_port', history.state, opts.itemOf, {
      switchDeviceId: sw.id,
      port: 1,
      speedMbps: 2500,
    }).operations,
  ).after;
  expect(runFeature('list_ports', over, opts.itemOf, { limit: 1 })).toMatchObject({
    items: [
      { speedMbps: 2500, capability: { speedMbps: 1000, poe: true }, overCapability: ['speed'] },
    ],
  });
  expect(runFeature('list_racks', over, opts.itemOf, {})).toMatchObject({
    items: [{ freeU: 11, longestFreeU: 11, free: [{ from: 2, to: 12 }] }],
  });
  const add = () =>
    runFeature('preview_catalog_items', history.state, opts.itemOf, {
      items: [{ baseCode: 'GEN-KAM', code: 'TEST-CAM', name: 'Kamera', poeW: 7 }],
    }).operations;
  run(add());
  expect(add).toThrow(/TEST-CAM/);
  const { projectCatalogItems } = await import('@ed/electrical');
  const map = projectCatalogItems(history.state, DEFAULT_CATALOG_CZ);
  expect(map.get('TEST-CAM')?.lowVoltage?.poeW).toBe(7);
  expect(map.get('U7-Pro')?.lowVoltage?.poeW).toBe(21);
  const routing = { ...opts, itemOf: (code: string) => map.get(code) ?? null };
  const devices = ['TEST-CAM', 'U7-Pro'].map((catalogCode, i) => ({
    catalogCode,
    floorId: ids['$f'],
    placement: { kind: 'free', x: 1000 + i * 500, y: 300 },
  }));
  const proposal = editProposal(
    history.state,
    runFeature('preview_add_devices', history.state, routing.itemOf, { devices }),
    routing,
  );
  expect(Object.keys(history.state.devices)).toHaveLength(1);
  const p = history.executeBatch(proposal.commands, replay(proposal.generated!), 'MCP');
  expect(Object.keys(p.devices)).toHaveLength(3);
});
it('MCP ukládá více katalogů atomicky a odmítne neplatný port', () => {
  const { history, run } = setup();
  const items = [
    {
      code: 'SW1',
      catalog: 'rack',
      kind: 'switch',
      manufacturer: 'Test',
      heightU: 1,
      ports: 1,
      portSettings: [{ port: 1, poe: false, sfp: true, speedMbps: 10000 }],
    },
    { code: 'C1', catalog: 'cable', type: 'data', name: 'Test Cat6' },
    { code: 'B1', catalog: 'block', name: 'Blok', length: 600, height: 250, depth: 300 },
    {
      code: 'F1',
      catalog: 'series',
      name: 'Test',
      manufacturer: 'Test',
      framePitchMm: 72,
      maxFrameSlots: 4,
    },
    { code: 'E1', category: 'socket', name: 'Test', mounting: 'wall' },
  ];
  const preview = (rows: object[]) =>
    runFeature('preview_products', history.state, opts.itemOf, { items: rows }).operations;
  expect(() =>
    preview([
      ...items,
      {
        ...items[0],
        code: 'SW2',
        portSettings: [{ port: 1, poe: true, sfp: true, speedMbps: 1000 }],
      },
    ]),
  ).toThrow();
  expect(history.state.catalogItems).toHaveLength(0);
  const { after } = run(preview(items));
  expect(after.catalogItems).toHaveLength(5);
  expect(runFeature('list_product_catalogs', after, opts.itemOf, {})).toMatchObject({
    cables: { data: expect.arrayContaining(['Test Cat6']) },
    blocks: expect.arrayContaining([expect.objectContaining({ code: 'B1' })]),
    series: expect.arrayContaining([expect.objectContaining({ framePitchMm: 72 })]),
  });
  expect(runFeature('list_rack_models', after, opts.itemOf, {})).toContainEqual(
    expect.objectContaining({ code: 'SW1' }),
  );
  expect(() => preview(items)).toThrow(/SW1/);
});
it('Společný katalog – sedm skupin, přístroj DIN a přenos cen přes .edc', async () => {
  const { history, run } = setup();
  const { ids } = run([
    floor,
    wall,
    create('device', '$box', { floorId: '$f', placement: at(300), catalogCode: 'GEN-RZV' }),
    create('panel', '$p', { label: 'RP', deviceId: '$box' }),
  ]);
  const items = [
    {
      code: 'DIN1',
      catalog: 'din',
      kind: 'breaker',
      name: 'Jistič',
      parameters: { ratedCurrentA: 16, poles: 1, characteristic: 'B', modules: 1 },
    },
    { code: 'RACK1', catalog: 'rack', kind: 'router', name: 'Směrovač', heightU: 1, ports: 4 },
    { code: 'FRAME1', catalog: 'series', name: 'Bílá', framePitchMm: 71, maxFrameSlots: 4 },
    { code: 'DATA1', catalog: 'cable', name: 'Cat Test', type: 'data', unit: 'm' },
    { code: 'BLOCK1', catalog: 'block', name: 'Tvárnice', height: 250, length: 500, depth: 300 },
    { code: 'ELECTRO1', category: 'socket', name: 'Zásuvka', mounting: 'wall' },
    {
      code: 'LED1',
      category: 'luminaire',
      name: 'Pásek',
      mounting: 'ceiling',
      unit: 'm',
      led: { role: 'strip', voltageV: 24, channels: 1 },
    },
  ].map((v, i) => ({
    ...v,
    manufacturer: 'Příklad',
    orderCode: 'REF-' + i,
    sourceUrl: 'https://example.org',
    datasheetUrl: 'https://example.org/doc',
    priceCzk: 100 + i,
  }));
  const preview = (rows: object[]) =>
    runFeature('preview_products', history.state, opts.itemOf, { items: rows }).operations;
  expect(() => preview([{ ...items[3], unit: 'ks' }])).toThrow();
  expect(() => preview([{ ...items[0], priceCzk: -1 }])).toThrow();
  run(preview(items));
  expect(() => preview(items)).toThrow(/DIN1/);
  const { after } = run(
    runFeature('preview_add_din', history.state, opts.itemOf, {
      panelId: ids['$p'],
      modelCode: 'DIN1',
    }).operations,
  );
  const { loadEdc, saveEdc } = await import('@ed/io');
  const restored = loadEdc(saveEdc(after)).project;
  expect(restored.catalogItems).toEqual(after.catalogItems);
  expect(Object.values(restored.panelDevices)[0]).toMatchObject({
    modelCode: 'DIN1',
    kind: 'breaker',
    ratedCurrentA: 16,
    modules: 1,
    characteristic: 'B',
  });
  const { projectCatalogItems } = await import('@ed/electrical');
  const map = projectCatalogItems(restored, DEFAULT_CATALOG_CZ);
  for (const v of items)
    expect(
      runFeature('list_products', restored, (c) => map.get(c) ?? null, { search: v.orderCode }),
    ).toMatchObject({
      total: 1,
      items: [
        {
          code: v.code,
          manufacturer: v.manufacturer,
          sourceUrl: v.sourceUrl,
          datasheetUrl: v.datasheetUrl,
          priceCzk: v.priceCzk,
          unit: v.unit ?? 'ks',
        },
      ],
    });
});

it('cenu řádku společného výkazu lze přes MCP navrhnout, schválit a vrátit', () => {
  const { run } = setup();
  const key = 'masonry:' + JSON.stringify(['Test', 500, 250, 200]);
  const price = (k: string) => ({
    action: 'update',
    entity: 'command',
    data: { type: 'project.materialPrice', payload: { key: k, price: 55 } },
  });
  const { before, after, proposalId } = run([price(key)]);
  expect(before.materialPricesCzk).toBeUndefined();
  expect(after.materialPricesCzk).toEqual({ [key]: 55 });
  expect(undoProposal(after, { proposalId }, { before, after, proposalId }, opts).undoOf).toBe(
    proposalId,
  );
  expect(() => run([price('neznámé:1')])).toThrow('Neplatná cena');
});

it('find_objects najde obvod i místnost bez diakritiky a deník neprozradí', () => {
  const { history, run } = setup();
  const { ids } = run([
    floor,
    wall,
    create('device', '$box', { floorId: '$f', placement: at(300), catalogCode: 'GEN-RZV' }),
    create('panel', '$p', { label: 'RP', deviceId: '$box' }),
  ]);
  const p = {
    ...history.state,
    diary: [{ work: 'Tajné' }],
  } as unknown as typeof history.state;
  const find = (args: object) => runFeature('find_objects', p, opts.itemOf, args);
  expect(find({ query: 'rp', kinds: ['panel'] })).toMatchObject({
    total: 1,
    items: [{ kind: 'panel', id: ids.$p, label: 'RP' }],
  });
  expect(find({ query: 'tajne' })).toMatchObject({ total: 0, items: [] });
  expect(() => find({ query: ' ' })).toThrow();
});
