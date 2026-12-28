/* Práce bez signálu. Soubory a verzi doplní build (apps/web/offline.ts). Data projektu tudy nejdou, ta jsou v IndexedDB. */
const FILES = [/* files */];
const CACHE = 'elektrodesign-__VERSION__';
/** Neznámý soubor vrací server jako index.html; ten se pod jménem skriptu nesmí uložit. */
const usable = (r) => r.ok && !(r.headers.get('content-type') || '').includes('text/html');

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      const page = await fetch('/', { cache: 'no-cache' });
      if (!page.ok) throw Error('index');
      await cache.put('/', page);
      await Promise.all(
        FILES.map(async (f) => {
          const r = await fetch(f);
          if (!usable(r)) throw Error(f);
          await cache.put(f, r);
        }),
      );
      await self.skipWaiting();
    }),
  );
});
// Nová verze převezme řízení hned, jinak by bez signálu naběhla stará a novější projekt by nepřečetla.
// Soubory předchozí verze zůstanou pro karty, které ji mají ještě otevřenou.
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.startsWith('elektrodesign-') && k !== CACHE)
          .slice(0, -1)
          .map((k) => caches.delete(k)),
      ),
    ),
  );
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (e.request.mode === 'navigate' && !url.pathname.startsWith('/api/')) {
    // vždy nejdřív síť, aby se nová verze ukázala hned
    e.respondWith(
      fetch(e.request).catch(
        async () => (await (await caches.open(CACHE)).match('/')) || Response.error(),
      ),
    );
    return;
  }
  if (!url.pathname.startsWith('/assets/')) return;
  // název souboru obsahuje otisk obsahu, uložený soubor proto nestárne
  e.respondWith(
    // klíčem je adresa; hlavička Vary: Origin by jinak uložený modul nenašla
    caches.match(e.request, { ignoreVary: true }).then(async (hit) => {
      if (hit) return hit;
      const r = await fetch(e.request);
      if (usable(r)) {
        const copy = r.clone();
        e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy)));
      }
      return r;
    }),
  );
});
