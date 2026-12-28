/**
 * Výchozí stav ovládání (#131): výška lišt, volná plocha a kroky běžných úloh nad referenčním domem.
 * pnpm perf:ux [složka pro výsledky] – vyžaduje sestavenou aplikaci, postup je v docs/ux/UX-01a.md.
 */
import { chromium } from '@playwright/test';
import { preview } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const repo = resolve(root, '../..');
const out = resolve(process.argv[2] ?? join(repo, 'docs/ux/vychozi-stav'));
const reference = join(repo, 'fixtures/m4/reference.edc');
const SIZES = [
  [1280, 900],
  [1920, 1080],
];
const MODES = { full: 'úplný', basic: 'jednoduchý' };
mkdirSync(out, { recursive: true });

const server = await preview({ root, logLevel: 'error', preview: { port: 0 } });
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch();

/** Nové okno bez uložených dat. Bez `file` zůstane prázdný projekt. */
async function open([width, height], mode, file = reference) {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'cs-CZ' });
  await context.addInitScript(
    (simple) => localStorage.setItem('ed.simple', simple),
    mode === 'basic' ? '1' : '0',
  );
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(url);
  await page.getByTestId('plan-stats').waitFor();
  if (file) {
    await page.getByTestId('open-input').setInputFiles(file);
    await page.waitForFunction(() =>
      /Prvky: [1-9]/.test(document.querySelector('[data-testid="plan-stats"]')?.textContent),
    );
    await page.waitForFunction(
      () => document.querySelector('[data-testid="save-state"]')?.dataset.state === 'saved',
    );
  }
  return page;
}
const tab = (page, name) => page.locator('.ribbon-tabs').getByRole('tab', { name, exact: true });

/** Rozměry v CSS px. Lišty = vše od horního okraje okna po začátek pracovní plochy. */
const layout = (page) =>
  page.evaluate(() => {
    const box = (s) => document.querySelector(s)?.getBoundingClientRect();
    const px = (n) => Math.round(n ?? 0);
    const visible = box('.canvas');
    const area = visible?.width ? visible : box('.main-area');
    return {
      lišty: px(box('.workspace').top),
      titulek: px(box('.titlebar').height),
      nabídka: px(box('.ribbon').height),
      plocha: [px(area.width), px(area.height)],
      podíl: px((100 * area.width * area.height) / (innerWidth * innerHeight)),
    };
  });

async function measureLayout(size, mode) {
  const rows = [];
  const page = await open(size, mode, null);
  const add = async (name, shot) => {
    // rozbalení lišt a líně načtené pohledy
    await page.waitForTimeout(400);
    rows.push({
      okno: size.join(' × '),
      režim: MODES[mode],
      obrazovka: name,
      ...(await layout(page)),
    });
    if (shot) await page.screenshot({ path: join(out, `${shot}-${mode}-${size[0]}.png`) });
  };
  await add('Prázdný projekt', 'prazdny');
  await page.context().close();
  const full = await open(size, mode);
  const next = async (name, shot, action) => {
    await action?.();
    await full.waitForTimeout(500);
    rows.push({
      okno: size.join(' × '),
      režim: MODES[mode],
      obrazovka: name,
      ...(await layout(full)),
    });
    if (shot) await full.screenshot({ path: join(out, `${shot}-${mode}-${size[0]}.png`) });
  };
  await next('Výkres po otevření', 'vykres');
  if (mode === 'basic') {
    await next('Výkres, nástroj Stěna', null, () =>
      full.locator('.basic-tools').getByRole('button', { name: 'Stěna', exact: true }).click(),
    );
  } else {
    for (const name of ['Půdorys', 'Elektro', 'Zobrazení'])
      await next(`Výkres, záložka ${name}`, null, () => tab(full, name).click());
    await tab(full, 'Domů').click();
    for (const [view, name] of [
      ['topology', 'Topologie'],
      ['knx', 'KNX'],
      ['cables', 'Kabely'],
      ['panel', 'Rozvaděč'],
      ['rack', 'Rack'],
    ])
      await next(name, size === SIZES[0] ? view : null, () =>
        full.getByTestId(`view-${view}`).click(),
      );
  }
  await full.context().close();
  return rows;
}

