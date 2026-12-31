import {
  type AccessRights,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { qrMatrix } from '@ed/io/report';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ORIGIN, shareServer } from '../../../worker/share-memory';
import type { DocumentData } from './db';
import {
  type Share,
  createShare,
  endShare,
  findNews,
  inviteFromHash,
  inviteLink,
  joinShare,
  listPeople,
  newSecret,
  removePerson,
  savePerson,
  syncShare,
  waitingForLink,
} from './share';

const ids = createSeededIdGenerator(3);
let server = shareServer();
let calls: string[] = [];
beforeEach(() => {
  server = shareServer();
  calls = [];
  vi.stubGlobal('fetch', (path: string, init: RequestInit = {}) => {
    calls.push(`${init.method ?? 'GET'} ${path.split('/').slice(4).join('/')}`);
    const headers = { ...(init.headers as Record<string, string>), Origin: ORIGIN };
    return server.handle(new Request(ORIGIN + path, { ...init, headers }));
  });
});
afterEach(() => vi.unstubAllGlobals());

const file = (dir: string, n: number) => `${dir}/00000000-0000-4000-8000-00000000000${n}.jpg`;
const PHOTO = new Uint8Array([1, 2, 3, 4]);
const contract = ids.next();
const defect = (photo: string, contractId: Id | null = null) => ({
  id: ids.next(),
  name: 'Prasklá dlaždice',
  note: '',
  trade: 'structure' as const,
  floorId: null,
  roomId: null,
  wallId: null,
  point: null,
  responsible: '',
  contractId,
  foundOn: '2026-12-31',
  due: '',
  fixedOn: '',
  claimedOn: '',
  acceptedOn: '',
  photos: [photo],
});
function house(): DocumentData {
  let project = createProject({ name: 'Tajný dům' }, ids);
  project = execute(project, addFloor({ name: '1.NP' }), { ids, actor: 'user' }).state;
  const photo = file('defects', 1);
  return {
    project: {
      ...project,
      materialPricesCzk: { cihla: 20 },
      defects: [defect(photo, contract)],
    },
    assets: { [photo]: PHOTO },
  };
}
const withPhoto = (d: DocumentData, name: string): DocumentData => ({
  project: { ...d.project, defects: [...(d.project.defects ?? []), defect(name)] },
  assets: { ...d.assets, [name]: PHOTO },
});
const change = (d: DocumentData, patch: Partial<Project>): DocumentData => ({
  ...d,
  project: { ...d.project, ...patch } as Project,
});
const right = (plan: 'read' | 'write', records: string, money: string): AccessRights =>
  ({ plan, records, money, admin: false }) as AccessRights;
const ALL = right('write', 'write', 'write');
const CREW = right('read', 'write', 'none');

async function owner() {
  const doc = house();
  const { share } = await syncShare(await createShare(doc.project.id, 'Eva'), doc);
  return { doc, share };
}
async function invite(share: Share, rights: AccessRights, name = 'Petr') {
  const link = await savePerson(share, { name, rights, invite: true }, ORIGIN);
  return (await inviteFromHash(new URL(link!).hash))!;
}
async function received(share: Share, doc: DocumentData | null) {
  const r = await syncShare(share, doc);
  if (r.kind !== 'received') throw Error(r.kind);
  return r;
}
async function team(rights: AccessRights) {
  const eva = await owner();
  const petr = await received(await joinShare(await invite(eva.share, rights)), null);
  return { eva, petr };
}
const inviteHash = (data: Parameters<typeof inviteLink>[1]) =>
  new URL(inviteLink(ORIGIN, data)).hash;
const person = async (share: Share, name: string) =>
  (await listPeople(share)).find((p) => p.name === name)!;

