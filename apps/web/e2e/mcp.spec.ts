import { test, expect, type Page } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { leaveHome, newProject, openMcp, ribbonTab } from './helpers';

test('Domů – stažený server MCP načte exportovaný projekt', async ({ page }, info) => {
  await newProject(page);
  await openMcp(page);
  const dialog = page.getByRole('dialog', { name: 'Stavonaut MCP' });
  const input = info.outputPath('projekt.edc'),
    script = info.outputPath('server.cjs');
  for (const [button, path] of [
    [dialog.getByRole('button', { name: 'Uložit projekt .edc' }), input],
    [dialog.getByRole('link', { name: 'Stáhnout server MCP' }), script],
  ] as const) {
    const download = page.waitForEvent('download');
    await button.click();
    await (await download).saveAs(path);
  }
  const client = new Client({ name: 'web-test', version: '1' });
  try {
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: [script, input] }),
    );
    expect((await client.callTool({ name: 'project_summary', arguments: {} })).content).toEqual([
      expect.objectContaining({ text: expect.stringContaining('"deviceCount":0') }),
    ]);
  } finally {
    await client.close();
  }
});

import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { useTool, selectMode, toggleProposal, pickItem, clickMm, drawPolyline } from './helpers';
test('Online MCP – změna až po schválení a zrušení odkazu', async ({ page }) => {
  test.skip(!process.env.LIVE_MCP, 'Vyžaduje wrangler dev s Durable Objects');
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4000, 0],
      [4000, 3000],
      [0, 3000],
    ],
    true,
  );
  await useTool(page, 'Místnost');
  await page.getByRole('button', { name: 'Najít všechny místnosti' }).click();
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 300);
  await clickMm(page, 1500, 300);
  await selectMode(page);
  await clickMm(page, 1000, 200);
  await page.keyboard.down('Shift');
  await clickMm(page, 1500, 200);
  await page.keyboard.up('Shift');
  await page.getByTestId('frame-horizontal').click();
  await toggleProposal(page);
  await page.getByTestId('proposal-apply').click();

  await ribbonTab(page, 'Domů');
  await openMcp(page);
  await page.getByText('Vytvořit soukromý odkaz').click();
  const input = page.getByLabel('Adresa serveru MCP');
  await expect(input).toBeVisible({ timeout: 6000 });
  const url = new URL(await input.inputValue());
  const client = new Client({ name: 'online', version: '1' });
  try {
    await client.connect(new StreamableHTTPClientTransport(url));
    const devices = async () =>
      JSON.parse(
        (
          (await client.callTool({ name: 'list_devices', arguments: { search: 'ZAS-1' } }))
            .content as {
            text: string;
          }[]
        )[0]!.text,
      ).devices;
    const d = (await devices())[0];
    expect(d.heightMm).toBe(300);
    expect(d.room.id).toBeTruthy();
    expect(d.assembly.members).toHaveLength(2);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client.callTool({ name, arguments: args });
      const text = (r.content as { text: string }[])[0]!.text;
      if (r.isError) throw Error(text);
      return JSON.parse(text);
    };
    const reader = new Client({ name: 'reader', version: '1' });
    await reader.connect(
      new StreamableHTTPClientTransport(new URL(await page.getByLabel('Pouze čtení').inputValue())),
    );
    expect((await reader.listTools()).tools.map((t) => t.name)).not.toContain('preview_changes');
    await expect(
      reader.callTool({
        name: 'preview_changes',
        arguments: { changes: [{ id: d.id, heightMm: 700 }] },
      }),
    ).rejects.toThrow();
    await reader.close();
    expect((await call('list_circuits', { deviceId: d.id })).total).toBe(1);
    expect((await call('list_cables')).total).toBe(1);
    expect((await call('validate_project')).findings).toBeInstanceOf(Array);
    await expect(
      call('preview_changes', { changes: [{ id: 'nenalezen', heightMm: 400 }] }),
    ).rejects.toThrow('nenalezen: prvek nenalezen');
    await expect(
      call('preview_changes', {
        changes: [
          { id: d.id, heightMm: 500 },
          { id: (await devices())[1].id, heightMm: 600 },
        ],
      }),
    ).rejects.toThrow('rozdílná výška');
    const first = await call('preview_changes', { changes: [{ id: d.id, heightMm: 400 }] });
    expect((await call('withdraw_proposal', { proposalId: first.proposalId })).status).toBe(
      'withdrawn',
    );

    await page.getByRole('button', { name: 'Zavřít', exact: true }).first().click();
    await client.callTool({
      name: 'preview_changes',
      arguments: { changes: [{ id: d.id, heightMm: 700 }] },
    });
    expect((await call('proposal_status')).status).toBe('pending');
    expect((await devices())[0].heightMm).toBe(300);
    await page.getByText('Použít změny').click();
    expect((await call('proposal_status')).status).toBe('applied');
    expect((await devices()).map((d: { heightMm: number }) => d.heightMm)).toEqual([700, 700]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+z');
    expect((await devices()).map((d: { heightMm: number }) => d.heightMm)).toEqual([300, 300]);
    await page.getByText('MCP · Sdílení zapnuto').click();
    expect(
      (await call('list_circuits', { deviceId: d.id })).circuits[0].rooms.length,
    ).toBeGreaterThan(0);
    const breaker = (await call('list_circuits', { deviceId: d.id })).circuits[0].panelDeviceId;
    await call('preview_wiring', {
      changes: [
        { id: d.id, cableType: 'CYKY-J 3×2,5' },
        { id: breaker, ratedCurrentA: 13 },
      ],
    });
    await page.getByText('Použít změny').click();
    expect((await call('list_circuits', { deviceId: d.id })).circuits[0].ratedCurrentA).toBe(13);
    expect((await call('list_cables')).cables[0].cableType).toBe('CYKY-J 3×2,5');
    expect((await call('list_devices', { search: d.id })).devices[0].id).toBe(d.id);
    expect((await call('list_routes')).routes).toEqual([]);
    const c = (await call('list_cables')).cables[0];
    const byId = async () => (await call('list_cables', { cableId: c.id })).cables[0];
    expect((await byId()).status).toBe('noRoute');
    const report = await call('validate_project', { severity: 'error', code: 'noRoute' });
    expect(report.byCode.noRoute).toBeGreaterThan(0);
    expect(report.bySeverity).toEqual({ error: report.total });
    expect(report.findings[0].description).toContain('trasu');
    expect((await call('list_devices', { search: d.id })).devices[0]).toMatchObject({
      name: expect.any(String),
      circuit: c.circuit,
    });
    expect((await call('validate_project')).findings).toContainEqual(
      expect.objectContaining({ code: 'noRoute', cableId: c.id }),
    );
    await call('preview_routing', {
      changes: [{ deviceId: c.deviceId, kind: c.kind, mode: 'direct', entry: 'floorConduit' }],
    });
    expect((await byId()).status).toBe('noRoute');
    await page.getByText('Použít změny').click();
    const routed = await byId();
    expect(routed.status).toBe('free');
    expect(routed.layings).toContain('floorConduit');
    expect(routed.segments).toContainEqual(
      expect.objectContaining({
        laying: 'floorConduit',
        room: expect.objectContaining({ id: d.room.id }),
      }),
    );
    const bom = await call('bill_of_materials');
    expect(bom.items.some((l: { group: string }) => l.group === 'frame')).toBe(true);
    expect(bom.comparison.mismatched).toEqual([]);
    expect((await call('list_knx')).members).toEqual([]);
    expect(typeof (await call('ets_csv')).csv).toBe('string');
    await call('preview_changes', { changes: [{ id: d.id, label: 'TEST' }] });
    await page.getByRole('button', { name: 'Odmítnout', exact: true }).click();
    expect((await call('proposal_status')).status).toBe('rejected');
    await page.getByText('Ukončit sdílení').click();
    await expect
      .poll(
        async () =>
          (
            await fetch(url.href, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
            })
          ).status,
      )
      .toBe(404);
  } finally {
    await client.close();
  }
});

