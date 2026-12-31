import { type MergeConflict, type Project, mergeProjects } from '@ed/core';
import { loadEdc, parseProject, saveEdc, stableStringify, usedAssets } from '@ed/io';
import type { DocumentData } from './db';

/**
 * Přenos stavby mezi zařízeními. Vše se šifruje v prohlížeči, server dostane jen nečitelné bajty.
 * Klíč je v odkazu za `#`; tu část adresy prohlížeč na server neposílá.
 */
export interface Share {
  projectId: string;
  /** 32 náhodných bajtů v base64url. */
  key: string;
  /** Verze na serveru, ze které vychází `base`; null = na serveru ještě nic není. */
  version: string | null;
  /** Stavba bez příloh, jak byla při posledním přenosu. */
  base: Uint8Array | null;
  syncedAt: string | null;
}
export type SyncResult =
  | { kind: 'same' | 'sent'; share: Share }
  /** `doc` je nová podoba stavby pro toto zařízení. */
  | { kind: 'received'; share: Share; doc: DocumentData; conflicts: MergeConflict[] };

/** offline = bez spojení, gone = sdílení skončilo, clash = verze nejdou spojit, full = moc dat. */
export type ShareErrorCode = 'offline' | 'gone' | 'clash' | 'full' | 'damaged' | 'server';
export class ShareError extends Error {
  constructor(readonly code: ShareErrorCode) {
    super(code);
  }
}

const HASH = '#sdileni=';
const encoder = new TextEncoder();
const hex = (b: ArrayBuffer) =>
  Array.from(new Uint8Array(b), (n) => n.toString(16).padStart(2, '0')).join('');
const digest = (...parts: (string | Uint8Array)[]) => {
  const all = parts.map((p) => (typeof p === 'string' ? encoder.encode(p) : p));
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return crypto.subtle.digest('SHA-256', out);
};

export function newShareKey(): string {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...raw))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');
}
export const shareLink = (origin: string, key: string) => `${origin}/${HASH}${key}`;
/** Klíč z odkazu; null = adresa ke sdílení nevede. */
export const keyFromHash = (hash: string) =>
  new RegExp(`^${HASH}([A-Za-z0-9_-]{43})$`).exec(hash)?.[1] ?? null;

async function open(key: string) {
  const [id, secret] = await Promise.all([digest('id:', key), digest('aes:', key)]);
  const room = hex(id);
  const aes = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
  /** Jméno bajtů je součástí šifry, takže server nemůže zaměnit jednu přílohu za jinou. */
  const about = (name: string) => encoder.encode(`${room}/${name}`);
  return {
    async seal(name: string, data: Uint8Array) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const body = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: about(name) },
        aes,
        data as BufferSource,
      );
      const out = new Uint8Array(12 + body.byteLength);
      out.set(iv);
      out.set(new Uint8Array(body), 12);
      return out;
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
    async send(name: string, init: RequestInit = {}, may: number[] = []) {
      let r: Response;
      try {
        r = await fetch(`/api/share/${room}/${name}`, { cache: 'no-store', ...init });
      } catch {
        throw new ShareError('offline');
      }
      if (r.ok || may.includes(r.status)) return r;
      throw new ShareError(r.status === 413 ? 'full' : r.status === 404 ? 'gone' : 'server');
    },
  };
}
type Room = Awaited<ReturnType<typeof open>>;

/** Zašifrovaný obsah `doc`: stavba bez příloh a seznam příloh s jejich jmény na serveru. */
async function pack(room: Room, doc: DocumentData) {
  const edc = saveEdc(doc.project, { savedAt: '2026-01-01T00:00:00.000Z' });
  const files: Record<string, string> = {};
  for (const [path, data] of Object.entries(usedAssets(doc.project, doc.assets)))
    files[path] = await room.nameOf(path, data);
  const head = encoder.encode(JSON.stringify(files));
  const out = new Uint8Array(4 + head.length + edc.length);
  new DataView(out.buffer).setUint32(0, head.length);
  out.set(head, 4);
  out.set(edc, 4 + head.length);
  return { edc, files, body: await room.seal('doc', out) };
}
async function unpack(room: Room, body: Uint8Array) {
  const raw = await room.unseal('doc', body);
  const n = new DataView(raw.buffer).getUint32(0);
  const files = JSON.parse(new TextDecoder().decode(raw.slice(4, 4 + n))) as Record<string, string>;
  // novější verze aplikace na druhém zařízení: chybu ukáže volající stejně jako u souboru
  return { project: loadEdc(raw.slice(4 + n)).project, files };
}
const bytes = async (r: Response) => new Uint8Array(await r.arrayBuffer());

