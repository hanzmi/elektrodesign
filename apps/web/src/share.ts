import {
  type AccessRights,
  type MergeConflict,
  type MoneyLinks,
  type PartData,
  type Project,
  SHARE_PARTS,
  type SharePart,
  allows,
  emptyPart,
  joinParts,
  mergeParts,
  restrictedModels,
  splitPart,
} from '@ed/core';
import { loadEdc, parseProject, saveEdc, stableStringify, usedAssets } from '@ed/io';
import type { MemberInfo } from '../../../worker/share';
import type { DocumentData } from './db';

/**
 * Sdílení stavby s lidmi a mezi zařízeními. Vše se šifruje v prohlížeči, server dostane jen
 * nečitelné bajty a hlídá práva. Klíče částí jsou v odkazu za `#`; tu část adresy prohlížeč na
 * server neposílá.
 */
export type PartKeys = Partial<Record<SharePart, string>>;
export interface Share {
  projectId: string;
  room: string;
  /** Kdo jsem a heslo tohoto zařízení. */
  member: string;
  secret: string;
  keys: PartKeys;
  rights: AccessRights;
  /** Poslední přenesený stav části; chybí = tato část tu ještě nebyla. */
  parts: Partial<Record<SharePart, { version: string; base: Uint8Array }>>;
  syncedAt: string | null;
}
export type SyncResult =
  | { kind: 'same' | 'sent'; share: Share }
  /** `doc` je nová podoba stavby pro toto zařízení. */
  | { kind: 'received'; share: Share; doc: DocumentData; conflicts: MergeConflict[] };

/**
 * offline = bez spojení, gone = sdílení skončilo, removed = přístup odebrán, invite = pozvánka
 * neplatí, denied = na to není právo, clash = verze nejdou spojit, full = moc dat.
 */
export type ShareErrorCode =
  'offline' | 'gone' | 'removed' | 'invite' | 'denied' | 'clash' | 'full' | 'damaged' | 'server';