test('Online MCP – samostatný přístup k obrazovce, potvrzení a ovládání výkresu', async ({
  page,
}) => {
  test.skip(!process.env.LIVE_MCP, 'Vyžaduje wrangler dev');
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4000, 0],
      [4000, 3000],
      [0, 3000],
    ],
    true,
  );
  await useTool(page, 'Prvek');
  await ribbonTab(page, 'Domů');
  await openMcp(page);
  await page.getByLabel(/Povolit také ovládání/).check();
  await page.getByText('Vytvořit soukromý odkaz').click();
  const client = new Client({ name: 'gui', version: '1' });
  const basic = new Client({ name: 'basic', version: '1' });
  const input = page.getByLabel(/Webový editor · obrazovka/);
  await expect(input).toBeVisible();
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(await input.inputValue())));
    await basic.connect(
      new StreamableHTTPClientTransport(
        new URL(await page.getByLabel('Adresa serveru MCP').inputValue()),
      ),
    );
    expect((await basic.listTools()).tools.some((t) => t.name.includes('gui'))).toBe(false);
    await expect(basic.callTool({ name: 'gui_state', arguments: {} })).rejects.toThrow();
    const ask = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client.callTool({ name, arguments: args });
      const text = (r.content as { text: string }[])[0]!.text;
      if (r.isError) throw Error(text);
      return JSON.parse(text);
    };
    await expect(ask('gui_state')).rejects.toThrow('soukromé');
    await page
      .getByRole('dialog', { name: 'Stavonaut MCP' })
      .getByRole('button', { name: 'Zavřít' })
      .click();
    await leaveHome(page);
    const img = await client.callTool({ name: 'gui_screenshot', arguments: {} });
    expect((img.content as { type: string }[])[0]!.type).toBe('image');
    const get = async (search: string) => (await ask('gui_state', { search })).controls[0];
    const approve = async () => {
      await page.getByRole('button', { name: 'Použít změny', exact: true }).click();
      await expect.poll(async () => (await ask('proposal_status')).status).toBe('dispatched');
    };
    await page.getByTestId('area-wiring').click();
    // z horní lišty jde otevřít jen to, co neukazuje soukromá data
    const bar = Object.fromEntries(
      (await ask('gui_state')).controls.map((c: { label: string }) => [c.label, c]),
    );
    for (const name of ['Rozpočet', 'Řízení']) {
      expect(bar[name], name).toMatchObject({ disabled: true });
      await expect(ask('preview_gui', { ref: bar[name].ref, action: 'click' })).rejects.toThrow(
        'chráněný',
      );
    }
    for (const name of ['3D', 'Osvětlení', 'Domů'])
      expect(bar[name], name).toMatchObject({ disabled: false });
    await ask('preview_gui', { ref: bar['Osvětlení'].ref, action: 'click' });
    await approve();
    const lighting = page.getByRole('dialog', { name: 'Model osvětlení' });
    await expect(lighting).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(lighting).toBeHidden();
    const stale = await get('drawing');
    const search = await get('catalog-search');
    await ask('preview_gui', { ref: search.ref, action: 'set', value: 'GEN-ZAS-1' });
    await expect(page.getByTestId('catalog-search')).toHaveValue('');
    await approve();
    await expect(page.getByTestId('catalog-search')).toHaveValue('GEN-ZAS-1');
    const item = (await ask('gui_state', { search: 'GEN-ZAS-1' })).controls.find(
      (c: { code: string }) => c.code === 'GEN-ZAS-1',
    );
    await ask('preview_gui', { ref: item.ref, action: 'click' });
    await approve();
    await expect(ask('preview_gui', { ref: stale.ref, action: 'click' })).rejects.toThrow('změnil');
    const drawing = await get('drawing');
    await ask('preview_gui', {
      ref: drawing.ref,
      action: 'click',
      x: +drawing.drawing.ox + 1200 * drawing.drawing.scale,
      y: +drawing.drawing.oy + 300 * drawing.drawing.scale,
    });
    await approve();
    await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 1');
  } finally {
    await basic.close();
    await client.close();
  }
});

