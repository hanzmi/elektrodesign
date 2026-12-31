import {
  type Access,
  type AccessRights,
  SHARE_PARTS,
  type SharePart,
  fixRights,
} from '../packages/core/src/share-parts';

/**
 * Sdílená stavba pro víc lidí. Server drží jen zašifrované bajty: klíče částí jsou v odkazu za `#`,
 * který prohlížeč neodesílá. Hlídá, kdo smí kterou část číst a měnit. Hesla zná jen jako otisky,
 * jména lidí jsou zašifrovaná.
 *
 * /api/share/<stavba>               POST založí, DELETE smaže vše (správce)
 * /api/share/<stavba>/join          POST vymění pozvánku za přístup zařízení
 * /api/share/<stavba>/members       GET
 * /api/share/<stavba>/members/<kdo> PUT, DELETE
 * /api/share/<stavba>/<část>/doc    GET (ETag, 304), PUT s If-Match nebo If-None-Match: *
 * /api/share/<stavba>/<část>/<otisk>  GET, HEAD a PUT přílohy; obsah pod otiskem se nemění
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
const DAY_MS = 24 * 3600 * 1000;
export const INVITE_MS = 7 * DAY_MS;
const MAX_MEMBERS = 50;
/** Zařízení jednoho člověka; nejstarší vypadne. */
const MAX_DEVICES = 10;

interface Device {
  hash: string;
  seen: number;
}
interface Member {
  /** Zašifrované jméno. */
  name: string;
  rights: AccessRights;
  devices: Device[];
  /** Pozvánka platí, dokud s ní zařízení poprvé nenačte výkres. */
  invite?: { hash: string; until: number; device?: string };
}
type Members = Record<string, Member>;
/** Jak vidí člena ostatní. */
export interface MemberInfo {
  id: string;
  name: string;
  rights: AccessRights;
  devices: number;
  /** Poslední použití, ms; null = ještě se nepřipojil. */
  seen: number | null;
  /** Konec platnosti nepoužité pozvánky, ms. */
  invitedUntil: number | null;
}

interface Blob {
  version: string;
  by: string;
  size: number;
  parts: number;
}
const reply = (status: number, headers?: Record<string, string>) =>
  new Response(null, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' },
  });
async function hash(secret: string) {
  const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return Array.from(new Uint8Array(sum), (n) => n.toString(16).padStart(2, '0')).join('');
}
type Dict = Record<string, unknown>;
async function readBody(req: Request): Promise<Dict> {
  const text = await req.text();
  try {
    const body: unknown = text.length > 5000 ? null : JSON.parse(text);
    return typeof body === 'object' && body ? (body as Dict) : {};
  } catch {
    return {};
  }
}
const SECRET = /^[A-Za-z0-9_-]{22}$/;
const isSecret = (x: unknown): x is string => typeof x === 'string' && SECRET.test(x);
const isName = (x: unknown): x is string =>
  typeof x === 'string' && /^[A-Za-z0-9_-]{1,800}$/.test(x);
