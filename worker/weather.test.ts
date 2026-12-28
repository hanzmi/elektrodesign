import { expect, it } from 'vitest';
import { weather, weatherSources } from './weather';

const now = new Date('2026-12-28T12:00:00Z');
const get = (path: string, init?: RequestInit) => new Request('https://a.cz' + path, init);

it('propustí jen stanice a měření, nic jiného', () => {
  expect(weatherSources('/api/weather/stations', now)[0]).toMatch(/meta1-20261228\.json$/);
  expect(weatherSources('/api/weather/day/0-20000-0-11406/20261227', now)).toHaveLength(2);
  expect(weatherSources('/api/weather/month/0-203-0-42108066001/202611', now)).toEqual([
    'https://opendata.chmi.cz/meteorology/climate/recent/data/daily/11/dly-0-203-0-42108066001-202611.json',
  ]);
  for (const bad of [
    '',
    '/day/../20261227',
    '/day/0-1-0-1/202612',
    '/month/0-1-0-1/20261227',
    '/x',
  ])
    expect(weatherSources('/api/weather' + bad, now)).toEqual([]);
});

it('zkusí druhé místo, chybějící den odliší od výpadku a cizí stránku odmítne', async () => {
  const path = '/api/weather/day/0-20000-0-11406/20261215';
  const seen: string[] = [];
  const ok = await weather(get(path), async (u) => {
    seen.push(u);
    return u.includes('/now/') ? new Response('', { status: 404 }) : new Response('{}');
  });
  expect([ok.status, await ok.text(), seen.length]).toEqual([200, '{}', 2]);
  const none = await weather(get(path), async () => new Response('', { status: 404 }));
  expect(none.status).toBe(404);
  const down = await weather(get(path), async () => {
    throw Error('síť');
  });
  expect(down.status).toBe(502);
  const alien = get(path, { headers: { 'sec-fetch-site': 'cross-site' } });
  expect((await weather(alien, async () => new Response('{}'))).status).toBe(403);
});