test('Online MCP – garáž přes data, atomická dávka a schválené vrácení', async ({ page }) => {
  test.skip(!process.env.LIVE_MCP, 'Vyžaduje živý Worker');
  await newProject(page);
  await openMcp(page);
  await page.getByText('Vytvořit soukromý odkaz').click();
  const input = page.getByLabel('Adresa serveru MCP');
  await expect(input).toBeVisible();
  const client = new Client({ name: 'data', version: '1' });
  const readOnly = new Client({ name: 'reader', version: '1' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(await input.inputValue())));
    await readOnly.connect(
      new StreamableHTTPClientTransport(new URL(await page.getByLabel('Pouze čtení').inputValue())),
    );
    const names = (await readOnly.listTools()).tools.map((t) => t.name);
    expect(names).toContain('render_plan');
    expect(names).not.toContain('preview_edit');
    expect(names).not.toContain('undo_proposal');
    expect((await client.listTools()).tools.some((t) => t.name.includes('approve'))).toBe(false);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name, arguments: args });
      const text = (result.content as { text: string }[])[0]!.text;
      if (result.isError) throw Error(text);
      return JSON.parse(text);
    };
    const edit = (operations: unknown[]) => call('preview_edit', { operations });
    const approve = async (proposalId: string) => {
      await page.getByRole('button', { name: 'Použít změny', exact: true }).click();
      expect((await call('proposal_status', { proposalId })).status).toBe('applied');
    };
    const floorId = (await call('project_summary')).floors[0].id;
    const create = (entity: string, tempId: string, data: object) => ({
      action: 'create',
      entity,
      tempId,
      data,
    });
    const device = (key: string, catalogCode: string, placement: object) =>
      create('device', key, { floorId, catalogCode, placement });
    const free = (x: number, y: number) => ({ kind: 'free', x, y, rotationDeg: 0 });
    const first = await edit([
      create('wall', '$wall', {
        floorId,
        points: [
          { x: 0, y: 0 },
          { x: 6000, y: 0 },
        ],
        thicknessMm: 300,
      }),
      create('opening', '$window', {
        wallId: '$wall',
        kind: 'window',
        offsetMm: 2400,
        widthMm: 1000,
      }),
      create('room', '$garage', {
        floorId,
        name: 'Garáž',
        type: 'garage',
        boundary: {
          kind: 'manual',
          polygon: [
            { x: 0, y: 0 },
            { x: 6000, y: 0 },
            { x: 6000, y: 4500 },
            { x: 0, y: 4500 },
          ],
        },
      }),
      device('$contact', 'GEN-OKNO-KONTAKT', {
        kind: 'opening',
        openingId: '$window',
        side: 'right',
        alongMm: 0,
      }),
      device('$d1', 'GEN-RZV', free(500, 500)),
      device('$d2', 'GEN-RZV', free(500, 1000)),
      create('panel', '$rp', { deviceId: '$d1', label: 'RP' }),
      create('panel', '$r2', { deviceId: '$d2', label: 'R2' }),
      create('panelDevice', '$feed', { panelId: '$rp', kind: 'breaker', label: 'FA01' }),
    ]);
    expect((await call('list_geometry')).walls).toHaveLength(0);
    await approve(first.proposalId);
    const ids = first.impact.ids;
    const before = await call('list_geometry', { floorId });
    expect(before.lintels[0].endMm).toBe(3150);
    const png = await client.callTool({ name: 'render_plan', arguments: { roomId: ids.$garage } });
    expect((png.content as { data: string }[])[0]!.data).toMatch(/^iVBOR/);
    const catalog = await call('list_catalog', { search: 'GEN-KNX-TL6', limit: 1 });
    expect(catalog.items[0].category).toBe('knxPushbutton');
    const wall = (offsetMm: number) => ({
      kind: 'wall',
      wallId: ids.$wall,
      offsetMm,
      side: 'right',
    });
    const rename = {
      action: 'update',
      entity: 'panel',
      id: ids.$r2,
      data: { label: 'RG', feedDeviceId: ids.$feed },
    };
    await expect(
      edit([
        rename,
        { action: 'move', entity: 'device', id: ids.$contact, data: { placement: wall(9000) } },
      ]),
    ).rejects.toThrow('Operace 2');
    expect((await call('list_circuits', { panelId: ids.$r2 })).panels[0].label).toBe('R2');
    await expect(edit([{ ...rename, data: { locked: false } }])).rejects.toThrow('locked');
    const next = await edit([
      { action: 'move', entity: 'device', id: ids.$contact, data: { placement: wall(3300) } },
      rename,
      device('$light', 'GEN-SV-STROP', free(3000, 2200)),
      device('$key', 'GEN-KNX-TL6', wall(800)),
      device('$socket', 'GEN-ZAS-1', wall(5200)),
      create('panelDevice', '$fa', { panelId: ids.$r2, kind: 'breaker', label: 'FA02' }),
      create('circuit', '$c', { panelDeviceId: '$fa', phase: 'L1' }),
      create('connection', '$con', {
        deviceId: '$socket',
        to: { kind: 'panelDevice', panelDeviceId: '$fa', channel: 1 },
      }),
      create('busLine', '$line', { area: 1, line: 1, panelId: ids.$r2 }),
      create('busMember', '$member', {
        lineId: '$line',
        index: 5,
        member: { kind: 'device', deviceId: '$key' },
      }),
      { entity: 'reserves', action: 'update', data: { boxMm: 200 } },
    ]);
    expect(next.impact.lengths.length).toBeGreaterThan(0);
    expect(next.impact.introduced).toBeInstanceOf(Array);
    await approve(next.proposalId);
    expect((await call('list_circuits', { panelId: ids.$r2 })).panels[0]).toMatchObject({
      label: 'RG',
      fedFrom: ids.$rp,
      feedDeviceId: ids.$feed,
    });
    expect(
      (await call('list_devices', { search: ids.$contact })).devices[0].placement.offsetMm,
    ).toBe(3300);
    expect(
      (await call('list_devices', { search: next.impact.ids.$socket })).devices[0].circuit,
    ).toBe('RG/FA02');
    await expect(call('undo_proposal', { proposalId: first.proposalId })).rejects.toThrow(
      'Zastaralý',
    );
    const undo = await call('undo_proposal', { proposalId: next.proposalId });
    expect((await call('list_geometry')).devices).toHaveLength(6);
    await approve(undo.proposalId);
    expect(await call('list_geometry', { floorId })).toEqual(before);
    expect((await call('list_circuits', { panelId: ids.$r2 })).panels[0].label).toBe('R2');
    expect((await call('proposal_status', { proposalId: next.proposalId })).status).toBe('undone');
  } finally {
    await readOnly.close();
    await client.close();
  }
});