async function upload(room: Room, doc: DocumentData, files: Record<string, string>) {
  for (const [path, name] of Object.entries(files)) {
    if ((await room.send(name, { method: 'HEAD' }, [404])).ok) continue;
    const body = await room.seal(name, doc.assets[path]!);
    await room.send(name, { method: 'PUT', body: body as BodyInit });
  }
}
async function download(
  room: Room,
  files: Record<string, string>,
  have: Readonly<Record<string, Uint8Array>>,
) {
  const out: Record<string, Uint8Array> = {};
  for (const [path, name] of Object.entries(files)) {
    const mine = have[path];
    out[path] =
      mine && (await room.nameOf(path, mine)) === name
        ? mine
        : await room.unseal(name, await bytes(await room.send(name)));
  }
  return out;
}

/** Je na serveru jiná verze, než ze které vychází toto zařízení? Nic nemění. */
export async function hasNews(share: Share): Promise<boolean> {
  const room = await open(share.key);
  const r = await room.send('doc', headers(share.version), [304]);
  await r.body?.cancel();
  return r.status !== 304;
}
const headers = (version: string | null): RequestInit =>
  version ? { headers: { 'If-None-Match': version } } : {};

/** Načte sdílenou stavbu na nové zařízení. */
export async function joinShare(key: string, now = new Date()): Promise<SyncResult> {
  const room = await open(key);
  const r = await room.send('doc');
  const { project, files } = await unpack(room, await bytes(r));
  return {
    kind: 'received',
    doc: { project, assets: await download(room, files, {}) },
    conflicts: [],
    share: {
      projectId: project.id,
      key,
      version: r.headers.get('ETag'),
      base: saveEdc(project),
      syncedAt: now.toISOString(),
    },
  };
}

export async function endShare(share: Share): Promise<void> {
  await (await open(share.key)).send('doc', { method: 'DELETE' });
}

const equal = (a: Project, b: Project) => stableStringify(a) === stableStringify(b);

/** Pošle místní změny a spojí je s těmi z druhého zařízení. */
export async function syncShare(
  share: Share,
  mine: DocumentData,
  now = new Date(),
): Promise<SyncResult> {
  const room = await open(share.key);
  // zápis druhého zařízení uprostřed přenosu: zkusit znovu s jeho verzí
  for (let i = 0; i < 4; i++) {
    let doc = mine;
    let version = share.version;
    let conflicts: MergeConflict[] = [];
    let news = false;
    let upToDate = false;
    if (share.version && share.base) {
      const r = await room.send('doc', headers(share.version), [304]);
      const base = loadEdc(share.base).project;
      if (r.status === 304) upToDate = equal(base, mine.project);
      else {
        version = r.headers.get('ETag');
        const theirs = await unpack(room, await bytes(r));
        const merged = mergeProjects(base, mine.project, theirs.project);
        let project: Project;
        try {
          project = parseProject(merged.project);
        } catch {
          throw new ShareError('clash');
        }
        conflicts = merged.conflicts;
        doc = {
          project,
          assets: { ...mine.assets, ...(await download(room, theirs.files, mine.assets)) },
        };
        news = !equal(project, mine.project);
        upToDate = equal(project, theirs.project);
      }
    }
    const { edc, files, body } = await pack(room, doc);
    if (!upToDate) {
      // přílohy napřed, aby stavba na serveru nikdy neodkazovala na něco, co tam není
      await upload(room, doc, files);
      const put = await room.send(
        'doc',
        {
          method: 'PUT',
          body: body as BodyInit,
          headers: version ? { 'If-Match': version } : { 'If-None-Match': '*' },
        },
        [412],
      );
      if (put.status === 412) {
        if (!version) {
          // první odeslání prošlo, jen se ztratila odpověď; odkaz ještě nikdo jiný nemá
          const sent = await room.send('doc');
          const { project } = await unpack(room, await bytes(sent));
          share = { ...share, version: sent.headers.get('ETag'), base: saveEdc(project) };
        }
        continue;
      }
      version = put.headers.get('ETag');
    }
    const next: Share = { ...share, version, base: edc, syncedAt: now.toISOString() };
    if (news) return { kind: 'received', share: next, doc, conflicts };
    return { kind: upToDate ? 'same' : 'sent', share: next };
  }
  throw new ShareError('server');
}
