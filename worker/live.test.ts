import { expect, it } from 'vitest';
import { LiveProject } from './live';
it('MCP odděluje limity čtení a návrhů, vrací dobu pro opakování', async () => {
  const room = new LiveProject();
  room.socket = {
    accept() {},
    close() {},
    addEventListener() {},
    send(text) {
      const { key } = JSON.parse(text);
      room.waiting.get(key)?.({ content: [] });
    },
  };
  const request = (name: string) =>
    room.fetch(
      new Request('https://app.example/api/mcp/propose/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name } }),
      }),
    );
  for (let i = 0; i < 6; i++) room.waiting.set(String(i), () => {});
  expect((await request('preview_edit')).status).toBe(429);
  expect((await request('list_catalog')).status).toBe(200);
  for (let i = 6; i < 32; i++) room.waiting.set(String(i), () => {});
  const response = await request('list_geometry');
  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('2');
});

it('nabízí simulaci pro čtení a skupiny jen pro návrhy', async () => {
  const room = new LiveProject();
  room.socket = { accept() {}, close() {}, addEventListener() {}, send() {} };
  async function list(scope: string) {
    const response = await room.fetch(
      new Request('https://app.example/api/mcp/' + scope + '/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
    );
    const data = (await response.json()) as { result: { tools: { name: string }[] } };
    return data.result.tools.map((t) => t.name);
  }
  const read = await list('read');
  for (const name of [
    'list_ports',
    'list_racks',
    'list_network',
    'validate_network',
    'poe_report',
    'network_bom',
    'bill_of_materials',
  ])
    expect(read).toContain(name);
  const writable = await list('propose');
  for (const name of ['preview_cabling', 'preview_port_link']) {
    expect(read).not.toContain(name);
    expect(writable).toContain(name);
  }
  expect(read).toContain('simulate_lighting');
  expect(read).toContain('list_editor_commands');
  expect(read).not.toContain('preview_light_group');
  expect(await list('propose')).toContain('preview_light_group');
});

it('server má zobrazovaný název Stavonaut, jméno pro uložená připojení se nemění', async () => {
  const room = new LiveProject();
  room.socket = { accept() {}, close() {}, addEventListener() {}, send() {} };
  const response = await room.fetch(
    new Request('https://app.example/api/mcp/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    }),
  );
  const { result } = (await response.json()) as { result: { serverInfo: object } };
  expect(result.serverInfo).toMatchObject({ name: 'ElektroDesign', title: 'Stavonaut' });
});