test('Online MCP – trvalý odkaz přežije obnovení karty až do odvolání', async ({ page }) => {
  test.skip(!process.env.LIVE_MCP, 'Vyžaduje živý Worker');
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4000, 0],
      [4000, 3000],
      [0, 3000],
    ],
    true,
  );
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await ribbonTab(page, 'Domů');
  const open = () => openMcp(page);
  await open();
  await page.getByLabel(/Trvalý odkaz do ručního/).check();
  await page.getByText('Vytvořit soukromý odkaz').click();
  const input = page.getByLabel('Adresa serveru MCP');
  const first = await input.inputValue();
  const read = await page.getByLabel('Pouze čtení').inputValue();
  const client = new Client({ name: 'resume', version: '1' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(first)));
    await page.reload();
    await open();
    await expect(input).toBeVisible();
    expect((await input.inputValue()) === first).toBe(true);
    expect((await page.getByLabel('Pouze čtení').inputValue()) === read).toBe(true);
    expect((await client.listTools()).tools.some((t) => t.name === 'preview_edit')).toBe(true);
    await page.getByText('Zrušit trvalý odkaz').click();
    await expect
      .poll(async () =>
        client.listTools().then(
          () => false,
          () => true,
        ),
      )
      .toBe(true);
    await page.reload();
    await open();
    await expect(page.getByText('Vytvořit soukromý odkaz')).toBeVisible();
    await expect(input).toHaveCount(0);
  } finally {
    await client.close();
  }
});