export class ShareError extends Error {
  constructor(readonly code: ShareErrorCode) {
    super(code);
  }
}
const CODES: Record<number, ShareErrorCode> = {
  401: 'removed',
  403: 'denied',
  410: 'gone',
  413: 'full',
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const hex = (b: ArrayBuffer) =>
  Array.from(new Uint8Array(b), (n) => n.toString(16).padStart(2, '0')).join('');
const base64 = (b: Uint8Array) =>
  btoa(Array.from(b, (n) => String.fromCharCode(n)).join(''))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');
const unbase64 = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
function concat(...all: Uint8Array[]) {
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
const digest = (...parts: (string | Uint8Array)[]) =>
  crypto.subtle.digest(
    'SHA-256',
    concat(...parts.map((p) => (typeof p === 'string' ? encoder.encode(p) : p))),
  );

/** 16 náhodných bajtů jako 22 znaků: heslo, pozvánka nebo klíč. */
export const newSecret = () => base64(crypto.getRandomValues(new Uint8Array(16)));

const HASH = '#sdileni=';
export interface Invite {
  room: string;
  invite: string;
  keys: PartKeys;
}
const short = async (...from: string[]) =>
  base64(new Uint8Array(await digest(...from)).slice(0, 16));
/**
 * Klíče jdou odvodit jen směrem dolů: peníze → záznamy → výkres → adresa stavby. Odkaz tak nese
 * jediný klíč a vejde se do QR kódu.
 */
async function keysFrom(top: SharePart, key: string): Promise<{ room: string; keys: PartKeys }> {
  const keys: PartKeys = {};
  for (let i = SHARE_PARTS.indexOf(top); i >= 0; i--) {
    keys[SHARE_PARTS[i]!] = key;
    key = await short('next:', key);
  }
  return { room: key, keys };
}
export function inviteLink(origin: string, { invite, keys }: Pick<Invite, 'invite' | 'keys'>) {
  const top = SHARE_PARTS.filter((p) => keys[p]).length - 1;
  const body = [invite, keys[SHARE_PARTS[top]!]!].map(unbase64);
  return `${origin}/${HASH}${base64(concat(new Uint8Array([top]), ...body))}`;
}
export const isInvite = (hash: string) => hash.startsWith(HASH);
/** Pozvánka z adresy; null = odkaz je neúplný. */
export async function inviteFromHash(hash: string): Promise<Invite | null> {
  const text = hash.slice(HASH.length);
  if (!isInvite(hash) || !/^[A-Za-z0-9_-]{44}$/.test(text)) return null;
  const raw = unbase64(text);
  const top = SHARE_PARTS[raw[0]!];
  if (!top) return null;
  return {
    invite: base64(raw.slice(1, 17)),
    ...(await keysFrom(top, base64(raw.slice(17)))),
  };
}

type Access = Pick<Share, 'room'> & Partial<Pick<Share, 'member' | 'secret'>>;
async function send(access: Access, path: string, init: RequestInit = {}, may: number[] = []) {
  const headers = new Headers(init.headers);
  if (access.member) headers.set('Authorization', `Bearer ${access.member}.${access.secret}`);
  let r: Response;
  try {
    r = await fetch(`/api/share/${access.room}${path}`, {
      cache: 'no-store',
      ...init,
      headers: Object.fromEntries(headers),
    });
  } catch {
    throw new ShareError('offline');
  }
  if (r.ok || may.includes(r.status)) return r;
  throw new ShareError(CODES[r.status] ?? 'server');
}
const post = (body: unknown, method = 'POST'): RequestInit => ({
  method,
  body: JSON.stringify(body),
});
const bytes = async (r: Response) => new Uint8Array(await r.arrayBuffer());

/** Šifra jedné části stavby. */
async function cipher(room: string, part: string, key: string) {
  const aes = await crypto.subtle.importKey('raw', await digest('aes:', key), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
  /** Jméno bajtů je součástí šifry, takže server nemůže zaměnit jednu přílohu za jinou. */
  const about = (name: string) => encoder.encode(`${room}/${part}/${name}`);
  return {
    async seal(name: string, data: Uint8Array) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const body = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: about(name) },
        aes,
        data as BufferSource,
      );
      return concat(iv, new Uint8Array(body));
    },
    async unseal(name: string, data: Uint8Array) {
      try {
        return new Uint8Array(
          await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: data.slice(0, 12), additionalData: about(name) },
            aes,
            data.slice(12) as BufferSource,
          ),
        );
      } catch {
        throw new ShareError('damaged');
      }
    },
    /** Jméno přílohy na serveru: otisk s klíčem, takže se z něj nepozná ani shodný soubor. */
    nameOf: async (path: string, data: Uint8Array) => hex(await digest('asset:', key, path, data)),
  };
}
type Cipher = Awaited<ReturnType<typeof cipher>>;

interface Packed extends PartData {
  /** Přílohy části a jejich jména na serveru. */
  files: Record<string, string>;
}
/** Obsah `doc`: hlavička s přílohami a odkazy na peníze, za ní stavba jako .edc bez příloh. */
function pack({ project, links, files }: Packed) {
  const head = encoder.encode(JSON.stringify({ files, links }));
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, head.length);
  return concat(size, head, saveEdc(project, { savedAt: '2026-01-01T00:00:00.000Z' }));
}
function unpack(raw: Uint8Array): Packed {
  const n = new DataView(raw.buffer, raw.byteOffset).getUint32(0);
  const head = JSON.parse(decoder.decode(raw.slice(4, 4 + n))) as {
    files: Record<string, string>;
    links: MoneyLinks;
  };
  // novější verze aplikace u někoho jiného: chybu ukáže volající stejně jako u souboru
  return { ...head, project: loadEdc(raw.slice(4 + n)).project };
}
const samePart = (a: PartData, b: PartData) =>
  stableStringify([a.project, a.links]) === stableStringify([b.project, b.links]);

/** Části, které jde číst: je na ně právo i klíč. */
export const readable = (share: Pick<Share, 'rights' | 'keys'>) =>
  SHARE_PARTS.filter((p) => share.rights[p] !== 'none' && share.keys[p]);
/** Právo na část už je, ale klíč k ní přijde až s novým odkazem. */
export const waitingForLink = (share: Pick<Share, 'rights' | 'keys'>) =>
  SHARE_PARTS.some((p) => share.rights[p] !== 'none' && !share.keys[p]);

const rightsOf = (r: Response): AccessRights | null =>
  JSON.parse(r.headers.get('X-Share-Rights') ?? 'null') as AccessRights | null;
