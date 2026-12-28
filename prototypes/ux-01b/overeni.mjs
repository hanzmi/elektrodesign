/**
 * Projde prototyp nejkratší cestou, změří lišty a uloží snímky.
 * Spuštění: node prototypes/ux-01b/overeni.mjs [složka pro výsledky]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const out = process.argv[2] ?? fileURLToPath(new URL('../../docs/ux/prototyp', import.meta.url));
mkdirSync(out, { recursive: true });
const url = pathToFileURL(fileURLToPath(new URL('./index.html', import.meta.url))).href;

/** Kroky úloh v pořadí zkoušky; `dnes` = kliknutí a volby v úplném režimu podle docs/ux/UX-01a.md. */
const act = (name) => `[data-act="${name}"]`;
const TASKS = [
  { dnes: 2, kroky: [act('area:vykres'), act('pick:Zásuvka dvojnásobná'), 'g[data-room="Ložnice"]'] },
  { dnes: 4, kroky: [act('area:vykres'), act('sel:Z3'), ['[data-field=circuit]', 'FA2']] },
  { dnes: null, kroky: [act('area:vykres'), act('sel:Z1'), act('breaker:FA1'), act('back')] },
  { dnes: 4, kroky: [act('area:zapojeni'), act('view:kabely'), act('propose'), act('accept')] },
  { dnes: null, kroky: [act('area:vykres'), act('sel:L1'), ['[data-field=level]', 50]] },
  { dnes: 2, kroky: [act('checks'), act('finding:Z3')] },
  { dnes: 3, kroky: [act('area:sit'), act('poe:2')] },
  { dnes: null, kroky: [act('area:rozvadece'), act('export:schema'), 'dialog .main'] },
  { dnes: null, kroky: [act('export:edc'), 'dialog .main'] },
  { dnes: null, kroky: [act('area:realizace'), ['#diary', 'Drážky'], act('diary')] },
];
const SIZES = [
  ['desktop', 1920, 1080],
  ['notebook', 1280, 720],
  ['uzka', 390, 800],
];
const result = { listy: {}, ulohy: [] };
const problems = [];
const browser = await chromium.launch();
for (const [name, width, height] of SIZES) {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  for (const stav of ['vychozi', 'vybrany', 'chyba', 'navrh', 'rozvadec', 'osvetleni']) {
    await page.goto(`${url}?stav=${stav}`);
    const m = await page.evaluate(() => {
      const r = (s) => document.querySelector(s)?.getBoundingClientRect();
      const hidden = [...document.querySelectorAll('#title button, #areas nav button, #areaSelect')]
        .filter((b) => b.offsetParent)
        .filter((b) => b.getBoundingClientRect().right > innerWidth + 1)
        .map((b) => b.textContent.trim());
      return { bars: r('#bars').height, work: r('#center'), hidden, wide: document.documentElement.scrollWidth };
    });
    result.listy[`${name}/${stav}`] = {
      listyPx: m.bars,
      plochaPct: Math.round((100 * m.work.width * m.work.height) / (width * height)),
    };
    if (m.bars > 120) problems.push(`${name}/${stav}: lišty ${m.bars} px`);
    if (m.hidden.length) problems.push(`${name}/${stav}: mimo okno ${m.hidden.join(', ')}`);
    if (m.wide > width) problems.push(`${name}/${stav}: stránka je širší než okno`);
    await page.screenshot({ path: `${out}/${stav}-${name}.png` });
  }
  if (name === 'uzka') continue;
  await page.goto(url);
  await page.click('#startTrial');
  await page.click('[data-t=begin]');
  for (const [i, task] of TASKS.entries()) {
    for (const step of task.kroky) {
      if (Array.isArray(step)) {
        const el = page.locator(step[0]).first();
        if (step[0] === '#diary') await el.fill(step[1]);
        else if (step[0].includes('circuit')) await el.selectOption(step[1]);
        else
          await el.evaluate((node, v) => {
            node.value = v;
            node.dispatchEvent(new Event('change', { bubbles: true }));
          }, step[1]);
      } else if (step.startsWith('g[')) {
        const b = await page.locator(step).boundingBox();
        await page.mouse.click(b.x + b.width * 0.8, b.y + b.height * 0.35);
      } else await page.locator(step).first().click({ timeout: 3000 });
    }
    const done = await page.locator('#trial').textContent();
    if (!done.startsWith('Splněno.')) problems.push(`${name}: úloha ${i + 1} nedokončena`);
    await page.click('[data-t=next]', { timeout: 3000 });
  }
  if (name === 'notebook') await page.screenshot({ path: `${out}/zkouska-notebook.png` });
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('[data-t=save]')]);
  const stream = await file.createReadStream();
  let text = '';
  for await (const chunk of stream) text += chunk;
  const { vysledky } = JSON.parse(text);
  result.ulohy = vysledky.map((v, i) => ({
    uloha: v.uloha,
    prototyp: v.kroku,
    dnes: TASKS[i].dnes,
  }));
}
await browser.close();
writeFileSync(`${out}/mereni.json`, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 1), '\n', problems.length ? problems.join('\n') : 'Bez problémů.');
process.exit(problems.length ? 1 : 0);