it('odkaz drží klíč za #, vejde se do QR kódu a poškozený se pozná', async () => {
  const { room, keys: all } = await createShare(ids.next(), 'Eva');
  const { money, ...keys } = all;
  const data = { room, invite: newSecret(), keys };
  const link = new URL(inviteLink('https://elektrodesign.nejaky-ucet.workers.dev', data));
  expect(link.pathname + link.search).toBe('/');
  expect(() => qrMatrix(link.href)).not.toThrow();
  // z klíče záznamů jde odvodit výkres, ne peníze
  expect(await inviteFromHash(link.hash)).toEqual(data);
  expect(await inviteFromHash(inviteHash({ ...data, keys: all }))).toEqual({ ...data, keys: all });
  expect(money).not.toBe(keys.records);
  expect(await inviteFromHash(link.hash.slice(0, -3))).toBeNull();
  expect(await inviteFromHash('#sdileni=')).toBeNull();
});

it('spoluvlastník dostane stejnou stavbu a server z ní nic nepřečte', async () => {
  const { eva, petr } = await team(ALL);
  expect(petr.doc).toEqual(eva.doc);
  expect(petr.conflicts).toEqual([]);
  const { rows } = server.open(eva.share.room);
  const stored = JSON.stringify([...rows], (_, v) =>
    v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : v,
  );
  const secrets = ['Tajný', 'project.json', 'defects', 'Eva', 'Petr'];
  for (const s of [...secrets, ...Object.values(eva.share.keys), eva.share.secret])
    expect(stored).not.toContain(s);
  expect((await syncShare(petr.share, petr.doc)).kind).toBe('same');
});

it('řemeslník vidí výkres a vady, k penězům nemá ani klíč', async () => {
  const { eva, petr } = await team(CREW);
  expect(petr.share.keys).toEqual({ plan: expect.any(String), records: expect.any(String) });
  expect(petr.doc.project).not.toHaveProperty('materialPricesCzk');
  expect(petr.doc.project.defects![0]!.contractId).toBeNull();
  expect(petr.doc.project.floors).toEqual(eva.doc.project.floors);
  expect(petr.doc.assets).toEqual(eva.doc.assets);
  // jeho vada se k majiteli dostane a odkaz na smlouvu ani ceny nezmizí
  const work = withPhoto(petr.doc, file('defects', 2));
  expect((await syncShare(petr.share, work)).kind).toBe('sent');
  const { news } = await findNews(eva.share);
  expect(news).toEqual([{ part: 'records', by: petr.share.member }]);
  const back = await received(eva.share, eva.doc);
  expect(back.doc.project.defects).toHaveLength(2);
  expect(back.doc.project.defects![0]!.contractId).toBe(contract);
  expect(back.doc.project.materialPricesCzk).toEqual({ cihla: 20 });
  expect(back.doc.assets[file('defects', 2)]).toEqual(PHOTO);
});

it('změna bez práva se neodešle a vrátí se stav ze serveru', async () => {
  const { eva, petr } = await team(CREW);
  const r = await received(petr.share, change(petr.doc, { name: 'Přepsáno' }));
  expect(r.doc.project.name).toBe('Tajný dům');
  expect((await findNews(eva.share)).news).toEqual([]);
});

it('současné úpravy různých lidí se spojí a skončí u všech stejně', async () => {
  const { eva, petr } = await team(ALL);
  const work = change(withPhoto(petr.doc, file('defects', 2)), { mainBreakerA: 25 });
  const sent = await syncShare(petr.share, work);
  const back = await received(eva.share, change(eva.doc, { name: 'Nový název' }));
  expect(back.conflicts).toEqual([]);
  expect(back.doc.project).toMatchObject({ name: 'Nový název', mainBreakerA: 25 });
  const last = await received(sent.share, work);
  expect(last.doc.project).toEqual(back.doc.project);
  expect((await findNews(last.share)).news).toEqual([]);
});