test('Online MCP – registr příkazů bez otevírání modulů', async ({ page }) => {
  const types: string[] = [];
  await page.routeWebSocket(/\/api\/mcp\/open\?/, (socket) => {
    socket.onMessage((raw) => {
      const message = JSON.parse(String(raw));
      const commands = JSON.parse(message.result.content[0].text) as { type: string }[];
      types.push(...commands.map((c) => c.type));
    });
    socket.send(JSON.stringify({ key: 'commands', name: 'list_editor_commands', args: {} }));
  });
  await newProject(page);
  await openMcp(page);
  await page.getByText('Vytvořit soukromý odkaz').click();
  await expect.poll(() => types.length).toBeGreaterThanOrEqual(128);
  expect(types).toContain('rack.create');
  expect(types).toContain('project.saveDiaryEntry');
  expect(types).not.toContain('test.wipeFloors');
});

/** Klient ovládání editoru bez Workeru: místo něj odpovídá test, proto běží i bez wrangler dev. */
async function fakeWorker(page: Page) {
  const replies = new Map<
    string,
    (r: { isError?: boolean; content: { text: string }[] }) => void
  >();
  let send: (text: string) => void = () => {};
  await page.routeWebSocket(/\/api\/mcp\/open\?/, (socket) => {
    send = (text) => socket.send(text);
    socket.onMessage((raw) => {
      const { key, result } = JSON.parse(String(raw));
      replies.get(key)?.(result);
    });
  });
  return async (name: string, args: object = {}) => {
    const key = crypto.randomUUID();
    const reply = new Promise<{ isError?: boolean; content: { text: string }[] }>((resolve) =>
      replies.set(key, resolve),
    );
    send(JSON.stringify({ key, name, args, guiScope: true }));
    const { isError, content } = await reply;
    if (isError) throw Error(content[0]!.text);
    return JSON.parse(content[0]!.text);
  };
}

