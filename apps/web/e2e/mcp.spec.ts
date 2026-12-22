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
