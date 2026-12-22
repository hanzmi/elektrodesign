import { it, expect } from 'vitest';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadEdc, saveEdc } from '../../packages/io/src/edc';
import { parseProject } from '../../packages/io/src/schema';
import { migrateProject } from '../../packages/io/src/migrations';
import fixture from '../../fixtures/edc/v6-device.project.json';
import { projectServer } from './server';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

it('MCP přes stdio upraví pouze novou kopii a ponechá přílohy', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ed-mcp-'));
  const input = join(dir, 'a.edc'),
    output = join(dir, 'b.edc');
  const client = new Client({ name: 'test', version: '1' });
  try {
    const p = parseProject(migrateProject(fixture));
    const id = Object.values(p.devices)[0]!.id;
    const bytes = saveEdc(p, { assets: { 'floor.pdf': new Uint8Array([42]) } });
    await writeFile(input, bytes);
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ['--import', 'tsx', 'tools/mcp/main.ts', input, output],
      }),
    );
    const call = (name: string, args: Record<string, unknown> = {}) =>
      client.callTool({ name, arguments: args });
    expect((await call('project_summary')).content).toEqual([
      expect.objectContaining({ text: expect.stringContaining(p.name) }),
    ]);
    expect((await call('list_devices', { search: 'ZAS' })).content).toEqual([
      expect.objectContaining({ text: expect.stringContaining(id) }),
    ]);
    const preview = async () => {
      const result = await call('preview_changes', { changes: [{ id, heightMm: 600 }] });
      expect(result.isError).toBeFalsy();
      return JSON.parse((result.content as { text: string }[])[0]!.text).token as string;
    };
    const stale = await preview();
    const token = await preview();
    expect((await call('export_copy', { token: stale })).isError).toBe(true);
    expect((await call('export_copy', { token })).isError).toBeFalsy();
    expect((await call('export_copy', { token: await preview() })).isError).toBe(true);
    const copy = loadEdc(await readFile(output));
    expect(copy.project.devices[id]?.heightMm).toBe(600);
    expect(copy.assets['floor.pdf']).toEqual(new Uint8Array([42]));
    expect(new Uint8Array(await readFile(input))).toEqual(bytes);
    await client.close();
    const server = await projectServer(input);
    const [a, b] = InMemoryTransport.createLinkedPair();
    const reader = new Client({ name: 'reader', version: '1' });
    await server.connect(a);
    await reader.connect(b);
    expect((await reader.listTools()).tools.map((t) => t.name)).not.toContain('export_copy');
    await reader.close();
    await server.close();
  } finally {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);