test('Online MCP – soukromé okno a schválení jsou mimo dosah klienta', async ({ page }) => {
  const ask = await fakeWorker(page);
  await newProject(page);
  await openMcp(page);
  await page.getByLabel(/Povolit také ovládání/).check();
  await page.getByText('Vytvořit soukromý odkaz').click();
  await expect(page.getByLabel(/Webový editor · obrazovka/)).toBeVisible();
  const dialog = page.getByRole('dialog', { name: 'Stavonaut MCP' });
  const close = () => dialog.getByRole('button', { name: 'Zavřít', exact: true }).click();
  const rename = (name: string) =>
    ask('preview_edit', {
      operations: [
        {
          action: 'update',
          entity: 'command',
          data: { type: 'project.rename', payload: { name } },
        },
      ],
    });

  await expect(ask('gui_state')).rejects.toThrow('soukromé okno');
  await expect(ask('gui_screenshot')).rejects.toThrow('soukromé okno');
  await close();
  const before = (await ask('project_summary')).name;
  const { proposalId } = await rename('Od klienta');
  await expect(dialog).toBeVisible();
  await expect(ask('gui_state')).rejects.toThrow('soukromé okno');

  // zavřené okno s čekajícím návrhem: klient nevidí ani otevírací tlačítko, ani Použít změny
  await close();
  await expect(page.getByText('MCP · Zkontrolovat návrh')).toBeVisible();
  for (const search of ['MCP', 'Použít změny', 'Zkontrolovat návrh'])
    expect((await ask('gui_state', { search })).controls).toEqual([]);
  await leaveHome(page);
  const target = (await ask('gui_state', { search: 'drawing' })).controls[0];
  await expect(ask('preview_gui', { ref: target.ref, action: 'click' })).rejects.toThrow(
    'Čeká návrh',
  );
  expect((await ask('proposal_status', { proposalId })).status).toBe('pending');
  expect((await ask('project_summary')).name).toBe(before);

  await page.getByText('MCP · Zkontrolovat návrh').click();
  await page.getByRole('button', { name: 'Použít změny', exact: true }).click();
  expect((await ask('project_summary')).name).toBe('Od klienta');
  const undo = await ask('undo_proposal', { proposalId });
  expect((await ask('project_summary')).name).toBe('Od klienta');
  await page.getByRole('button', { name: 'Použít změny', exact: true }).click();
  expect((await ask('proposal_status', { proposalId: undo.proposalId })).status).toBe('applied');
  expect((await ask('project_summary')).name).toBe(before);
  await rename('Podruhé');
  await page.getByRole('button', { name: 'Odmítnout', exact: true }).click();
  expect((await ask('proposal_status')).status).toBe('rejected');
});

