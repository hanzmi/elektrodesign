import { type Page, expect, test } from '@playwright/test';
import { controlProblems, lowContrast } from './a11y';
import { AREAS, SIMPLE_AREAS, SIZES, openHouse } from './areas';

const shot = async (page: Page, name: string) => {
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-${name}.png` });
};

/** Otevře oblast a počká, až se její obsah načte a přestane měnit. */
async function settle(page: Page, open: (page: Page) => Promise<unknown>) {
  await open(page);
  let last = -1;
  await expect
    .poll(
      async () => {
        const now = await page.evaluate(() => document.querySelectorAll('*').length);
        const same = now === last;
        last = now;
        // okna se načítají, až když jsou potřeba, do té doby je v nich jen hlášení
        return same && !(await page.getByText(/Načítá/).count());
      },
      { intervals: [150] },
    )
    .toBe(true);
}
async function scan(page: Page, areas: typeof AREAS, name: string) {
  const problems: Record<string, unknown> = {};
  for (const [area, open] of Object.entries(areas)) {
    await settle(page, open);
    await shot(page, `${name}-${area}`);
    const { count, page: overflow, ...found } = await controlProblems(page);
    const { low } = await lowContrast(page);
    expect(count, area).toBeGreaterThan(0);
    const all = { ...found, low, overflow: overflow > 0 ? [overflow] : [] };
    for (const [kind, list] of Object.entries(all))
      if (list.length) problems[`${area} · ${kind}`] = list;
    // nabídka zobrazení se zavírá klávesou, jinak zakryje další oblast
    if (area === 'zobrazeni') await page.keyboard.press('Escape');
    if (await page.locator('dialog[open]').count()) {
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog[open]')).toHaveCount(0);
    }
  }
  expect(problems).toEqual({});
}

test.describe.configure({ mode: 'parallel' });
for (const [name, size] of Object.entries(SIZES)) {
  test(`${name}: všechny oblasti mají dostupné, pojmenované a čitelné ovládání`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    page.setDefaultTimeout(8000);
    await openHouse(page);
    await page.setViewportSize(size);
    await scan(page, AREAS, name);
  });
  test(`${name}: jednoduchý režim má dostupné, pojmenované a čitelné ovládání`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    page.setDefaultTimeout(8000);
    await openHouse(page, true);
    await page.setViewportSize(size);
    await scan(page, SIMPLE_AREAS, `${name}-jednoduchy`);
  });
}

test('měření pozná nepojmenované, malé, zakryté i neviditelně zaměřené tlačítko', async ({
  page,
}) => {
  await openHouse(page);
  await page.evaluate(() => {
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:300px;top:300px;z-index:99;background:white';
    box.innerHTML =
      '<button style="width:12px;height:12px;min-height:0;padding:0;border:0"></button><button style="width:12px;height:12px;min-height:0;padding:0;border:0">x</button><div style="position:absolute;inset:0"></div>';
    document.body.append(box);
    const style = document.createElement('style');
    style.textContent = ':focus-visible{outline:none!important;box-shadow:none!important}';
    document.head.append(style);
  });
  const found = await controlProblems(page);
  expect(found.name).toHaveLength(1);
  expect(found.target.length).toBeGreaterThanOrEqual(2);
  expect(found.covered.length).toBeGreaterThanOrEqual(2);
  expect(found.focus.length).toBeGreaterThan(5);
});

test('telefon: zápis do deníku a jeho uložení', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: SIZES.telefon,
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  await openHouse(page);
  await page.getByTestId('area-site').tap();
  await page.getByRole('button', { name: '+ Přidat zápis' }).tap();
  const work = page.getByLabel(/Provedené práce|Práce/).first();
  await work.tap();
  await work.fill('Osazení krabic');
  const save = page.getByRole('button', { name: /^Uložit/ }).first();
  await save.scrollIntoViewIfNeeded();
  await expect(save).toBeInViewport({ ratio: 1 });
  // pod přilepenou lištou nesmí prosvítat posouvaný formulář
  const gap = await save.evaluate((el) => {
    const bar = el.closest('.diary-save')!.getBoundingClientRect();
    return el.closest('.ui-window-body')!.getBoundingClientRect().bottom - bar.bottom;
  });
  expect(gap).toBeLessThan(2);
  await shot(page, 'denik-telefon');
  await save.tap();
  await expect(page.locator('dialog[open]')).toContainText('Osazení krabic');
  await context.close();
});
