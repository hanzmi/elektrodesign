import { expect, it } from 'vitest';
import { MAX_BLOB, shareRequest } from './share';
import { ORIGIN, shareServer } from './share-memory';

const ID = 'a'.repeat(64);
const PHOTO = 'b'.repeat(64);
const first = { 'If-None-Match': '*' };

it('uloží stavbu po částech, vrátí ji beze změny a pozná shodnou verzi', async () => {
  const { send, rows } = shareServer();
  expect((await send('GET')).status).toBe(404);
  const big = new Uint8Array(2.5 * 1024 * 1024).map((_, i) => i % 251);
  const put = await send('PUT', 'doc', big, first);
  expect(put.status).toBe(204);
  const got = await send('GET');
  expect(got.headers.get('ETag')).toBe(put.headers.get('ETag'));
  expect(Buffer.from(await got.arrayBuffer()).equals(Buffer.from(big))).toBe(true);
  expect(
    (await send('GET', 'doc', undefined, { 'If-None-Match': put.headers.get('ETag')! })).status,
  ).toBe(304);
  for (const v of rows.values())
    if (v instanceof Uint8Array) expect(v.length).toBeLessThanOrEqual(1024 * 1024);
});

it('zápis nad cizí změnou odmítne a starou verzi po přepsání uklidí', async () => {
  const { send, rows } = shareServer();
  const one = (await send('PUT', 'doc', new Uint8Array([1]), first)).headers.get('ETag')!;
  expect((await send('PUT', 'doc', new Uint8Array([9]), first)).status).toBe(412);
  const before = rows.size;
  const two = await send('PUT', 'doc', new Uint8Array([2]), { 'If-Match': one });
  expect(two.status).toBe(204);
  expect(rows.size).toBe(before);
  const late = await send('PUT', 'doc', new Uint8Array([3]), { 'If-Match': one });
  expect(late.status).toBe(412);
  expect(late.headers.get('ETag')).toBe(two.headers.get('ETag'));
  expect([...new Uint8Array(await (await send('GET')).arrayBuffer())]).toEqual([2]);
});

it('ze dvou souběžných zápisů projde jeden a po druhém nic nezůstane', async () => {
  const { send, rows } = shareServer();
  const tag = (await send('PUT', 'doc', new Uint8Array([1]), first)).headers.get('ETag')!;
  const before = rows.size;
  const both = await Promise.all(
    [2, 3].map((n) => send('PUT', 'doc', new Uint8Array([n]), { 'If-Match': tag })),
  );
  expect(both.map((r) => r.status).sort()).toEqual([204, 412]);
  expect(rows.size).toBe(before);
});

it('příloha se podruhé neukládá a konec sdílení smaže vše', async () => {
  const { send, rows, room } = shareServer();
  expect((await send('HEAD', PHOTO)).status).toBe(404);
  await send('PUT', PHOTO, new Uint8Array([7]));
  expect((await send('HEAD', PHOTO)).status).toBe(200);
  await send('PUT', 'doc', new Uint8Array([1]), first);
  await send('PUT', PHOTO, new Uint8Array([8]));
  expect([...new Uint8Array(await (await send('GET', PHOTO)).arrayBuffer())]).toEqual([7]);
  expect((await send('DELETE')).status).toBe(204);
  expect(rows.size).toBe(0);
  await send('PUT', 'doc', new Uint8Array([1]), first);
  await room.alarm();
  expect(rows.size).toBe(0);
});

it('odmítne příliš velká data, cizí stránku i neplatnou adresu', async () => {
  const { send, rows } = shareServer();
  expect((await send('PUT', 'doc', new Uint8Array(MAX_BLOB + 1), first)).status).toBe(413);
  expect(rows.size).toBe(0);
  expect(
    (await send('PUT', 'doc', new Uint8Array(1), { ...first, Origin: 'https://jina.example' }))
      .status,
  ).toBe(403);
  expect((await send('GET', 'nic')).status).toBe(404);
  expect((await shareRequest(new Request(`${ORIGIN}/api/share/${ID}/doc`))).status).toBe(503);
});
