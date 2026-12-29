import { type Page, expect, test } from '@playwright/test';
import { openView } from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/find-${name}.png` });
};
const panel = (page: Page) => page.getByTestId('findings-panel');
const bar = (page: Page) => page.getByTestId('findings-bar');
/** Rozbalí skupinu a vrátí její nálezy. */
async function items(page: Page, code: string) {
  const all = panel(page).locator(`[data-code="${code}"]`);
  const group = panel(page)
    .getByTestId('finding-group')
    .filter({ has: page.locator(`[data-code="${code}"]`) });
  if ((await group.count()) && !(await group.evaluate((e) => (e as HTMLDetailsElement).open)))
    await group.locator('summary').click();
  return all;
}
const option = (page: Page, id: string, value: string) =>
  page.getByTestId(id).locator(`option[value="${value}"]`);
const count = async (page: Page, severity: string) =>
  Number(/\((\d+)\)/.exec((await option(page, 'findings-severity', severity).textContent())!)![1]);

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles('../../fixtures/m4/reference.edc');
  // kontroly prázdného projektu jsou hotové dřív, než se soubor otevře
  await expect(page.getByLabel('Název projektu')).toHaveValue('M4');
  await expect(page.getByTestId('findings-toggle')).toHaveAttribute('aria-busy', 'false');
});

test('nález v rozvaděči: přechod, oprava, další nález, návrat a krok zpět', async ({ page }) => {
  await page.getByTestId('findings-toggle').click();
  await shot(page, 'seznam');
  const warnings = await count(page, 'warning');
  const errors = await count(page, 'error');
  // horní lišta počítá totéž co filtr, zvlášť chyby a upozornění
  await expect(page.getByTestId('findings-toggle')).toHaveAccessibleName(
    `Kontroly: chyby ${errors}, upozornění ${warnings}`,
  );
  await page.getByTestId('findings-area').selectOption('panel');
  const rating = await items(page, 'noRating');
  await expect(rating).toHaveCount(3);
  await expect(rating.first()).toContainText('RP/FA1');
  await rating.first().click();

  await expect(page.getByTestId('panel-view')).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  await expect(bar(page)).toContainText(/Nález \d+ z \d+/);
  await shot(page, 'rozvadec');
  await page.getByTestId('pd-rated').fill('16');
  await page.keyboard.press('Enter');
  await expect(bar(page)).toContainText('Vyřešeno');

  // filtr i rozbalení zůstaly, počty jsou nové
  await page.getByTestId('findings-back').click();
  await expect(page.getByTestId('findings-area')).toHaveValue('panel');
  await expect(rating).toHaveCount(2);
  await expect(rating.first()).toBeVisible();
  await page.getByTestId('findings-area').selectOption('all');
  expect(await count(page, 'warning')).toBe(warnings - 1);

  await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(rating).toHaveCount(3);
  expect(await count(page, 'warning')).toBe(warnings);
});

test('další nález po opravě je ten, který v seznamu následuje', async ({ page }) => {
  await page.getByTestId('findings-toggle').click();
  await page.getByTestId('findings-area').selectOption('panel');
  await (await items(page, 'noRating')).first().click();
  await expect(page.getByTestId('pd-label')).toHaveValue('FA1');
  await page.getByTestId('pd-rated').fill('16');
  await page.keyboard.press('Enter');
  await expect(bar(page)).toContainText('Vyřešeno');
  await page.getByTestId('findings-next').click();
  await expect(bar(page)).not.toContainText('Vyřešeno');
  await expect(page.getByTestId('pd-label')).not.toHaveValue('FA1');
  await page.getByTestId('findings-leave').click();
  await expect(bar(page)).toHaveCount(0);
});

test('nález ve výkresu vybere objekt a ukáže oddíl k opravě', async ({ page }) => {
  await openView(page, 'cables');
  await page.getByTestId('findings-toggle').click();
  await page.getByTestId('findings-area').selectOption('plan');
  await (await items(page, 'buttonUnlinked')).first().click();
  await expect(page.getByTestId('properties')).toContainText('KNX tlačítko');
  // vazba tlačítka se zadává v okně Připojit k
  await expect(page.getByTestId('connect-popover')).toBeVisible();
  await expect(bar(page)).toBeVisible();
  await shot(page, 'vykres');

  // návrat do seznamu zachová rozbalenou skupinu
  await page.keyboard.press('Escape');
  await page.getByTestId('findings-back').click();
  await expect(await items(page, 'buttonUnlinked')).toHaveCount(2);

  // neobvyklá výška ukáže pole s výškou
  await page.getByTestId('findings-close').click();
  await page.getByTestId('device-height').fill('2300');
  await page.keyboard.press('Enter');
  await page.getByTestId('findings-toggle').click();
  await (await items(page, 'oddSwitchHeight')).first().click();
  await expect(page.getByTestId('section-place')).toHaveAttribute('data-shown', '');
  await expect(page.getByTestId('device-height')).toBeFocused();
  await page.getByTestId('device-height').fill('1200');
  await page.keyboard.press('Enter');
  await expect(bar(page)).toContainText('Vyřešeno');
});

test('nález kabelu otevře jeho řádek a prázdný filtr to řekne', async ({ page }) => {
  await page.getByTestId('findings-toggle').click();
  await page.getByTestId('findings-area').selectOption('cables');
  await (await items(page, 'reservesMissing')).first().click();
  await expect(page.getByTestId('cables-table')).toBeVisible();
  await expect(page.locator('[data-testid="cable-row"][data-shown]')).toHaveCount(1);
  await page.getByTestId('findings-back').click();
  await page.getByTestId('findings-severity').selectOption('error');
  await expect(page.getByTestId('findings-empty')).toContainText('filtru nic neodpovídá');
});
