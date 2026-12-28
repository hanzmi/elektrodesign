/**
 * Otevřená data ČHMÚ (CC BY 4.0) pro deník. Server ČHMÚ nepovoluje čtení z cizí stránky, proto přes Worker.
 * Propustí jen seznam stanic a měření jedné stanice; polohu stavby ani jiný údaj neposílá.
 */
const BASE = 'https://opendata.chmi.cz/meteorology/climate';
const STATION = String.raw`\d-\d{1,5}-\d-\d{1,14}`;
const day = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');

/** Adresy, kde soubor může být; starší dny se u ČHMÚ přesouvají. */
export function weatherSources(path: string, now: Date): string[] {
  const list = /^\/api\/weather\/(stations|elements)$/.exec(path);
  if (list)
    return [0, 1].map(
      (back) =>
        `${BASE}/now/metadata/meta${list[1] === 'stations' ? 1 : 2}-${day(new Date(now.getTime() - back * 864e5))}.json`,
    );
  const file = new RegExp(`^/api/weather/(day|month)/(${STATION})/(\\d{8}|\\d{6})$`).exec(path);
  if (!file || (file[1] === 'day') !== (file[3]!.length === 8)) return [];
  const [, kind, station, date] = file as unknown as [string, string, string, string];
  return kind === 'day'
    ? ['now/data', 'recent/data/10min'].map((dir) => `${BASE}/${dir}/10m-${station}-${date}.json`)
    : [`${BASE}/recent/data/daily/${date.slice(4)}/dly-${station}-${date}.json`];
}

export async function weather(
  req: Request,
  fetchFn: (url: string, init?: RequestInit) => Promise<Response> = fetch,
  now = new Date(),
): Promise<Response> {
  const fail = (status: number, error: string) =>
    new Response(JSON.stringify({ error }), {
      status,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  if (req.method !== 'GET') return fail(405, 'method');
  // jen pro vlastní stránku, ne jako volná mezistanice pro cizí weby
  const site = req.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return fail(403, 'origin');
  const sources = weatherSources(new URL(req.url).pathname, now);
  if (!sources.length) return fail(404, 'path');
  let broken = false;
  for (const url of sources) {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (res?.ok)
      return new Response(res.body, {
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': `public, max-age=${/\/meta/.test(url) ? 86400 : 600}`,
        },
      });
    if (res?.status !== 404) broken = true;
    await res?.body?.cancel();
  }
  return broken ? fail(502, 'source') : fail(404, 'none');
}
