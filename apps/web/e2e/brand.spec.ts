import { type Page, expect, test } from '@playwright/test';
import { newProject } from './helpers';

const LONG = 'Rodinný dům se dvěma byty, garáží a dílnou, Brno-Královo Pole, druhá etapa';
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/brand-${name}.png` });
};

test('značka je v liště jednou, stavba má v kartě prohlížeče vlastní název', async ({ page }) => {
  await newProject(page);
  const bar = page.locator('header.titlebar');
  await expect(bar.getByRole('img', { name: 'Stavonaut' })).toHaveCount(1);
  // kresba je pro čtečku skrytá, název nese jen obal
  await expect(bar.locator('.logo > span:not([aria-hidden=true])')).toHaveCount(0);
  await expect(page).toHaveTitle('Nový projekt · Stavonaut');
  await page.getByLabel('Název projektu').fill('ElektroDesign dům');
  await page.keyboard.press('Enter');
  // slovo v názvu stavby patří uživateli
  await expect(page).toHaveTitle('ElektroDesign dům · Stavonaut');
  await expect(page.locator('link[rel=icon]')).toHaveAttribute('href', /^\/assets\/favicon-/);
  const icon = await page.evaluate(async () => {
    const r = await fetch(document.querySelector<HTMLLinkElement>('link[rel=icon]')!.href);
    return [r.status, r.headers.get('content-type'), (await r.text()).slice(0, 4)];
  });
  expect(icon).toEqual([200, 'image/svg+xml', '<svg']);
  await page.getByTestId('help-toggle').click();
  await expect(page.getByTestId('help-renamed')).toContainText('se mění na Stavonaut');
  await shot(page, 'napoveda');
  await page.getByTestId('help-toggle').click();
  await page.getByTestId('area-home').click();
  await expect(
    page.getByTestId('project-library').getByRole('img', { name: 'Stavonaut' }),
  ).toBeVisible();
  await shot(page, 'domu');
});

for (const [width, symbol] of [
  [390, true],
  [640, true], // 1280 px při zvětšení na 200 %
  [1024, true],
  [1280, false],
  [1920, false],
] as const)
  test(`lišty s dlouhým názvem stavby při šířce ${width} px`, async ({ page }) => {
    await newProject(page);
    await page.setViewportSize({ width, height: 800 });
    await page.getByLabel('Název projektu').fill(LONG);
    await page.keyboard.press('Enter');
    await expect(page.locator('.logo.narrow .logo-symbol')).toBeVisible({ visible: symbol });
    await expect(page.locator('.logo.narrow .logo-full')).toBeVisible({ visible: !symbol });
    const box = await page.evaluate(() => {
      const bottom = (s: string) => document.querySelector(s)!.getBoundingClientRect().bottom;
      return { bars: bottom('.ribbon-body'), wide: document.body.scrollWidth };
    });
    expect(box.wide).toBe(width);
    if (width >= 1024) expect(box.bars).toBeLessThanOrEqual(120);
    for (const id of ['findings-toggle', 'help-toggle', 'area-home', 'area-site'])
      await expect(page.getByTestId(id)).toBeInViewport();
    await shot(page, String(width));
  });
