/**
 * Přenos stavby mezi zařízeními. Server drží jen zašifrované bajty: klíč zůstává v odkazu za `#`,
 * který prohlížeč neodesílá, a adresa úložiště je z klíče odvozená, takže ho z ní nejde zjistit.
 *
 * /api/share/<id>/doc   GET (ETag, 304), PUT s If-Match nebo If-None-Match: *, DELETE smaže vše
 * /api/share/<id>/<otisk>  GET, HEAD a PUT přílohy; obsah pod otiskem se nemění
 */
export interface ShareStorage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<unknown>;
  deleteAll(): Promise<void>;
  setAlarm(at: number): Promise<void>;
}
export interface Shares {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(req: Request): Promise<Response> };
}

/** Hodnota v úložišti smí mít nejvýš 2 MB. */
const PART = 1024 * 1024;
export const MAX_BLOB = 40 * PART;
export const MAX_TOTAL = 500 * PART;
/** Stavba, na kterou půl roku nikdo nesáhl, se smaže sama. */
const KEEP_MS = 180 * 24 * 3600 * 1000;

interface Blob {
  version: string;
  size: number;
  parts: number;
}
const reply = (status: number, headers?: Record<string, string>) =>
  new Response(null, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

export class SharedProject {
  private storage: ShareStorage;
  /** Zápisy se potvrzují po jednom, jinak by dva souběžné prošly oba. */
  private queue: Promise<unknown> = Promise.resolve();
  constructor(state: { storage: ShareStorage }) {
    this.storage = state.storage;
  }
  alarm() {
    return this.storage.deleteAll();
  }
  private async drop(name: string, blob: Blob) {
    for (let i = 0; i < blob.parts; i++) await this.storage.delete(`${name}/${blob.version}/${i}`);
  }
  async fetch(req: Request): Promise<Response> {
    const name = new URL(req.url).pathname.split('/').at(-1)!;
    const s = this.storage;
    const old = await s.get<Blob>(`meta/${name}`);
    const tag = old && `"${old.version}"`;
    if (req.method === 'HEAD') return reply(old ? 200 : 404);
    if (req.method === 'GET') {
      if (!old) return reply(404);
      await s.setAlarm(Date.now() + KEEP_MS);
      if (req.headers.get('If-None-Match') === tag) return reply(304, { ETag: tag! });
      let i = 0;
      const body = new ReadableStream<Uint8Array>({
        pull: async (out) => {
          if (i >= old.parts) return out.close();
          const part = await s.get<Uint8Array>(`${name}/${old.version}/${i++}`);
          // novější verze mezitím nahradila čtenou
          if (part) out.enqueue(part);
          else out.error(new Error('changed'));
        },
      });
      return new Response(body, {
        headers: {
          'Cache-Control': 'no-store',
          'Content-Type': 'application/octet-stream',
          ETag: tag!,
        },
      });
    }
    if (req.method === 'DELETE' && name === 'doc') {
      await s.deleteAll();
      return reply(204);
    }
    if (req.method !== 'PUT') return reply(405, { Allow: 'GET, HEAD, PUT, DELETE' });
    const allowed = (now: string | undefined) =>
      name !== 'doc' ||
      (now ? req.headers.get('If-Match') === now : req.headers.get('If-None-Match') === '*');
    if (!allowed(tag)) return reply(412, tag ? { ETag: tag } : undefined);
    if (name !== 'doc' && old) return reply(204, { ETag: tag! });
    const reader = req.body?.getReader();
    if (!reader) return reply(400);
    const blob: Blob = { version: crypto.randomUUID(), size: 0, parts: 0 };
    const total = (await s.get<number>('total')) ?? 0;
    let rest = new Uint8Array(PART);
    let used = 0;
    const flush = async () => {
      if (!used) return;
      await s.put(`${name}/${blob.version}/${blob.parts++}`, rest.slice(0, used));
      used = 0;
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        blob.size += value.length;
        if (blob.size > MAX_BLOB || total - (old?.size ?? 0) + blob.size > MAX_TOTAL) {
          await reader.cancel();
          await this.drop(name, blob);
          return reply(413);
        }
        for (let at = 0; at < value.length;) {
          const n = Math.min(PART - used, value.length - at);
          rest.set(value.subarray(at, at + n), used);
          used += n;
          at += n;
          if (used === PART) await flush();
        }
      }
      await flush();
    } catch {
      await this.drop(name, blob);
      return reply(400);
    }
    rest = new Uint8Array(0);
    const saved = this.queue.then(() => this.commit(name, old, blob));
    this.queue = saved.catch(() => undefined);
    return saved;
  }
  private async commit(name: string, old: Blob | undefined, blob: Blob) {
    const s = this.storage;
    // během čtení těla mohlo zapsat druhé zařízení
    const now = await s.get<Blob>(`meta/${name}`);
    if (now?.version !== old?.version) {
      await this.drop(name, blob);
      return name === 'doc'
        ? reply(412, now ? { ETag: `"${now.version}"` } : undefined)
        : reply(204);
    }
    await s.put(`meta/${name}`, blob);
    await s.put('total', ((await s.get<number>('total')) ?? 0) - (old?.size ?? 0) + blob.size);
    await s.setAlarm(Date.now() + KEEP_MS);
    if (old) await this.drop(name, old);
    return reply(204, { ETag: `"${blob.version}"` });
  }
}

export async function shareRequest(req: Request, shares?: Shares): Promise<Response> {
  const url = new URL(req.url);
  if (!shares) return reply(503);
  const origin = req.headers.get('Origin');
  // čtení posílá prohlížeč bez Origin, zápis z cizí stránky ne
  if (origin ? origin !== url.origin : !['GET', 'HEAD'].includes(req.method)) return reply(403);
  const match = /^\/api\/share\/([a-f0-9]{64})\/(doc|[a-f0-9]{64})$/.exec(url.pathname);
  if (!match) return reply(404);
  return shares.get(shares.idFromName(match[1]!)).fetch(req);
}
