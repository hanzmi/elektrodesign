/**
 * Měření editoru v prohlížeči (#92), postup je v README.
 * pnpm perf:web <dum|velky|limit> [složka sestavení]
 */
import { chromium } from '@playwright/test';
import { preview } from 'vite';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const repo = resolve(root, '../..');
const [size, dist = resolve(root, 'dist')] = process.argv.slice(2);
/** Druhá zásuvka a první svislý úsek trasy v domě z tools/perf/large-house.ts (mm). */
const DEVICE = [4697, 631];
const EDGE = { dum: [1200, 900], velky: [1200, 900], limit: [1000, 750] };
if (!size || !Object.hasOwn(EDGE, size))
  throw new Error('Použití: measure.mjs <dum|velky|limit> [složka sestavení]');

const result = {};
/** Zaseknutý běh skončí chybou, místo aby čekal donekonečna. */
const LIMIT_MS = 150_000;
setTimeout(() => {
  console.error(`Měření nedoběhlo do ${LIMIT_MS / 1000} s. Hotové části:`, result);
  process.exit(1);
}, LIMIT_MS).unref();

const temp = mkdtempSync(join(tmpdir(), 'elektrodesign-perf-'));
const file = join(temp, `${size}.edc`);
execFileSync(process.execPath, ['--import', 'tsx', 'tools/perf/house-file.ts', size, file], {
  cwd: repo,
});

const server = await preview({
  root,
  logLevel: 'error',
  build: { outDir: resolve(dist) },
  preview: { port: 0 },
});
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch();
const round = (n) => Math.round(n);
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

async function open() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.addInitScript(() => {
    window.__tasks = [];
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__tasks.push([e.startTime, e.duration]);
    }).observe({ type: 'longtask', buffered: true });
  });
  const t = Date.now();
  await page.goto(url);
  await page.getByTestId('plan-stats').waitFor();
  return { page, ms: Date.now() - t };
}
/** Provede akci a počká, až bude stránka 700 ms bez dlouhé úlohy. */
async function blocked(page, action) {
  await page.evaluate(() => (window.__tasks.length = 0));
  const t = Date.now();
  await action();
  await page.evaluate(
    () =>
      new Promise((done) => {
        let last = performance.now();
        const tick = () => {
          const end = window.__tasks.reduce((m, [s, d]) => Math.max(m, s + d), last);
          if (performance.now() - end > 700) done();
          else setTimeout(tick, 50);
        };
        tick();
      }),
  );
  const tasks = await page.evaluate(() => window.__tasks.map(([, d]) => d));
  return {
    longest: Math.max(0, ...tasks),
    total: tasks.reduce((a, b) => a + b, 0),
    wall: Date.now() - t,
  };
}

const starts = [];
let bytes = 0;
for (let i = 0; i < 3; i++) {
  const { page, ms } = await open();
  starts.push(ms);
  bytes = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter((r) => r.name.endsWith('.js'))
      .reduce((n, r) => n + r.decodedBodySize, 0),
  );
  await page.close();
}
const { page } = await open();
result['start ms'] = median(starts);
result['JS při startu kB'] = round(bytes / 1000);
const opened = await blocked(page, async () => {
  await page.getByTestId('open-input').setInputFiles(file);
  await page.waitForFunction(
    () =>
      /Prvky: [1-9]\d\d/.test(document.querySelector('[data-testid="plan-stats"]')?.textContent),
    null,
    { timeout: 60_000 },
  );
});
result['otevření: nejdelší blokace ms'] = round(opened.longest);

const editor = page.getByTestId('editor');
const centre = await editor.boundingBox();
await page.mouse.move(centre.x + centre.width / 2, centre.y + centre.height / 2);
const zoom = await blocked(page, async () => {
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, i % 2 ? 100 : -100);
});
result['přiblížení: nejdelší blokace ms'] = round(zoom.longest);
/** Doby snímků během plynulého gesta: 95. percentil v ms (60 fps = 17). */
const frames = async (gesture) => {
  await page.evaluate(() => {
    window.__frames = [];
    let last = performance.now();
    const tick = (now) => {
      window.__frames?.push(now - last);
      last = now;
      if (window.__frames) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const task = await blocked(page, gesture);
  const list = await page.evaluate(() => {
    const f = window.__frames;
    window.__frames = null;
    return f.slice(1);
  });
  // po gestu stránka 700 ms stojí, ty snímky se nepočítají
  const busy = list.slice(0, Math.max(1, list.length - 42)).sort((a, b) => a - b);
  return { longest: task.longest, p95: busy[Math.floor(busy.length * 0.95)] };
};
const middle = [centre.x + centre.width / 2, centre.y + centre.height / 2];
const pan = await frames(async () => {
  await page.mouse.down({ button: 'right' });
  // tam a zpět po 6 px, 120 kroků
  for (let i = 1; i <= 120; i++) {
    const d = 6 * (30 - Math.abs((i % 60) - 30));
    await page.mouse.move(middle[0] + d, middle[1] + d / 2);
  }
  await page.mouse.up({ button: 'right' });
});
result['posouvání: nejdelší blokace ms'] = round(pan.longest);
result['posouvání: 95 % snímků do ms'] = round(pan.p95);
const wheel = await frames(async () => {
  for (let i = 0; i < 60; i++) await page.mouse.wheel(0, i % 20 < 10 ? -100 : 100);
});
result['plynulé přiblížení: nejdelší blokace ms'] = round(wheel.longest);
result['plynulé přiblížení: 95 % snímků do ms'] = round(wheel.p95);
const at = async ([x, y]) => {
  const box = await editor.boundingBox();
  const n = async (k) => Number(await editor.getAttribute(`data-${k}`));
  return [
    box.x + (await n('ox')) + x * (await n('scale')),
    box.y + (await n('oy')) + y * (await n('scale')),
  ];
};
const select = async (place) => {
  await page.mouse.move(...(await at(place)));
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -200);
  await page.waitForTimeout(300);
  await page.mouse.click(...(await at(place)));
};
await select(DEVICE);
await page
  .getByTestId('device-connect')
  .waitFor({ timeout: 10_000 })
  .catch(async (e) => {
    await page.screenshot({ path: `${size}-chyba.png` });
    throw e;
  });
const moves = [];
for (let i = 0; i < 3; i++)
  moves.push(await blocked(page, () => page.keyboard.press('ArrowRight')));
result['posun prvku: nejdelší blokace ms'] = round(median(moves.map((m) => m.longest)));
result['posun prvku: blokace celkem ms'] = round(median(moves.map((m) => m.total)));

await page.keyboard.press('Escape');
await page
  .getByTestId('fit')
  .click({ timeout: 1000 })
  .catch(() => page.keyboard.press('f'));
// úseky tras jdou vybrat jen s nástrojem Trasa
await page.keyboard.press('t');
await select(EDGE[size]);
const before = await page.getByTestId('plan-stats').textContent();
const cut = await blocked(page, () => page.keyboard.press('Delete'));
const after = await page.getByTestId('plan-stats').textContent();
if (before === after) await page.screenshot({ path: `${size}-chyba.png` });
if (before === after) throw new Error(`Úsek trasy se nesmazal: ${after}`);
result['úprava trasy: nejdelší blokace ms'] = round(cut.longest);
console.log(JSON.stringify({ [size]: result }, null, 2));
await browser.close();
await server.close();
rmSync(temp, { recursive: true, force: true });
process.exit(0);