const since = (share: Share, part: SharePart): RequestInit => {
  const version = share.parts[part]?.version;
  return version ? { headers: { 'If-None-Match': version } } : {};
};
/** Výkres smí číst každý, takže jeho odpověď vždy řekne platná práva. */
async function readPart(share: Share, part: SharePart) {
  const r = await send(share, `/${part}/doc`, since(share, part), [304, 404]);
  return { r, share: { ...share, rights: rightsOf(r) ?? share.rights } };
}

export interface News {
  part: SharePart;
  /** Kdo část naposledy změnil. */
  by: string | null;
}
/** Co je na serveru jinak, než z čeho vychází toto zařízení. Nic nemění. */
export async function findNews(share: Share): Promise<{ news: News[]; rights: AccessRights }> {
  const news: News[] = [];
  for (const part of SHARE_PARTS) {
    if (!readable(share).includes(part)) continue;
    const { r, share: now } = await readPart(share, part);
    share = now;
    await r.body?.cancel();
    if (r.ok) news.push({ part, by: r.headers.get('X-Share-By') });
  }
  return { news, rights: share.rights };
}

/** Založí sdílení. Stavbu odešle až první `syncShare`. */
export async function createShare(projectId: string, name: string): Promise<Share> {
  const share: Share = {
    projectId,
    ...(await keysFrom('money', newSecret())),
    member: newSecret(),
    secret: newSecret(),
    rights: { plan: 'write', records: 'write', money: 'write', admin: true },
    parts: {},
    syncedAt: null,
  };
  const { member: id, secret, room } = share;
  await send({ room }, '', post({ id, secret, name: await sealName(share, id, name) }));
  return share;
}
/** Vymění pozvánku za přístup tohoto zařízení. Stavbu načte až `syncShare` bez místních dat. */
export async function joinShare({ room, invite, keys }: Invite): Promise<Share> {
  const secret = newSecret();
  const r = await send({ room }, '/join', post({ invite, secret }), [404]);
  if (r.status === 404) throw new ShareError('invite');
  const { id, rights } = (await r.json()) as { id: string; rights: AccessRights };
  return { projectId: '', room, member: id, secret, keys, rights, parts: {}, syncedAt: null };
}
export async function endShare(share: Share): Promise<void> {
  await send(share, '', { method: 'DELETE' });
}

export interface Person extends MemberInfo {
  me: boolean;
}
const nameCipher = (share: Pick<Share, 'room' | 'keys'>) =>
  cipher(share.room, 'members', share.keys.plan!);
const sealName = async (share: Pick<Share, 'room' | 'keys'>, id: string, name: string) =>
  base64(await (await nameCipher(share)).seal(id, encoder.encode(name.trim().slice(0, 100))));
export async function listPeople(share: Share): Promise<Person[]> {
  const r = await send(share, '/members');
  const { me, members } = (await r.json()) as { me: string; members: MemberInfo[] };
  const names = await nameCipher(share);
  return Promise.all(
    members.map(async (m) => ({
      ...m,
      me: m.id === me,
      name: await names.unseal(m.id, unbase64(m.name)).then(
        (b) => decoder.decode(b),
        () => '?',
      ),
    })),
  );
}
/**
 * Přidá člověka nebo změní jeho údaje. S `invite` vrátí nový odkaz; nese jen klíče částí, na které
 * má ten člověk právo.
 */
export async function savePerson(
  share: Share,
  person: { id?: string; name?: string; rights: AccessRights; invite: boolean },
  origin: string,
): Promise<string | null> {
  const id = person.id ?? newSecret();
  const invite = person.invite ? newSecret() : undefined;
  const body = {
    ...(share.rights.admin && { rights: person.rights }),
    ...(person.name !== undefined && { name: await sealName(share, id, person.name) }),
    ...(invite && { invite }),
  };
  await send(share, `/members/${id}`, post(body, 'PUT'));
  if (!invite) return null;
  const keys = Object.fromEntries(
    readable({ keys: share.keys, rights: person.rights }).map((p) => [p, share.keys[p]!]),
  );
  return inviteLink(origin, { invite, keys });
}
export async function removePerson(share: Share, id: string): Promise<void> {
  await send(share, `/members/${id}`, { method: 'DELETE' });
}

async function upload(
  share: Share,
  part: SharePart,
  { seal }: Cipher,
  files: Record<string, string>,
  assets: Readonly<Record<string, Uint8Array>>,
) {
  for (const [path, name] of Object.entries(files)) {
    const at = `/${part}/${name}`;
    if (!assets[path] || (await send(share, at, { method: 'HEAD' }, [404])).ok) continue;
    const body = (await seal(name, assets[path])) as BodyInit;
    await send(share, at, { method: 'PUT', body });
  }
}