function parseRights(x: unknown): AccessRights | null {
  if (typeof x !== 'object' || !x) return null;
  const r = x as Dict;
  const ok = SHARE_PARTS.every((p) => ['none', 'read', 'write'].includes(r[p] as Access));
  if (!ok || typeof r['admin'] !== 'boolean') return null;
  return fixRights(r as unknown as AccessRights);
}
const admins = (m: Members) => Object.values(m).filter((x) => x.rights.admin).length;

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
  private lock<T>(run: () => Promise<T>): Promise<T> {
    const done = this.queue.then(run);
    this.queue = done.catch(() => undefined);
    return done;
  }
  private members = () => this.storage.get<Members>('members');
  /** Člen podle hlavičky Authorization: `Bearer <kdo>.<heslo zařízení>`. */
  private async who(req: Request, members: Members) {
    const [, id, secret] =
      /^Bearer ([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{22})$/.exec(
        req.headers.get('Authorization') ?? '',
      ) ?? [];
    const member = id && Object.hasOwn(members, id) ? members[id] : undefined;
    if (!id || !member || !secret) return null;
    const sum = await hash(secret);
    const device = member.devices.find((d) => d.hash === sum);
    return device ? { id, member, device: sum } : null;
  }
  async fetch(req: Request): Promise<Response> {
    const [first = '', second] = new URL(req.url).pathname.split('/').slice(4);
    if (!first && req.method === 'POST') return this.create(req);
    const members = await this.members();
    if (!members) return reply(410);
    if (first === 'join') return req.method === 'POST' ? this.join(req) : reply(405);
    const me = await this.who(req, members);
    if (!me) return reply(401);
    if (!first) {
      if (req.method !== 'DELETE') return reply(405);
      if (!me.member.rights.admin) return reply(403);
      return this.lock(async () => {
        await this.storage.deleteAll();
        return reply(204);
      });
    }
    if (first === 'members') return this.people(req, me.id, second, members);
    const part = SHARE_PARTS.find((p) => p === first);
    if (!part || !second) return reply(404);
    const access = me.member.rights[part];
    const need = req.method === 'PUT' ? access === 'write' : access !== 'none';
    const rights = { 'X-Share-Rights': JSON.stringify(me.member.rights) };
    if (!need) return reply(403, rights);
    if (req.method === 'GET' && second === 'doc') await this.touch(me, part);
    const res = await this.blob(req, `${part}/${second}`, me.id);
    for (const [k, v] of Object.entries(rights)) res.headers.set(k, v);
    return res;
  }
  /** Zapíše použití zařízení. Načtený výkres zároveň ukončí platnost pozvánky. */
  private async touch(me: { id: string; member: Member; device: string }, part: SharePart) {
    const spent = part === 'plan' && me.member.invite?.device === me.device;
    const seen = me.member.devices.find((d) => d.hash === me.device)!.seen;
    if (!spent && Date.now() - seen < DAY_MS / 24) return;
    await this.lock(async () => {
      const members = await this.members();
      const member = members?.[me.id];
      const device = member?.devices.find((d) => d.hash === me.device);
      if (!device) return;
      device.seen = Date.now();
      await this.storage.setAlarm(device.seen + KEEP_MS);
      if (member!.invite?.device === me.device) delete member!.invite;
      await this.storage.put('members', members);
    });
  }
  private async create(req: Request) {
    const { id, name, secret } = await readBody(req);
    if (!isSecret(id) || !isSecret(secret) || !isName(name)) return reply(400);
    const device = { hash: await hash(secret), seen: Date.now() };
    return this.lock(async () => {
      if (await this.members()) return reply(409);
      const rights = fixRights({ plan: 'write', records: 'write', money: 'write', admin: true });
      await this.storage.put('members', { [id]: { name, rights, devices: [device] } });
      await this.storage.setAlarm(Date.now() + KEEP_MS);
      return reply(204);
    });
  }
  private async join(req: Request) {
    const { invite, secret } = await readBody(req);
    if (!isSecret(invite) || !isSecret(secret)) return reply(400);
    const [code, device] = await Promise.all([hash(invite), hash(secret)]);
    return this.lock(async () => {
      const members = (await this.members()) ?? {};
      const [id, member] =
        Object.entries(members).find(
          ([, m]) => m.invite?.hash === code && m.invite.until > Date.now(),
        ) ?? [];
      if (!id || !member?.invite) return reply(404);
      // opakovaný pokus se stejnou pozvánkou nahradí ten předchozí, druhé zařízení nepřibude
      const { device: before } = member.invite;
      member.devices = [
        ...member.devices.filter((d) => d.hash !== before && d.hash !== device),
        { hash: device, seen: Date.now() },
      ].slice(-MAX_DEVICES);
      member.invite.device = device;
      await this.storage.put('members', members);
      return json({ id, rights: member.rights });
    });
  }
  private async people(req: Request, me: string, id: string | undefined, now: Members) {
    if (!id) {
      if (req.method !== 'GET') return reply(405);
      const members = Object.entries(now).map(([key, m]): MemberInfo => {
        const invited = m.invite && !m.invite.device && m.invite.until > Date.now();
        return {
          id: key,
          name: m.name,
          rights: m.rights,
          devices: m.devices.length,
          seen: m.devices.length ? Math.max(...m.devices.map((d) => d.seen)) : null,
          invitedUntil: invited ? m.invite!.until : null,
        };
      });
      return json({ me, members });
    }
    if (!SECRET.test(id)) return reply(404);
    if (req.method !== 'PUT' && req.method !== 'DELETE') return reply(405);
    const body = req.method === 'PUT' ? await readBody(req) : {};
    const invite = isSecret(body['invite']) ? await hash(body['invite']) : null;
    const rights = body['rights'] === undefined ? null : parseRights(body['rights']);
    if (body['rights'] !== undefined && !rights) return reply(400);
    if (body['name'] !== undefined && !isName(body['name'])) return reply(400);
    return this.lock(async () => {
      const members = (await this.members()) ?? {};
      const admin = members[me]?.rights.admin;
      // sám sobě smí každý změnit jméno, pozvat další zařízení a odejít
      if (!members[me] || (!admin && (id !== me || rights))) return reply(403);
      const old = Object.hasOwn(members, id) ? members[id] : undefined;
      if (req.method === 'DELETE') delete members[id];
      else {
        const name = (body['name'] as string | undefined) ?? old?.name;
        const next = rights ?? old?.rights;
        if (!name || !next) return reply(400);
        if (!old && Object.keys(members).length >= MAX_MEMBERS) return reply(413);
        const kept = invite ? { hash: invite, until: Date.now() + INVITE_MS } : old?.invite;
        members[id] = {
          name,
          rights: next,
          devices: old?.devices ?? [],
          ...(kept && { invite: kept }),
        };
      }
      // stavba bez správce by už nikdy nešla spravovat ani smazat
      if (!admins(members)) return reply(409);
      await this.storage.put('members', members);
      return reply(204);
    });
  }
  private async blob(req: Request, name: string, me: string): Promise<Response> {
    const isDoc = name.endsWith('/doc');
    const s = this.storage;
    const old = await s.get<Blob>(`meta/${name}`);
    const tag = old && `"${old.version}"`;
    if (req.method === 'HEAD') return reply(old ? 200 : 404);
    if (req.method === 'GET') {
      if (!old) return reply(404);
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
          'X-Share-By': old.by,
        },
      });
    }
    if (req.method !== 'PUT') return reply(405, { Allow: 'GET, HEAD, PUT' });
    const allowed = (now: string | undefined) =>
      !isDoc ||
      (now ? req.headers.get('If-Match') === now : req.headers.get('If-None-Match') === '*');
    if (!allowed(tag)) return reply(412, tag ? { ETag: tag } : undefined);
    if (!isDoc && old) return reply(204, { ETag: tag! });
    const reader = req.body?.getReader();
    if (!reader) return reply(400);
    const blob: Blob = { version: crypto.randomUUID(), by: me, size: 0, parts: 0 };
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
    return this.lock(() => this.commit(name, old, blob));
  }
  private async commit(name: string, old: Blob | undefined, blob: Blob) {
    const s = this.storage;
    // během čtení těla mohl správce sdílení ukončit nebo právo odebrat
    const members = await this.members();
    if (members?.[blob.by]?.rights[name.split('/')[0] as SharePart] !== 'write') {
      await this.drop(name, blob);
      return reply(members ? 403 : 410);
    }
    // a taky mohlo zapsat jiné zařízení
    const now = await s.get<Blob>(`meta/${name}`);
    if (now?.version !== old?.version) {
      await this.drop(name, blob);
      return name.endsWith('/doc')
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
  const match =
    /^\/api\/share\/([A-Za-z0-9_-]{22})(?:|\/join|\/members(?:\/[A-Za-z0-9_-]{22})?|\/[a-z]+\/(?:doc|[a-f0-9]{64}))$/.exec(
      url.pathname,
    );
  if (!match) return reply(404);
  return shares.get(shares.idFromName(match[1]!)).fetch(req);
}