test('Online MCP – omezené profese, porovnání alternativ, historie a dokumenty', async ({
  page,
}) => {
  test.skip(!process.env.LIVE_MCP, 'Vyžaduje živý Worker');
  await newProject(page);
  await openMcp(page);
  const dialog = page.getByRole('dialog', { name: 'Stavonaut MCP' });
  const connect = async () => {
    const client = new Client({ name: 'composite', version: '1' });
    const input = page.getByLabel('Adresa serveru MCP');
    await expect(input).toBeVisible();
    await client.connect(new StreamableHTTPClientTransport(new URL(await input.inputValue())));
    const raw = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name, arguments: args });
      const content = result.content as {
        text: string;
        resource?: { mimeType: string; blob?: string; text?: string };
      }[];
      if (result.isError) throw Error(content[0]!.text);
      return { data: JSON.parse(content[0]!.text), resource: content[1]?.resource };
    };
    return { client, raw, call: async (...a: Parameters<typeof raw>) => (await raw(...a)).data };
  };
  const create = (entity: string, tempId: string, data: object) => ({
    action: 'create',
    entity,
    tempId,
    data,
  });
  const free = (x: number) => ({ kind: 'free', x, y: 500, rotationDeg: 0 });

  // bez omezení: rozvaděč z výrobku založeného ve stejné dávce
  await dialog.getByText('Vytvořit soukromý odkaz').click();
  await expect(dialog.getByText('Návrhy smí měnit: všechny profese')).toBeVisible();
  const all = await connect();
  const floorId = (await all.call('project_summary')).floors[0].id;
  const operations = [
    create('product', '$model', {
      catalog: 'din',
      code: 'E2E-B16',
      kind: 'breaker',
      name: 'Jistič E2E',
      priceCzk: 250,
      parameters: { ratedCurrentA: 16, characteristic: 'B', poles: 1, modules: 1 },
    }),
    create('device', '$box', { floorId, catalogCode: 'GEN-RZV', placement: free(3000) }),
    create('panel', '$rp', { deviceId: '$box', label: 'RP' }),
    {
      action: 'update',
      entity: 'command',
      tempId: '$fa',
      data: {
        type: 'panelDevice.add',
        payload: { panelId: '$rp', kind: 'breaker', modelCode: '$model', label: 'FA1' },
      },
    },
  ];
  const compared = await all.call('compare_alternatives', {
    alternatives: [
      { name: 'Rozvaděč', args: { operations } },
      { name: 'Jen skříň', args: { operations: operations.slice(1, 3) } },
    ],
  });
  expect(compared.alternatives[0].change.materialCzk).toBe(250);
  expect(compared.alternatives[1].change.materialCzk).toBe(0);
  const next = await all.call('preview_edit', { operations });
  await expect(dialog.getByTestId('mcp-comparison')).toContainText('Materiál');
  await expect(dialog.getByTestId('mcp-comparison')).toContainText('250');
  await dialog.getByRole('button', { name: 'Použít změny', exact: true }).click();
  expect((await all.call('proposal_status', { proposalId: next.proposalId })).status).toBe(
    'applied',
  );

  // soubory vznikají v prohlížeči stejně jako tlačítky exportu
  const panelId = next.impact.ids['$rp'];
  for (const [args, head] of [
    [{ document: 'complete' }, '%PDF'],
    [{ document: 'panelModel', panelId }, 'glTF'],
  ] as const) {
    const { data, resource } = await all.raw('export_document', args);
    const bytes = Buffer.from(resource!.blob!, 'base64');
    expect(bytes.subarray(0, 4).toString('latin1')).toBe(head);
    expect(data.parts).toBe(1);
    expect(bytes).toHaveLength(data.bytes);
  }
  await all.client.close();
  await dialog.getByText('Ukončit sdílení').click();

  // jen osvětlení, trvalý odkaz si omezení pamatuje i po obnovení stránky
  for (const name of ['Stavba', 'Elektro', 'KNX', 'Slaboproud', 'TZB'])
    await dialog.getByRole('checkbox', { name, exact: true }).uncheck();
  await dialog.getByLabel(/Trvalý odkaz do ručního zrušení/).check();
  await dialog.getByText('Vytvořit soukromý odkaz').click();
  await expect(page.getByLabel('Adresa serveru MCP')).toBeVisible();
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'saved');
  await page.reload();
  await page.getByText('MCP · Sdílení zapnuto').click();
  await expect(dialog.getByText('Návrhy smí měnit: Osvětlení')).toBeVisible();
  const lights = await connect();
  expect((await lights.call('project_summary')).allowedTrades).toEqual(['lighting']);
  const place = (catalogCode: string) => ({
    operations: [create('device', '$d', { floorId, catalogCode, placement: free(1000) })],
  });
  await expect(lights.call('preview_edit', place('GEN-ZAS-1'))).rejects.toThrow(
    'smí měnit jen profese Osvětlení',
  );
  await lights.call('preview_edit', place('GEN-SV-STROP'));
  await dialog.getByRole('button', { name: 'Odmítnout', exact: true }).click();

  const history = dialog.getByTestId('mcp-history');
  await history.getByText('Historie návrhů', { exact: true }).click();
  await expect(history.locator('li[data-status]')).toHaveCount(2);
  await expect(history.locator('li[data-status="rejected"]')).toContainText('Osvětlení');
  await expect(history.locator('li[data-status="applied"]')).toContainText('Elektro');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await lights.client.close();
  await dialog.getByText('Zrušit trvalý odkaz').click();
});

