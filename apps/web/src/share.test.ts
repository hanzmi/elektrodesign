import { type Project, addFloor, createProject, createSeededIdGenerator, execute } from '@ed/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ORIGIN, shareServer } from '../../../worker/share-memory';
import type { DocumentData } from './db';
import {
  type Share,
  endShare,
  hasNews,
  joinShare,
  keyFromHash,
  newShareKey,
  shareLink,
  syncShare,
} from './share';

const ids = createSeededIdGenerator(3);
let server = shareServer();
let calls: string[] = [];
beforeEach(() => {
  server = shareServer();
  calls = [];
  vi.stubGlobal('fetch', (path: string, init: RequestInit = {}) => {
    calls.push(`${init.method ?? 'GET'} ${path.split('/').at(-1)}`);
    const headers = { ...(init.headers as Record<string, string>), Origin: ORIGIN };
    return server.handle(new Request(ORIGIN + path, { ...init, headers }));
  });
});
afterEach(() => vi.unstubAllGlobals());

const photo = (n: number) => `defects/00000000-0000-4000-8000-00000000000${n}.jpg`;
const PHOTO = new Uint8Array([1, 2, 3, 4]);
const defect = (file: string) => ({
  id: ids.next(),
  name: 'Prasklá dlaždice',
  note: '',
  trade: 'structure' as const,
  floorId: null,
  roomId: null,
  wallId: null,
  point: null,
  responsible: '',
  contractId: null,
  foundOn: '2026-12-31',
  due: '',
  fixedOn: '',
  claimedOn: '',
  acceptedOn: '',
  photos: [file],
});
function house(): DocumentData {
  let project = createProject({ name: 'Tajný dům' }, ids);
  project = execute(project, addFloor({ name: '1.NP' }), { ids, actor: 'user' }).state;
  return { project, assets: {} };
}
const withPhoto = (d: DocumentData, name: string): DocumentData => ({
  project: { ...d.project, defects: [...(d.project.defects ?? []), defect(name)] },
  assets: { ...d.assets, [name]: PHOTO },
});
const renamed = (d: DocumentData, name: string): DocumentData => ({
  ...d,
  project: { ...d.project, name } as Project,
});
const blank = (projectId: string): Share => ({
  projectId,
  key: newShareKey(),
  version: null,
  base: null,
  syncedAt: null,
});
async function pair() {
  const pc = house();
  const sent = await syncShare(blank(pc.project.id), pc);
  const phone = await joinShare(sent.share.key);
  if (phone.kind !== 'received') throw Error();
  return { pc, pcShare: sent.share, phone: phone.doc, phoneShare: phone.share };
}

it('odkaz drží klíč za # a jiná adresa ke sdílení nevede', () => {
  const key = newShareKey();
  const link = new URL(shareLink(ORIGIN, key));
  expect(link.pathname + link.search).toBe('/');
  expect(keyFromHash(link.hash)).toBe(key);
  expect(keyFromHash('#sdileni=kratky')).toBeNull();
  expect(keyFromHash('')).toBeNull();
});

it('druhé zařízení dostane stejnou stavbu a server z ní nic nepřečte', async () => {
  const pc = withPhoto(house(), photo(1));
  const { share } = await syncShare(blank(pc.project.id), pc);
  const phone = await joinShare(share.key);
  expect(phone).toMatchObject({ kind: 'received', doc: pc, conflicts: [] });
  const stored = JSON.stringify([...server.rows], (_, v) =>
    v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : v,
  );
  for (const secret of ['Tajný', 'project.json', 'defects', share.key])
    expect(stored).not.toContain(secret);
});

it('změny z obou zařízení se spojí i s fotkou a po přenosu jsou stejná', async () => {
  const { pc, pcShare, phone, phoneShare } = await pair();
  const work = withPhoto(phone, photo(2));
  const sent = await syncShare(phoneShare, work);
  expect(sent.kind).toBe('sent');
  expect(await hasNews(pcShare)).toBe(true);
  const back = await syncShare(pcShare, renamed(pc, 'Nový název'));
  if (back.kind !== 'received') throw Error();
  expect(back.conflicts).toEqual([]);
  expect(back.doc.project.name).toBe('Nový název');
  expect(back.doc.assets[photo(2)]).toEqual(PHOTO);
  const last = await syncShare(sent.share, work);
  if (last.kind !== 'received') throw Error();
  expect(last.doc.project).toEqual(back.doc.project);
  expect(await hasNews(last.share)).toBe(false);
  expect((await syncShare(last.share, last.doc)).kind).toBe('same');
});

it('hotovou fotku podruhé neposílá ani nestahuje', async () => {
  const { pcShare, pc } = await pair();
  const one = withPhoto(pc, photo(3));
  const { share } = await syncShare(pcShare, one);
  calls = [];
  await syncShare(share, renamed(one, 'Jinak'));
  expect(calls.filter((c) => c.startsWith('PUT'))).toEqual(['PUT doc']);
});

it('zápis druhého zařízení uprostřed přenosu nic nepřepíše', async () => {
  const { pc, pcShare, phone, phoneShare } = await pair();
  const real = globalThis.fetch;
  let once = true;
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (once && init?.method === 'PUT') {
      once = false;
      await syncShare(phoneShare, { ...phone, project: { ...phone.project, mainBreakerA: 25 } });
    }
    return real(path, init);
  });
  const r = await syncShare(pcShare, renamed(pc, 'Dům 2'));
  if (r.kind !== 'received') throw Error();
  expect(r.doc.project).toMatchObject({ name: 'Dům 2', mainBreakerA: 25 });
});

it('ztracená odpověď na první odeslání sdílení nezablokuje', async () => {
  const pc = house();
  const share = blank(pc.project.id);
  await syncShare(share, pc);
  const again = await syncShare(share, renamed(pc, 'Dům 3'));
  expect(again.kind).toBe('sent');
  const phone = await joinShare(share.key);
  expect(phone).toMatchObject({ doc: { project: { name: 'Dům 3' } } });
});

it('konec sdílení, výpadek a poškozená data mají vlastní chybu', async () => {
  const { pc, pcShare } = await pair();
  for (const [k, v] of server.rows)
    if (k.startsWith('doc/'))
      server.rows.set(
        k,
        (v as Uint8Array).map((n) => n ^ 1),
      );
  await expect(joinShare(pcShare.key)).rejects.toMatchObject({ code: 'damaged' });
  await endShare(pcShare);
  expect(server.rows.size).toBe(0);
  await expect(syncShare(pcShare, pc)).rejects.toMatchObject({ code: 'gone' });
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError()));
  await expect(hasNews(pcShare)).rejects.toMatchObject({ code: 'offline' });
});
