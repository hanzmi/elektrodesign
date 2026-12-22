import { test, expect } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { newProject } from './helpers';

test('Domů – stažený server MCP načte exportovaný projekt', async ({ page }, info) => {
  await newProject(page);
  await page.getByTestId('export-mcp').click();
  const dialog = page.getByRole('dialog', { name: 'ElektroDesign MCP' });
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
import { pickItem, clickMm, drawPolyline } from './helpers';
test('Online MCP – změna až po schválení a zrušení odkazu', async ({ page, request }) => {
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
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 600, 300);
  await page.getByRole('tab', { name: 'Domů' }).click();
  await page.getByTestId('export-mcp').click();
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
          (await client.callTool({ name: 'list_devices', arguments: {} })).content as {
            text: string;
          }[]
        )[0]!.text,
      ).devices;
    const d = (await devices())[0];
    expect(d.heightMm).toBe(300);
    await page.getByRole('button', { name: 'Zavřít', exact: true }).first().click();
    await client.callTool({
      name: 'preview_changes',
      arguments: { changes: [{ id: d.id, heightMm: 700 }] },
    });
    expect((await devices())[0].heightMm).toBe(300);
    await page.getByText('Použít změny').click();
    expect((await devices())[0].heightMm).toBe(700);
    await page.getByText('Ukončit sdílení').click();
    await expect
      .poll(async () =>
        (
          await request.post(url.href, { data: { jsonrpc: '2.0', id: 1, method: 'ping' } })
        ).status(),
      )
      .toBe(404);
  } finally {
    await client.close();
  }
});
