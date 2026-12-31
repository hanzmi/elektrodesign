import { afterEach, expect, it, vi } from 'vitest';
import { INVITE_MS, MAX_BLOB, type MemberInfo, shareRequest } from './share';
import { ORIGIN, shareServer } from './share-memory';

afterEach(() => vi.useRealTimers());
/** Dvaadvacetiznakové heslo nebo adresa. */
const key = (s: string) => s.padEnd(22, '-');
const ROOM = key('dum');
const PHOTO = 'b'.repeat(64);
const first = { 'If-None-Match': '*' };
const worker = { plan: 'read', records: 'write', money: 'none', admin: false };

async function site() {
  const server = shareServer();
  const { rows, room } = server.open(ROOM);
  const call = (
    method: string,
    path: string,
    init: { as?: string; body?: unknown; headers?: object },
  ) =>
    server.handle(
      new Request(`${ORIGIN}/api/share/${ROOM}${path}`, {
        method,
        headers: {
          Origin: ORIGIN,
          ...(init.as && { Authorization: `Bearer ${key(init.as)}.${key(`heslo-${init.as}`)}` }),
          ...init.headers,
        },
        ...(init.body !== undefined && {
          body: (init.body instanceof Uint8Array
            ? init.body
            : JSON.stringify(init.body)) as unknown as string,
        }),
      }),
    );
  const create = { id: key('eva'), name: 'Eva', secret: key('heslo-eva') };
  expect((await call('POST', '', { body: create })).status).toBe(204);
  const get = (as: string, path = '/plan/doc', headers = {}) => call('GET', path, { as, headers });
  const put = (as: string, path: string, body: Uint8Array, headers = {}) =>
    call('PUT', path, { as, body, headers });
  const add = (id: string, rights: object, as = 'eva') =>
    call('PUT', `/members/${key(id)}`, {
      as,
      body: { name: id, rights, invite: key(`kod-${id}`) },
    });
  const join = (id: string, secret = `heslo-${id}`) =>
    call('POST', '/join', { body: { invite: key(`kod-${id}`), secret: key(secret) } });
  const people = async (as = 'eva') =>
    ((await (await get(as, '/members')).json()) as { members: MemberInfo[] }).members;
  return { server, rows, room, call, create, get, put, add, join, people };
}

it('uloží část po kusech, vrátí ji beze změny a pozná shodnou verzi', async () => {
  const { get, put, rows } = await site();
  expect((await get('eva')).status).toBe(404);
  const big = new Uint8Array(2.5 * 1024 * 1024).map((_, i) => i % 251);
  const sent = await put('eva', '/plan/doc', big, first);
  expect(sent.status).toBe(204);
  const got = await get('eva');
  const tag = sent.headers.get('ETag')!;
  expect(got.headers.get('ETag')).toBe(tag);
  expect(got.headers.get('X-Share-By')).toBe(key('eva'));
  expect(Buffer.from(await got.arrayBuffer()).equals(Buffer.from(big))).toBe(true);
  expect((await get('eva', '/plan/doc', { 'If-None-Match': tag })).status).toBe(304);
  for (const v of rows.values())
    if (v instanceof Uint8Array) expect(v.length).toBeLessThanOrEqual(1024 * 1024);
});

it('zápis nad cizí změnou odmítne, ze dvou souběžných projde jeden a nic po nich nezůstane', async () => {
  const { get, put, rows } = await site();
  const one = (await put('eva', '/plan/doc', new Uint8Array([1]), first)).headers.get('ETag')!;
  expect((await put('eva', '/plan/doc', new Uint8Array([9]), first)).status).toBe(412);
  const before = rows.size;
  const both = await Promise.all(
    [2, 3].map((n) => put('eva', '/plan/doc', new Uint8Array([n]), { 'If-Match': one })),
  );
  expect(both.map((r) => r.status).sort()).toEqual([204, 412]);
  expect(rows.size).toBe(before);
  const won = both[0]!.status === 204 ? 2 : 3;
  expect([...new Uint8Array(await (await get('eva')).arrayBuffer())]).toEqual([won]);
});

