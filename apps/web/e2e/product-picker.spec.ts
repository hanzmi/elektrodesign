import { type Page, expect, test } from '@playwright/test';
import { clickMm, newProject } from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/pick-${name}.png` });
};
const picker = (page: Page) => page.getByTestId('product-picker');
const item = (page: Page, code: string) =>
  page.locator(`[data-testid="picker-item"][data-code="${code}"]`);
const undo = (page: Page) => page.getByRole('button', { name: 'Zpět', exact: true });

test('hledání, oblíbené, poslední a prázdný výsledek; prohlížení projekt nemění', async ({
  page,
}) => {
  await newProject(page);
  await page.getByTestId('catalog-products').click();
  const search = page.getByTestId('picker-search');
  await expect(search).toBeFocused();
  for (const q of ['zásuvka 230 V jednonásobná', 'jednonasobna zasuvka 230v', 'GEN-ZAS-1']) {
    await search.fill(q);
    await expect(item(page, 'GEN-ZAS-1'), q).toBeVisible();
  }
  await item(page, 'GEN-ZAS-1').click();
  await page.getByTestId('picker-favorite').click();
  await search.fill('');
  await page.getByTestId('picker-only-star').click();
  await expect(page.getByTestId('picker-item')).toHaveCount(1);
  await search.fill('nic takového');
  await expect(page.getByTestId('picker-empty')).toBeVisible();
  await expect(page.getByTestId('picker-chip')).toHaveCount(2);
  await page.getByTestId('picker-reset').click();
  await expect(page.getByTestId('picker-chip')).toHaveCount(0);
  await page.getByTestId('picker-manufacturer').selectOption('OEZ');
  await shot(page, 'filtr');
  await expect(item(page, 'GEN-ZAS-1')).toHaveCount(0);
  await expect(undo(page)).toBeDisabled();

  // vložení zapíše položku mezi poslední a zavře okno
  await page.getByTestId('picker-reset').click();
  await search.fill('GEN-SV-STROP');
  await item(page, 'GEN-SV-STROP').click();
  await page.getByTestId('picker-apply').click();
  await expect(picker(page)).toHaveCount(0);
  await clickMm(page, 1000, 1000);
  await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 1');
  await page.getByTestId('catalog-products').click();
  // rozepsané hledání zůstalo
  await expect(search).toHaveValue('GEN-SV-STROP');
  await page.getByTestId('picker-reset').click();
  await page.getByTestId('picker-only-recent').click();
  await expect(page.getByTestId('picker-item')).toHaveAttribute('data-code', 'GEN-SV-STROP');
});

test('klávesnice: šipky v seznamu, Enter vloží, Escape zavře a vrátí fokus', async ({ page }) => {
  await newProject(page);
  await page.getByTestId('catalog-products').focus();
  await page.keyboard.press('Enter');
  await page.getByTestId('picker-search').fill('vyvod svitidlo strop');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('[data-testid="picker-item"]:focus')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('catalog-products')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.getByTestId('picker-search').press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(picker(page)).toHaveCount(0);
  await clickMm(page, 1000, 1000);
  await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 1');
});

test('dlouhý seznam si pamatuje místo a na telefonu se z údajů vrátí na seznam', async ({
  page,
}) => {
  await newProject(page);
  await page.getByTestId('catalog-products').click();
  const list = picker(page).getByRole('listbox');
  for (let i = 0; i < 4; i++) {
    await list.evaluate((e) => (e.scrollTop = e.scrollHeight));
    await page.waitForTimeout(100);
  }
  const at = await list.evaluate((e) => e.scrollTop);
  expect(at).toBeGreaterThan(4000);
  await page.keyboard.press('Escape');
  await page.getByTestId('catalog-products').click();
  await expect.poll(() => list.evaluate((e) => e.scrollTop)).toBeCloseTo(at, -1);

  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByTestId('picker-search').fill('jistič OEZ');
  await page.getByTestId('picker-item').first().click();
  await expect(list).toBeHidden();
  await shot(page, 'telefon');
  await picker(page).getByRole('button', { name: 'Zpět na seznam' }).click();
  await expect(list).toBeVisible();
  await expect(page.getByTestId('picker-search')).toHaveValue('jistič OEZ');
});

test('výpadek při načítání ukáže chybu a načtení jde zopakovat', async ({ page }) => {
  let blocked = true;
  await page.route(/\/assets\/ProductPicker-[^/]+\.js$/, (route) =>
    blocked ? route.abort() : route.continue(),
  );
  await newProject(page);
  await page.getByTestId('catalog-products').click();
  await expect(page.getByRole('alert')).toContainText('nepodařilo načíst');
  blocked = false;
  await page.getByTestId('picker-retry').click();
  await expect(picker(page)).toBeVisible();
});

test('výrobek jističe: přehled změn, nahrazení a krok zpět', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles('../../fixtures/m4/reference.edc');
  await page.getByTestId('area-wiring').click();
  await page.getByTestId('area-panels').click();
  await page.getByRole('button', { name: 'FA1', exact: true }).click();
  await page.getByTestId('pd-product').click();
  // omezení na druh přístroje nejde zrušit
  await expect(page.getByTestId('picker-limits')).toContainText('Jen druh: Jistič');
  await item(page, 'OEZ-41640').click();
  await expect(page.getByTestId('picker-effect')).toContainText('Jmenovitý proud (A): doplní');
  await shot(page, 'jistic');
  await page.getByTestId('picker-apply').click();
  await expect(page.getByTestId('pd-product-name')).toContainText('OEZ');
  await expect(page.getByTestId('pd-rated')).not.toHaveValue('');
  await page.getByTestId('pd-product').click();
  await expect(page.getByTestId('picker-apply')).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await undo(page).click();
  await expect(page.getByTestId('pd-product-name')).toHaveText('bez konkrétního výrobku');
  await expect(page.getByTestId('pd-rated')).toHaveValue('');
});