/** Záznam kroků jedné úlohy: počítá se jen to, co musí udělat uživatel. */
function recorder(page) {
  const steps = [];
  const view = () =>
    page.evaluate(
      () => document.querySelector('.ribbon-views [aria-pressed="true"]')?.textContent ?? 'Výkres',
    );
  const point = async (x, y) => {
    const editor = page.getByTestId('editor');
    const box = await editor.boundingBox();
    const n = async (k) => Number(await editor.getAttribute(`data-${k}`));
    const scale = await n('scale');
    return [box.x + (await n('ox')) + x * scale, box.y + (await n('oy')) + y * scale];
  };
  return {
    steps,
    view,
    /** Klik na ovládací prvek. */
    click: async (what, target) => {
      const before = await view();
      await target.click();
      const after = await view();
      steps.push({ co: what, druh: 'klik', ...(before !== after ? { pohled: after } : {}) });
    },
    /** Klik do výkresu v mm. */
    plan: async (what, x, y) => {
      const [px, py] = await point(x, y);
      await page.mouse.move(px, py);
      await page.mouse.click(px, py);
      steps.push({ co: what, druh: 'klik' });
    },
    /** Volba z nabídky, počítá se jako jedna volba. */
    choose: async (what, target, option) => {
      await target.selectOption(option);
      steps.push({ co: what, druh: 'volba' });
    },
    raw: async (x, y) => page.mouse.click(...(await point(x, y))),
  };
}
const visible = async (locator) =>
  (await locator.count()) > 0 && (await locator.first().isVisible());
const socket = (page) => page.locator('[data-testid="catalog-item"][data-code="GEN-ZAS-1"]');

const stats = (page, pattern) =>
  page.waitForFunction(
    (text) =>
      new RegExp(text).test(document.querySelector('[data-testid="plan-stats"]')?.textContent),
    pattern.source,
  );
const exact = (scope, name) => scope.getByRole('button', { name, exact: true });
/** Úlohy, které jednoduchý režim nenabízí, začínají přepnutím do úplného. */
const leaveBasic = async (page, r, mode) => {
  if (mode === 'basic') await r.click('Všechny nástroje', exact(page, 'Všechny nástroje'));
};
const view = (page, id) => page.getByTestId(`view-${id}`);
const finding = (page, code) => page.locator(`[data-testid="finding"][data-code="${code}"]`);

/**
 * Úlohy ze zadání. `dead` jsou věrohodná místa úplného režimu, kde akce chybí. Skript je otevře a
 * ověří, že tam opravdu není. Nejde o pozorování uživatelů.
 */