it('každý smí jen to, na co má právo', async () => {
  const { get, put, add, join, call } = await site();
  for (const part of ['plan', 'records', 'money'])
    await put('eva', `/${part}/doc`, new Uint8Array([1]), first);
  await put('eva', `/money/${PHOTO}`, new Uint8Array([7]));
  expect((await add('petr', worker)).status).toBe(204);
  const joined = await join('petr');
  expect(await joined.json()).toEqual({ id: key('petr'), rights: worker });
  const plan = await get('petr');
  expect(plan.status).toBe(200);
  expect(JSON.parse(plan.headers.get('X-Share-Rights')!)).toEqual(worker);
  expect((await get('petr', '/money/doc')).status).toBe(403);
  expect((await get('petr', `/money/${PHOTO}`)).status).toBe(403);
  expect((await call('HEAD', `/money/${PHOTO}`, { as: 'petr' })).status).toBe(403);
  expect((await put('petr', '/plan/doc', new Uint8Array([2]))).status).toBe(403);
  const records = (await get('petr', '/records/doc')).headers.get('ETag')!;
  const sent = await put('petr', '/records/doc', new Uint8Array([2]), { 'If-Match': records });
  expect(sent.status).toBe(204);
  expect((await get('eva', '/records/doc')).headers.get('X-Share-By')).toBe(key('petr'));
  // správu má jen správce
  expect((await add('jan', worker, 'petr')).status).toBe(403);
  const more = { rights: { ...worker, money: 'write' } };
  expect((await call('PUT', `/members/${key('petr')}`, { as: 'petr', body: more })).status).toBe(
    403,
  );
  expect((await call('DELETE', `/members/${key('eva')}`, { as: 'petr' })).status).toBe(403);
  expect((await call('DELETE', '', { as: 'petr' })).status).toBe(403);
});

it('bez hesla nebo s cizím se nikam nedostane', async () => {
  const { get, call, server } = await site();
  expect((await call('GET', '/plan/doc', {})).status).toBe(401);
  expect((await get('petr')).status).toBe(401);
  const wrong = { Authorization: `Bearer ${key('eva')}.${key('jine')}` };
  expect((await call('GET', '/members', { headers: wrong })).status).toBe(401);
  expect(
    (await call('POST', '', { body: { id: key('x'), name: 'X', secret: key('x') } })).status,
  ).toBe(409);
  const other = new Request(`${ORIGIN}/api/share/${key('jina')}/plan/doc`);
  expect((await server.handle(other)).status).toBe(410);
});

it('pozvánka platí pro jedno zařízení, týden a hesla server neukládá', async () => {
  const { get, add, join, people, rows, put } = await site();
  await put('eva', '/plan/doc', new Uint8Array([1]), first);
  await add('petr', worker);
  expect((await people())[1]).toMatchObject({ seen: null, invitedUntil: expect.any(Number) });
  // nedokončené připojení jde zopakovat, předchozí pokus tím zanikne
  await join('petr', 'pokus');
  await join('petr');
  expect((await people())[1]).toMatchObject({ devices: 1, invitedUntil: null });
  expect((await get('petr')).status).toBe(200);
  expect((await join('petr', 'zlodej')).status).toBe(404);
  const stored = JSON.stringify([...rows]);
  for (const secret of ['heslo-', 'kod-', 'pokus']) expect(stored).not.toContain(secret);
  await add('jan', worker);
  vi.useFakeTimers({ now: Date.now() + INVITE_MS + 1000, toFake: ['Date'] });
  expect((await join('jan')).status).toBe(404);
});

