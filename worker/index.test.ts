import { describe, expect, it } from 'vitest';
import { BRANCH, type Env, handleBugReport, issueBody, issueTitle, parseReport } from './index';

const env: Env = {
  ASSETS: { fetch: async () => new Response('asset') },
  GITHUB_TOKEN: 'test-token',
  GITHUB_REPO: 'owner/repo',
};
const report = {
  description: 'Stěna se nedá posunout\nvíc textu',
  image: 'iVBORw0KGgo=',
  publicImage: true,
  context: { tool: 'wall' },
};
const post = (body: unknown, origin = 'https://app.example') =>
  new Request('https://app.example/api/bug-report', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify(body),
  });

/** Podvržené GitHub API: zapisuje volání, větev `bug-reports` (ne)existuje podle parametru. */
function fakeGitHub(branchExists: boolean) {
  const calls: { url: string; method: string; body?: unknown; auth?: string | null }[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const h = new Headers(init?.headers);
    calls.push({ url, method, body, auth: h.get('authorization') });
    const r = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
    if (url.endsWith(`/git/ref/heads/${BRANCH}`)) return branchExists ? r(200, {}) : r(404, {});
    if (url === 'https://api.github.com/repos/owner/repo')
      return r(200, { default_branch: 'master' });
    if (url.endsWith('/git/ref/heads/master')) return r(200, { object: { sha: 'abc' } });
    if (url.endsWith('/git/refs')) return r(201, {});
    if (url.includes('/contents/')) return r(201, {});
    if (url.endsWith('/issues'))
      return r(201, { number: 42, html_url: 'https://github.com/owner/repo/issues/42' });
    return r(500, {});
  };
  return { calls, fetchFn };
}
const fixedNow = () => new Date('2026-12-09T10:20:30.456Z');

describe('hlášení chyby → GitHub issue', () => {
  it('nahraje obrázek do větve bug-reports a založí issue s odkazem na něj', async () => {
    const gh = fakeGitHub(true);
    const res = await handleBugReport(post(report), env, gh.fetchFn, fixedNow);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      number: 42,
      url: 'https://github.com/owner/repo/issues/42',
    });

    const put = gh.calls.find((c) => c.method === 'PUT')!;
    expect(put.url).toMatch(/\/contents\/bug-reports\/2026-12-09T10-20-30-456Z-\w+\.png$/);
    expect(put.body).toMatchObject({ content: report.image, branch: BRANCH });
    const issue = gh.calls.find((c) => c.url.endsWith('/issues'))!;
    const body = issue.body as { title: string; body: string };
    expect(body.title).toBe('Hlášení chyby: Stěna se nedá posunout');
    expect(body.body).toContain(`https://github.com/owner/repo/blob/${BRANCH}/bug-reports/`);
    expect(body.body).toContain('| tool | wall |');
    expect(gh.calls.every((c) => c.auth === 'Bearer test-token')).toBe(true);
    // větev existuje → nezakládá se
    expect(gh.calls.some((c) => c.url.endsWith('/git/refs'))).toBe(false);
  });

  it.each([
    ['nesouhlasil', { ...report, publicImage: false }],
    ['souhlas chybí (starší verze aplikace)', { ...report, publicImage: undefined }],
    ['souhlas není true', { ...report, publicImage: 'true' }],
    ['snímek se neposlal', { description: report.description, context: report.context }],
  ])('bez souhlasu snímek nenahraje, issue založí: %s', async (_, body) => {
    const gh = fakeGitHub(false);
    const res = await handleBugReport(post(body), env, gh.fetchFn, fixedNow);
    expect(res.status).toBe(201);
    // jediné volání GitHubu je založení issue: žádná větev ani soubor
    expect(gh.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'POST https://api.github.com/repos/owner/repo/issues',
    ]);
    const issue = gh.calls[0]!.body as { body: string };
    expect(issue.body).not.toContain('![');
    expect(issue.body).not.toContain(report.image);
    expect(issue.body).toContain('Bez snímku okna');
  });

  it('chybějící větev založí z výchozí větve', async () => {
    const gh = fakeGitHub(false);
    const res = await handleBugReport(post(report), env, gh.fetchFn, fixedNow);
    expect(res.status).toBe(201);
    const ref = gh.calls.find((c) => c.url.endsWith('/git/refs'))!;
    expect(ref.body).toEqual({ ref: `refs/heads/${BRANCH}`, sha: 'abc' });
  });

  it('odmítne cizí origin, jinou metodu, chybějící token a neplatná data', async () => {
    const gh = fakeGitHub(true);
    expect(
      (await handleBugReport(post(report, 'https://evil.example'), env, gh.fetchFn)).status,
    ).toBe(403);
    expect(
      (await handleBugReport(new Request('https://app.example/api/bug-report'), env, gh.fetchFn))
        .status,
    ).toBe(405);
    expect(
      (
        await handleBugReport(
          post(report),
          { ASSETS: env.ASSETS, GITHUB_REPO: 'owner/repo' },
          gh.fetchFn,
        )
      ).status,
    ).toBe(503);
    expect(
      (await handleBugReport(post({ ...report, description: ' ' }), env, gh.fetchFn)).status,
    ).toBe(400);
    expect(
      (await handleBugReport(post({ ...report, image: 'not base64!' }), env, gh.fetchFn)).status,
    ).toBe(400);
    expect(gh.calls).toHaveLength(0);
  });

  it('chyba GitHubu vrátí 502', async () => {
    const gh = fakeGitHub(true);
    const failing = async (url: string, init?: RequestInit) =>
      init?.method === 'PUT' ? new Response('{}', { status: 422 }) : gh.fetchFn(url, init);
    const res = await handleBugReport(post(report), env, failing, fixedNow);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'upload', status: 422 });
  });

  it('pomocné funkce: validace, název a tělo issue', () => {
    expect(parseReport(null)).toBe('bad-body');
    expect(parseReport({ ...report, description: 'x'.repeat(5001) })).toBe('description-too-long');
    expect(issueTitle('a'.repeat(100))).toBe(`Hlášení chyby: ${'a'.repeat(67)}…`);
    expect(issueBody({ ...report, context: { a: 'x|y', b: { n: 1 } } }, 'u')).toContain(
      '| a | x\\|y |\n| b | {"n":1} |',
    );
  });
});