/**
 * Pošle místní změny a spojí je s cizími, každou část zvlášť. Část bez práva zápisu se bere vždy
 * ze serveru. `mine` null = na tomto zařízení stavba ještě není.
 */
export async function syncShare(
  share: Share,
  mine: DocumentData | null,
  now = new Date(),
): Promise<SyncResult> {
  let doc = mine;
  const conflicts: MergeConflict[] = [];
  // cizí zápis uprostřed přenosu: zkusit znovu s jeho verzí
  for (let i = 0; i < 4; i++) {
    const merged: Partial<Record<SharePart, Packed>> = {};
    const ciphers: Partial<Record<SharePart, Cipher>> = {};
    const toSend: SharePart[] = [];
    const assets = { ...doc?.assets };
    const seen: Share['parts'] = {};
    for (const part of SHARE_PARTS) {
      if (!readable(share).includes(part)) continue;
      const code = (ciphers[part] = await cipher(share.room, part, share.keys[part]!));
      const got = await readPart(share, part);
      share = got.share;
      // právo mohlo mezitím zaniknout; část bez práva se do stavby nesmí vrátit
      if (share.rights[part] === 'none') continue;
      const old = share.parts[part];
      const local = doc && splitPart(doc.project, part);
      const base = old ? unpack(old.base) : null;
      if (got.r.ok) {
        const raw = await code.unseal('doc', await bytes(got.r));
        seen[part] = { version: got.r.headers.get('ETag')!, base: raw };
      } else if (got.r.status === 304) seen[part] = old!;
      const theirs = seen[part] ? unpack(seen[part].base) : null;
      if (!theirs && !doc) throw new ShareError(part === 'plan' ? 'gone' : 'server');
      const id = (doc?.project ?? theirs!.project).id;
      const canWrite = allows(share.rights, part);
      const blank = emptyPart(id);
      let next: PartData = theirs ?? blank;
      if (canWrite && local) {
        const r = mergeParts(base ?? blank, local, theirs ?? base ?? blank);
        next = r.data;
        conflicts.push(...r.conflicts);
      }
      for (const [path, name] of Object.entries(theirs?.files ?? {})) {
        const have = assets[path];
        if (have && (await code.nameOf(path, have)) === name) continue;
        const r = await send(share, `/${part}/${name}`);
        assets[path] = await code.unseal(name, await bytes(r));
      }
      const files: Record<string, string> = {};
      // model bez práva na předání se ostatním neposílá, ve stavbě po něm zůstane obálka
      const own = new Set(restrictedModels(next.project).map((m) => m.assetId));
      for (const [path, data] of Object.entries(usedAssets(next.project, assets)))
        if (!own.has(path)) files[path] = await code.nameOf(path, data);
      merged[part] = { ...next, files };
      if (canWrite && (!theirs || !samePart(next, theirs))) toSend.push(part);
    }
    let project: Project;
    try {
      project = parseProject(joinParts({ ...merged, plan: merged.plan! }));
    } catch {
      throw new ShareError('clash');
    }
    doc = { project, assets };
    share = { ...share, parts: seen };
    let again = false;
    for (const part of toSend) {
      const data = merged[part]!;
      const code = ciphers[part]!;
      // přílohy napřed, aby stavba na serveru nikdy neodkazovala na něco, co tam není
      await upload(share, part, code, data.files, assets);
      const raw = pack(data);
      const version = seen[part]?.version;
      const put = await send(
        share,
        `/${part}/doc`,
        {
          method: 'PUT',
          body: (await code.seal('doc', raw)) as BodyInit,
          headers: version ? { 'If-Match': version } : { 'If-None-Match': '*' },
        },
        [412],
      );
      if (put.status === 412) again = true;
      else seen[part] = { version: put.headers.get('ETag')!, base: raw };
    }
    if (again) continue;
    share = { ...share, projectId: project.id, syncedAt: now.toISOString() };
    if (!mine || stableStringify(project) !== stableStringify(mine.project))
      return { kind: 'received', share, doc, conflicts };
    return { kind: toSend.length ? 'sent' : 'same', share };
  }
  throw new ShareError('server');
}