it('další zařízení si přidá každý sám, odebraný člověk přijde o všechna', async () => {
  const { get, add, join, call, put, people } = await site();
  await put('eva', '/plan/doc', new Uint8Array([1]), first);
  await add('petr', worker);
  await join('petr');
  await get('petr');
  const self = { as: 'petr', body: { invite: key('kod-petr') } };
  expect((await call('PUT', `/members/${key('petr')}`, self)).status).toBe(204);
  expect((await join('petr', 'tablet')).status).toBe(200);
  expect((await people())[1]).toMatchObject({ devices: 2, rights: worker });
  expect((await get('petr')).status).toBe(200);
  await call('DELETE', `/members/${key('petr')}`, { as: 'eva' });
  expect((await get('petr')).status).toBe(401);
  const tablet = { Authorization: `Bearer ${key('petr')}.${key('tablet')}` };
  expect((await call('GET', '/plan/doc', { headers: tablet })).status).toBe(401);
});

it('stavba nezůstane bez správce a práva se doplní tak, aby dávala smysl', async () => {
  const { add, call, people } = await site();
  expect((await call('DELETE', `/members/${key('eva')}`, { as: 'eva' })).status).toBe(409);
  const down = { as: 'eva', body: { rights: worker } };
  expect((await call('PUT', `/members/${key('eva')}`, down)).status).toBe(409);
  await add('jan', { ...worker, records: 'none', money: 'read' });
  expect((await people())[1]!.rights).toEqual({ ...worker, records: 'read', money: 'read' });
  await add('petr', { ...worker, admin: true });
  expect((await people())[2]!.rights).toMatchObject({ plan: 'write', money: 'write' });
  expect((await call('DELETE', `/members/${key('eva')}`, { as: 'eva' })).status).toBe(204);
  expect((await add('x', { plan: 'all', admin: false })).status).toBe(401);
});

it('právo odebrané během nahrávání už zápis nepustí', async () => {
  const { add, join, call, rows, room } = await site();
  await add('petr', worker);
  await join('petr');
  const before = [...rows.keys()].filter((k) => k !== 'members');
  let body!: ReadableStreamDefaultController<Uint8Array>;
  const slow = new ReadableStream<Uint8Array>({ start: (c) => void (body = c) });
  const sent = room.fetch(
    new Request(`${ORIGIN}/api/share/${ROOM}/records/${PHOTO}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${key('petr')}.${key('heslo-petr')}` },
      body: slow as never,
      duplex: 'half',
    } as RequestInit),
  );
  body.enqueue(new Uint8Array([1]));
  await call('DELETE', `/members/${key('petr')}`, { as: 'eva' });
  body.close();
  expect((await sent).status).toBe(403);
  expect([...rows.keys()].filter((k) => k !== 'members')).toEqual(before);
});

it('příloha se podruhé neukládá a konec sdílení smaže vše', async () => {
  const { get, put, call, rows, room } = await site();
  const at = `/records/${PHOTO}`;
  expect((await call('HEAD', at, { as: 'eva' })).status).toBe(404);
  await put('eva', at, new Uint8Array([7]));
  expect((await call('HEAD', at, { as: 'eva' })).status).toBe(200);
  await put('eva', at, new Uint8Array([8]));
  expect([...new Uint8Array(await (await get('eva', at)).arrayBuffer())]).toEqual([7]);
  expect((await call('DELETE', '', { as: 'eva' })).status).toBe(204);
  expect(rows.size).toBe(0);
  expect((await get('eva')).status).toBe(410);
  rows.set('members', {});
  await room.alarm();
  expect(rows.size).toBe(0);
});

it('odmítne příliš velká data, cizí stránku i neplatnou adresu', async () => {
  const { put, get, call, rows } = await site();
  const before = rows.size;
  expect((await put('eva', '/plan/doc', new Uint8Array(MAX_BLOB + 1), first)).status).toBe(413);
  expect(rows.size).toBe(before);
  const foreign = { ...first, Origin: 'https://jina.example' };
  expect((await put('eva', '/plan/doc', new Uint8Array(1), foreign)).status).toBe(403);
  expect((await get('eva', '/plan/nic')).status).toBe(404);
  expect((await get('eva', '/jine/doc')).status).toBe(404);
  expect((await call('PUT', '/members/__proto__', { as: 'eva', body: {} })).status).toBe(404);
  const url = `${ORIGIN}/api/share/${ROOM}/plan/doc`;
  expect((await shareRequest(new Request(url))).status).toBe(503);
});