it('hotovou fotku podruhé neposílá a nezměněnou část nepřepisuje', async () => {
  const { doc, share } = await owner();
  const one = withPhoto(doc, file('defects', 3));
  const next = await syncShare(share, one);
  calls = [];
  await syncShare(next.share, change(one, { name: 'Jinak' }));
  expect(calls.filter((c) => c.startsWith('PUT'))).toEqual(['PUT plan/doc']);
});

it('cizí zápis uprostřed přenosu nic nepřepíše', async () => {
  const { eva, petr } = await team(ALL);
  const real = globalThis.fetch;
  let once = true;
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (once && init?.method === 'PUT') {
      once = false;
      await syncShare(petr.share, change(petr.doc, { mainBreakerA: 25 }));
    }
    return real(path, init);
  });
  const r = await received(eva.share, change(eva.doc, { name: 'Dům 2' }));
  expect(r.doc.project).toMatchObject({ name: 'Dům 2', mainBreakerA: 25 });
});

it('ztracená odpověď na první odeslání sdílení nezablokuje', async () => {
  const doc = house();
  const share = await createShare(doc.project.id, 'Eva');
  await syncShare(share, doc);
  await syncShare(share, change(doc, { name: 'Dům 3' }));
  const petr = await received(await joinShare(await invite(share, ALL)), null);
  expect(petr.doc.project).toEqual({ ...doc.project, name: 'Dům 3' });
});

it('odebrané právo skryje část, nové přijde s novým odkazem', async () => {
  const { eva, petr } = await team(ALL);
  const { id } = await person(eva.share, 'Petr');
  await savePerson(eva.share, { id, rights: CREW, invite: false }, ORIGIN);
  const less = await received(petr.share, change(petr.doc, { mainBreakerA: 32 }));
  expect(less.share.rights).toEqual(CREW);
  expect(less.doc.project).not.toHaveProperty('materialPricesCzk');
  expect(less.doc.project.mainBreakerA).toBeNull();
  // majiteli se tím nic neztratí
  expect((await syncShare(eva.share, eva.doc)).kind).toBe('same');

  const jan = await received(await joinShare(await invite(eva.share, CREW, 'Jan')), null);
  const { id: janId } = await person(eva.share, 'Jan');
  const more = right('read', 'write', 'read');
  await savePerson(eva.share, { id: janId, rights: more, invite: false }, ORIGIN);
  const wait = await syncShare(jan.share, jan.doc);
  expect(waitingForLink(wait.share)).toBe(true);
  const link = await savePerson(eva.share, { id: janId, rights: more, invite: true }, ORIGIN);
  const again = await joinShare((await inviteFromHash(new URL(link!).hash))!);
  const full = await received({ ...again, parts: wait.share.parts }, jan.doc);
  expect(full.doc.project).toEqual(eva.doc.project);
});

it('odebraný člověk, konec sdílení, výpadek a poškozená data mají vlastní chybu', async () => {
  const { eva, petr } = await team(CREW);
  await expect(savePerson(petr.share, { rights: ALL, invite: true, name: 'X' }, ORIGIN))
    .rejects //
    .toMatchObject({ code: 'denied' });
  await removePerson(eva.share, (await person(eva.share, 'Petr')).id);
  await expect(syncShare(petr.share, petr.doc)).rejects.toMatchObject({ code: 'removed' });
  const used = await invite(eva.share, CREW, 'Jan');
  const { rows } = server.open(eva.share.room);
  for (const [k, v] of [...rows])
    if (k.startsWith('plan/doc/'))
      rows.set(
        k,
        (v as Uint8Array).map((n) => n ^ 1),
      );
  await expect(syncShare(await joinShare(used), null)).rejects.toMatchObject({ code: 'damaged' });
  await expect(joinShare({ ...used, invite: newSecret() })).rejects.toMatchObject({
    code: 'invite',
  });
  await endShare(eva.share);
  await expect(syncShare(eva.share, eva.doc)).rejects.toMatchObject({ code: 'gone' });
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError()));
  await expect(findNews(eva.share)).rejects.toMatchObject({ code: 'offline' });
});