const TASKS = [
  {
    name: 'Vložit zásuvku',
    run: async (page, r, mode) => {
      if (mode === 'basic')
        await r.click('Elektro', exact(page.locator('.basic-tools'), 'Elektro'));
      await r.click('Zásuvka v katalogu', socket(page));
      await r.plan('Místo u stěny', 2200, 350);
      await stats(page, /Prvky: 11/);
    },
    dead: [['Rozvaděč', (page) => view(page, 'panel').click(), socket]],
  },
  {
    name: 'Přiřadit obvod zásuvce',
    prepare: async (page, r, mode) => {
      if (mode === 'basic') await exact(page.locator('.basic-tools'), 'Elektro').click();
      await socket(page).click();
      await r.raw(2200, 350);
      await stats(page, /Prvky: 11/);
      await page.getByTestId('editor').focus();
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await page.keyboard.press('v');
      await r.raw(4500, 3300);
    },
    run: async (page, r) => {
      await r.plan('Zásuvka ve výkresu', 2200, 160);
      await r.click('Připojit k…', page.getByTestId('device-connect'));
      await r.choose('Přístroj FA1', page.getByTestId('connect-device'), { index: 1 });
      await r.click('Uložit', page.getByTestId('connect-save'));
      await page.getByTestId('connect-disconnect').waitFor();
    },
    dead: [
      [
        'Rozvaděč → Obvody',
        async (page) => {
          await view(page, 'panel').click();
          await page.getByTestId('panel-sub-circuits').click();
        },
        (page) => page.getByTestId('device-connect'),
      ],
      [
        'Topologie',
        (page) => view(page, 'topology').click(),
        (page) => page.getByTestId('device-connect'),
      ],
    ],
  },
  {
    name: 'Navrhnout automatické trasy',
    run: async (page, r, mode) => {
      await leaveBasic(page, r, mode);
      await r.click('Záložka Elektro', tab(page, 'Elektro'));
      await r.click('Navrhnout trasy', page.getByTestId('auto-route-open'));
      await r.click('Automaticky navrhnout', page.getByTestId('auto-route-propose'));
      await r.click('Použít návrh', page.getByTestId('auto-route-apply'));
    },
    dead: [
      [
        'Kabely',
        (page) => view(page, 'cables').click(),
        (page) => page.getByTestId('auto-route-open'),
      ],
      [
        'Topologie',
        (page) => view(page, 'topology').click(),
        (page) => page.getByTestId('auto-route-open'),
      ],
      [
        'Postup projektu → Trasy',
        (page) => page.locator('.steps').getByRole('button', { name: /Trasy/ }).click(),
        (page) => page.getByTestId('auto-route-propose'),
      ],
    ],
  },
  {
    name: 'Osvětlit místnost',
    run: async (page, r) => {
      await r.click('Osvětlení', exact(page, 'Osvětlení'));
      await r.click('+ Svítidlo', page.getByText('+ Svítidlo', { exact: true }));
      const map = page.getByTestId('lux-map');
      const box = await map.boundingBox();
      await map.click({ position: { x: box.width * 0.4, y: box.height * 0.6 } });
      r.steps.push({ co: 'Místo v mapě', druh: 'klik' });
      await page.waitForFunction(
        () => document.querySelectorAll('[data-testid="lux-source"]').length === 2,
      );
    },
    dead: [
      [
        'Záložka Elektro',
        (page) => tab(page, 'Elektro').click(),
        (page) => exact(page.locator('.ribbon'), 'Osvětlení'),
      ],
      ['Rozvaděč', (page) => view(page, 'panel').click(), (page) => exact(page, 'Osvětlení')],
    ],
  },
  {
    name: 'Uložit zdivo stěny',
    run: async (page, r) => {
      await r.plan('Stěna ve výkresu', 1000, 0);
      await r.click('Zdivo a elektroinstalace', page.getByTestId('wall-detail-open'));
      await r.click('Uložit ke stěně', page.locator('.save-block'));
      await page.waitForFunction(
        () => document.querySelector('[data-testid="save-state"]')?.dataset.state === 'saved',
      );
    },
    dead: [
      [
        'Záložka Půdorys → Stěna',
        async (page) => {
          await tab(page, 'Půdorys').click();
          await exact(page.locator('.ribbon'), 'Stěna').click();
        },
        (page) => page.getByTestId('wall-detail-open'),
      ],
    ],
  },
  {
    name: 'Osadit jistič na DIN lištu',
    run: async (page, r, mode) => {
      await leaveBasic(page, r, mode);
      await r.click('Rozvaděč', view(page, 'panel'));
      await r.click('Jistič', page.getByTestId('ribbon-panel-add-breaker'));
      await page.locator('[data-testid^="panel-front"]').first().waitFor();
    },
    dead: [
      [
        'Katalog',
        (page) => page.getByTestId('catalog-search').fill('jistič'),
        (page) => page.getByTestId('catalog-item'),
      ],
    ],
  },
  {
    name: 'Vypnout PoE na portu',
    run: async (page, r, mode) => {
      await leaveBasic(page, r, mode);
      await r.click('Rack', view(page, 'rack'));
      await r.click('Switch SW1', page.getByTestId('rack-device'));
      const poe = page.getByLabel('PoE portu 1', { exact: true });
      await r.click('PoE portu 1', poe);
      if (await poe.isChecked()) throw new Error('PoE se nevypnulo');
    },
    dead: [
      [
        'Datový rozvaděč ve výkresu',
        async (page, r) => {
          await r.raw(4500, 3790);
          await page.getByTestId('device-connect').waitFor();
        },
        (page) => page.getByLabel(/PoE portu/),
      ],
    ],
  },
  {
    name: 'Exportovat výkres PDF',
    run: async (page, r, mode) => {
      const [name, target] =
        mode === 'basic'
          ? ['Výkres PDF', exact(page, 'Výkres PDF')]
          : ['Výkresy podlaží', page.getByTestId('export-floors')];
      await r.click(name, target);
      const file = page.waitForEvent('download');
      await r.click('Export PDF', page.getByTestId('floor-export-pdf'));
      await file;
    },
    dead: [
      [
        'Rozvaděč',
        (page) => view(page, 'panel').click(),
        (page) => page.getByTestId('export-floors'),
      ],
      [
        'Záložka Půdorys',
        (page) => tab(page, 'Půdorys').click(),
        (page) => page.getByTestId('export-floors'),
      ],
    ],
  },
  {
    name: 'Spustit kontrolu',
    run: async (page, r) => {
      await r.click('Kontroly', page.getByTestId('findings-toggle'));
      await finding(page, 'reservesMissing').first().waitFor({ state: 'attached' });
    },
    dead: [],
  },
  {
    name: 'Projít nález a vrátit se',
    prepare: async (page, r, mode) => {
      if (mode === 'full') await view(page, 'cables').click();
      await page.getByTestId('findings-toggle').click();
      await finding(page, 'noRating').first().waitFor();
    },
    run: async (page, r, mode) => {
      await r.click('Nález FA1 bez proudu', finding(page, 'noRating').first());
      await page.locator('.panel-view-main').waitFor();
      const [name, id] = mode === 'full' ? ['Kabely', 'cables'] : ['Výkres', 'plan'];
      await r.click(name, view(page, id));
      await finding(page, 'noRating').first().waitFor();
    },
    dead: [],
  },
];

