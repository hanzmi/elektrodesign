import { expect, it } from 'vitest';
import { LiveProject } from './live';
it('MCP odděluje limity čtení a návrhů, vrací dobu pro opakování', async () => {
  const room = new LiveProject();
  room.until = Date.now() + 10000;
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
