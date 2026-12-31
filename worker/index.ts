import { importStrip } from './strip';
import { weather } from './weather';
import { liveRequest, type Rooms } from './live';
export { LiveProject } from './live';
import { type Shares, shareRequest } from './share';
export { SharedProject } from './share';
/**
 * Worker aplikace: statické soubory (apps/web/dist) a endpoint POST /api/bug-report,
 * který z hlášení chyby (výřez okna + popisek) založí GitHub issue.
 *
 * Konfigurace (Cloudflare → Worker → Settings → Variables and Secrets):
 * - GITHUB_TOKEN (secret): fine-grained token jen pro repo, oprávnění Issues + Contents: read/write
 * - GITHUB_REPO (proměnná, ve wrangler.jsonc): „vlastník/repo“
 * Repozitář je veřejný, a tím i hlášení. Snímek se proto nahraje jen s výslovným souhlasem
 * uživatele (`publicImage: true`), a to do větve `bug-reports` (aby nezasíral master); issue na něj
 * odkazuje. Bez souhlasu se issue založí bez snímku.
 */

export interface Env {
  LIVE_PROJECTS?: Rooms;
  SHARED_PROJECTS?: Shares;
  ASSETS: { fetch(req: Request): Promise<Response> };
  GITHUB_TOKEN?: string;
  GITHUB_REPO?: string;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Větev s obrázky z hlášení. */
export const BRANCH = 'bug-reports';
const MAX_IMAGE_B64 = 6 * 1024 * 1024;
const MAX_TEXT = 5000;

interface Report {
  description: string;
  /** PNG v base64; null = uživatel nesouhlasil se zveřejněním snímku. */
  image: string | null;
  context: Record<string, unknown>;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });

/** Ověří tělo požadavku; vrací chybový kód, nebo hlášení. */
export function parseReport(body: unknown): Report | string {
  if (!body || typeof body !== 'object') return 'bad-body';
  const b = body as Record<string, unknown>;
  if (typeof b.description !== 'string' || !b.description.trim()) return 'no-description';
  if (b.description.length > MAX_TEXT) return 'description-too-long';
  const context =
    b.context && typeof b.context === 'object' ? (b.context as Record<string, unknown>) : {};
  const description = b.description.trim();
  // starší verze aplikace z mezipaměti posílá snímek bez varování: bez souhlasu se zahodí
  if (b.publicImage !== true) return { description, image: null, context };
  if (typeof b.image !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(b.image)) return 'bad-image';
  if (b.image.length > MAX_IMAGE_B64) return 'image-too-large';
  return { description, image: b.image, context };
}

/** Text issue: popisek, obrázek a kontext aplikace jako tabulka. */
export function issueBody(r: Report, imageUrl: string | null): string {
  const rows = Object.entries(r.context)
    .map(([k, v]) => {
      const val = typeof v === 'string' ? v : JSON.stringify(v);
      return `| ${k} | ${String(val).replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`;
    })
    .join('\n');
  return [
    r.description,
    '',
    imageUrl ? `![výřez okna](${imageUrl})` : '_Bez snímku okna._',
    '',
    '<details><summary>Kontext aplikace</summary>',
    '',
    '| | |',
    '|---|---|',
    rows,
    '',
    '</details>',
    '',
    '_Odesláno tlačítkem „Nahlásit chybu“ v aplikaci._',
  ].join('\n');
}

/** Název issue z prvního řádku popisku. */
export function issueTitle(description: string): string {
  const line = description.split('\n')[0]!.trim();
  return `Hlášení chyby: ${line.length > 70 ? `${line.slice(0, 67)}…` : line}`;
}

/** Nahraje snímek do větve `bug-reports`; vrací cestu, nebo krok, na kterém GitHub selhal. */
async function uploadImage(
  gh: Fetch,
  image: string,
  now: Date,
): Promise<{ path: string } | { error: string; status: number }> {
  // větev na obrázky: založit z výchozí větve, pokud ještě není
  const ref = await gh(`/git/ref/heads/${BRANCH}`);
  if (ref.status === 404) {
    const repo = (await (await gh('')).json()) as { default_branch: string };
    const base = (await (await gh(`/git/ref/heads/${repo.default_branch}`)).json()) as {
      object: { sha: string };
    };
    const created = await gh('/git/refs', {
      method: 'POST',
      body: JSON.stringify({ ref: `refs/heads/${BRANCH}`, sha: base.object.sha }),
    });
    if (!created.ok) return { error: 'branch', status: created.status };
  } else if (!ref.ok) {
    return { error: 'ref', status: ref.status };
  }

  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const path = `bug-reports/${stamp}-${Math.random().toString(36).slice(2, 8)}.png`;
  const put = await gh(`/contents/${path}`, {
    method: 'PUT',
    body: JSON.stringify({
      message: `chore: snímek k hlášení chyby ${stamp}`,
      content: image,
      branch: BRANCH,
    }),
  });
  if (!put.ok) return { error: 'upload', status: put.status };
  return { path };
}

export async function handleBugReport(
  req: Request,
  env: Env,
  fetchFn: Fetch = fetch,
  now: () => Date = () => new Date(),
): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'method' });
  // jen z vlastní stránky (ne z cizích webů)
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== new URL(req.url).host)
    return json(403, { error: 'origin' });
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) return json(503, { error: 'not-configured' });

  const report = parseReport(await req.json().catch(() => null));
  if (typeof report === 'string') return json(400, { error: report });

  const api = `https://api.github.com/repos/${env.GITHUB_REPO}`;
  const headers = {
    authorization: `Bearer ${env.GITHUB_TOKEN}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': 'elektrodesign-bug-report',
    'content-type': 'application/json',
  };
  const gh = (path: string, init?: RequestInit) => fetchFn(`${api}${path}`, { headers, ...init });

  let imageUrl: string | null = null;
  if (report.image) {
    const uploaded = await uploadImage(gh, report.image, now());
    if ('error' in uploaded) return json(502, uploaded);
    imageUrl = `https://github.com/${env.GITHUB_REPO}/blob/${BRANCH}/${uploaded.path}?raw=true`;
  }

  const issue = await gh('/issues', {
    method: 'POST',
    body: JSON.stringify({
      title: issueTitle(report.description),
      body: issueBody(report, imageUrl),
      labels: ['bug'],
    }),
  });
  if (!issue.ok) return json(502, { error: 'issue', status: issue.status });
  const created = (await issue.json()) as { number: number; html_url: string };
  return json(201, { number: created.number, url: created.html_url });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/mcp/')) return liveRequest(req, env.LIVE_PROJECTS);
    if (url.pathname.startsWith('/api/share/')) return shareRequest(req, env.SHARED_PROJECTS);
    if (url.pathname.startsWith('/api/weather/')) return weather(req);
    if (url.pathname === '/api/strip') return importStrip(req);
    if (url.pathname === '/api/bug-report') return handleBugReport(req, env);
    return env.ASSETS.fetch(req);
  },
};