/** Klik na vložení zásuvky v místě, kudy u stěny vede kabel: místo vložení se vybere kabel. */
async function missedClick() {
  const page = await open(SIZES[0], 'full');
  const r = recorder(page);
  await socket(page).click();
  await r.raw(2200, 110);
  await page.locator('.sidebar.right').getByText('Typ kabelu').waitFor();
  const text = await page.getByTestId('plan-stats').textContent();
  await page.context().close();
  return !/Prvky: 11/.test(text);
}

async function runTask(task, mode) {
  const page = await open(SIZES[0], mode);
  const r = recorder(page);
  try {
    await task.prepare?.(page, r, mode);
    const start = await r.view();
    await task.run(page, r, mode);
    return {
      úloha: task.name,
      režim: MODES[mode],
      začátek: start,
      kroky: r.steps,
      kliknutí: r.steps.filter((s) => s.druh === 'klik').length,
      volby: r.steps.filter((s) => s.druh === 'volba').length,
      přepnutí: r.steps.filter((s) => s.pohled).length,
    };
  } catch (error) {
    throw new Error(`${task.name} (${MODES[mode]}): ${error.message}`, { cause: error });
  } finally {
    await page.context().close();
  }
}
/** Otevře slepé místo a vrátí jeho název. Když tam akce je, zadání úlohy zastaralo. */
async function deadEnd(task, [name, go, target]) {
  const page = await open(SIZES[0], 'full');
  try {
    await go(page, recorder(page));
    await page.waitForTimeout(400);
    if (await visible(target(page))) throw new Error(`${task.name}: akce je i v místě ${name}.`);
    return { úloha: task.name, místo: name };
  } finally {
    await page.context().close();
  }
}

/** Nejvýš `limit` oken najednou, pořadí výsledků odpovídá pořadí úloh. */
async function pool(jobs, limit = 4) {
  const results = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (next < jobs.length) {
        const i = next++;
        results[i] = await jobs[i]();
      }
    }),
  );
  return results;
}
const modes = Object.keys(MODES);
const layouts = SIZES.flatMap((size) => modes.map((mode) => () => measureLayout(size, mode)));
const tasks = TASKS.flatMap((task) => modes.map((mode) => () => runTask(task, mode)));
const dead = TASKS.flatMap((task) => task.dead.map((place) => () => deadEnd(task, place)));
try {
  const all = await pool([...layouts, ...tasks, ...dead, missedClick]);
  const result = {
    rozměry: all.slice(0, layouts.length).flat(),
    úlohy: all.slice(layouts.length, layouts.length + tasks.length),
    'slepá místa': all.slice(layouts.length + tasks.length, -1),
    'klik na kabel zásuvku nevloží': all.at(-1),
  };
  writeFileSync(join(out, 'mereni.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.table(
    result.rozměry.map(({ plocha, ...row }) => ({ ...row, plocha: plocha.join(' × ') })),
  );
  console.table(
    result.úlohy.map(({ kroky, ...row }) => ({
      ...row,
      cesta: kroky.map((k) => k.co).join(' → '),
    })),
  );
  console.log(result['slepá místa'], result['klik na kabel zásuvku nevloží']);
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);