test('Online MCP – faktury a deník klient ovládání editoru nevidí ani neotevře', async ({
  page,
}) => {
  const ask = await fakeWorker(page);
  await newProject(page);
  // fakturu zapíše uživatel v aplikaci
  await page.getByRole('button', { name: 'Rozpočet', exact: true }).click();
  const budget = page.getByRole('dialog', { name: 'Materiál a rozpočet' });
  const tab = (name: string) => budget.getByRole('button', { name, exact: true });
  await tab('Faktury').click();
  await budget.getByText('Přidat fakturu').click();
  await budget.getByLabel('Dodavatel').fill('Tajný dodavatel');
  await budget.getByLabel('Číslo faktury').fill('F-77');
  await budget.getByLabel('Částka (Kč)').fill('4321');
  await budget.getByText('Uložit fakturu').click();
  await expect(budget.locator('.invoice-summary')).toContainText('4 321,00');
  await tab('Zavřít').click();
  await openMcp(page);
  await page.getByLabel(/Povolit také ovládání/).check();
  await page.getByText('Vytvořit soukromý odkaz').click();
  await expect(page.getByLabel(/Webový editor · obrazovka/)).toBeVisible();
  await page
    .getByRole('dialog', { name: 'Stavonaut MCP' })
    .getByRole('button', { name: 'Zavřít', exact: true })
    .click();
  const labels = async (search = '') =>
    (await ask('gui_state', { search })).controls.map((c: { label: string }) => c.label);
  /** Texty, které by se dostaly na snímek obrazovky. */
  const exposed = (text: string) =>
    budget.evaluate((el, wanted) => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('[data-mcp-private]').forEach((n) => n.remove());
      return copy.textContent!.replace(/\s/g, ' ').includes(wanted);
    }, text);

  // rozpočet zůstává přístupný, záložka Faktury ne
  await page.getByRole('button', { name: 'Rozpočet', exact: true }).click();
  expect(await labels('Materiál')).toContain('Materiál');
  expect(await labels('Faktury')).toEqual([]);

  // Plnění ukáže plán a stav, ne porovnání s fakturami
  await tab('Plnění').click();
  await expect(budget.getByTestId('procurement-summary')).toContainText('4 321,00');
  expect(await exposed('Plán s DPH')).toBe(true);
  for (const text of ['4 321,00', 'Fakturováno', 'Zbývá', 'Překročení', 'Faktury'])
    expect(await exposed(text), text).toBe(false);

  // otevře-li faktury uživatel, klient je nevidí
  await tab('Faktury').click();
  await expect(budget).toContainText('Tajný dodavatel');
  expect(await labels('faktur')).toEqual([]);
  for (const text of ['Tajný dodavatel', 'F-77', '4 321,00'])
    expect(await exposed(text), text).toBe(false);
  await tab('Zavřít').click();

  // deník s doklady je soukromé okno
  await page.getByRole('button', { name: 'Řízení', exact: true }).click();
  await expect(ask('gui_state')).rejects.toThrow('Řízení stavby');
  await expect(ask('gui_screenshot')).rejects.toThrow('Řízení stavby');
});

test('Online MCP – stránku Řízení klient nevidí, po odchodu z ní ovládá editor dál', async ({
  page,
}) => {
  const ask = await fakeWorker(page);
  await newProject(page);
  await openMcp(page);
  await page.getByLabel(/Povolit také ovládání/).check();
  await page.getByText('Vytvořit soukromý odkaz').click();
  await expect(page.getByLabel(/Webový editor · obrazovka/)).toBeVisible();
  await page
    .getByRole('dialog', { name: 'Stavonaut MCP' })
    .getByRole('button', { name: 'Zavřít', exact: true })
    .click();
  await page.getByTestId('area-site').click();
  await expect(ask('gui_state')).rejects.toThrow('Řízení stavby');
  await expect(ask('gui_screenshot')).rejects.toThrow('Řízení stavby');
  await page.getByTestId('area-plan').click();
  const labels = (await ask('gui_state', { search: 'Karta stavby' })).controls;
  expect(labels).toEqual([]);
});
