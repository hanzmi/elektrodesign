import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { clickMm, newProject, pickItem, ribbonTab, selectMode } from './helpers';

const budget = (page: Page) => page.getByRole('dialog', { name: 'Materiál a rozpočet' });
const diary = (page: Page) => page.getByRole('dialog', { name: 'Řízení stavby' });
const shot = async (page: Page, name: string) => {
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-${name}.png` });
};
async function open(page: Page) {
  await newProject(page);
  await page.getByTestId('open-input').setInputFiles('../../fixtures/m4/reference.edc');
  await expect(page.getByLabel('Název projektu')).toHaveValue('M4');
}
const save = async (page: Page, click: () => Promise<void>) => {
  const file = page.waitForEvent('download');
  await click();
  const done = await file;
  return { name: done.suggestedFilename(), bytes: await readFile((await done.path())!) };
};

test('filtr soupisu nemění součet ani Excel a Domů stáhne stejný soubor', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  for (const [code, x, len] of [
    ['GEN-LED24-RGB', 1500, '5'],
    ['GEN-LED24-1', 2500, '3'],
  ] as const) {
    await pickItem(page, code);
    await clickMm(page, x, 1500);
    await selectMode(page);
    await clickMm(page, x, 1500);
    await page.getByTestId('led-length').fill(len);
    await page.getByTestId('led-length').press('Enter');
  }
  await page.getByRole('button', { name: 'Rozpočet', exact: true }).click();
  const b = budget(page);
  const row = (code: string) => b.locator('tr[data-item]').filter({ hasText: code });
  for (const [code, price] of [
    ['GEN-LED24-RGB', '320'],
    ['GEN-LED24-1', '110,5'],
  ] as const) {
    await row(code).getByRole('textbox').fill(price);
    await row(code).getByRole('textbox').press('Enter');
  }
  // 5 m × 320 + 5,5 m × 110,50 (2,5 m už v projektu je)
  const total = b.locator('.budget-total strong');
  await expect(total).toContainText(/2\s207,75/);
  const whole = await save(page, () => b.getByText('Stáhnout Excel').click());

  await b.getByTestId('budget-price-own').click();
  await expect(b.locator('tr[data-item]')).toHaveCount(2);
  await b.getByTestId('budget-search').fill('gen-led24-rgb');
  await expect(b.locator('tr[data-item]')).toHaveCount(1);
  await expect(b.getByTestId('budget-filtered')).toContainText(/1\s600,00/);
  await expect(total).toContainText(/2\s207,75/);
  await shot(page, 'filtr');
  const filtered = await save(page, () => b.getByText('Stáhnout Excel').click());
  expect(filtered.bytes.equals(whole.bytes)).toBe(true);
  await b.getByTestId('budget-price-missing').click();
  await expect(b.locator('tr[data-item]')).toHaveCount(0);
  await b.getByTestId('budget-search').fill('');
  await expect(row('GEN-LED24')).toHaveCount(0);
  await expect(b.locator('tr[data-item]').first()).toBeVisible();
  await b.getByRole('button', { name: 'Zavřít', exact: true }).click();

  await ribbonTab(page, 'Exporty');
  await expect(page.getByTestId('export-budget-scope')).toHaveValue('all');
  const home = await save(page, () => page.getByTestId('export-budget').click());
  expect(home.name).toBe(whole.name);
  expect(home.bytes.equals(whole.bytes)).toBe(true);
});

test('od položky k dokladu, zápisu a výkresu a zpět, i na telefonu', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  await page.getByRole('button', { name: 'Rozpočet', exact: true }).click();
  const b = budget(page);
  await b.getByText('Faktury', { exact: true }).click();
  await b.getByText('Přidat fakturu').click();
  await b.getByLabel('Dodavatel').fill('Elektro');
  // rozepsaný doklad se bez dotazu neztratí
  page.once('dialog', (x) => void x.dismiss());
  await b.getByRole('button', { name: 'Souhrn', exact: true }).click();
  await expect(b.getByLabel('Dodavatel')).toHaveValue('Elektro');
  await b.getByRole('button', { name: 'Zavřít', exact: true }).click();
  await b.getByRole('button', { name: 'Pokračovat v úpravách' }).click();
  await b.getByLabel('Číslo faktury').fill('F-07');
  await b.getByLabel('Částka (Kč)').fill('1000');
  const pick = b.getByLabel('Přidat položku rozpočtu');
  const cable = (await pick.locator('option[value^="cable:"]').first().getAttribute('value'))!;
  await pick.selectOption(cable);
  await b.getByText('Uložit fakturu').click();
  await b.getByRole('button', { name: 'Zavřít', exact: true }).click();
  await expect(b).toHaveCount(0);

  await page.getByRole('button', { name: 'Řízení', exact: true }).click();
  const d = diary(page);
  await d.getByRole('button', { name: '+ Přidat zápis' }).click();
  await d.getByLabel('Provedené práce').fill('Kabely');
  await d.getByRole('checkbox', { name: /F-07/ }).check();
  await d.getByRole('button', { name: /Převzít materiál z faktury F-07/ }).click();
  await d.getByRole('group', { name: 'Dodávky a materiál' }).getByLabel('Množství').fill('50');
  await d.getByRole('button', { name: '+ Činnost' }).click();
  const job = d.getByRole('group', { name: 'Činnosti' });
  await job.getByRole('textbox', { name: 'Činnost' }).fill('Tažení kabelů');
  await job.getByLabel('Místnost').selectOption({ index: 1 });
  await d.getByRole('button', { name: 'Uložit zápis' }).click();
  await d.getByRole('button', { name: 'Zavřít', exact: true }).click();

  await page.getByRole('button', { name: 'Rozpočet', exact: true }).click();
  await b.getByTestId('budget-search').fill('kabel');
  const item = b.locator(`tr[data-item="${cable}"]`);
  await expect(item.getByTestId('item-invoice')).toHaveText(['Doklad F-07']);
  await expect(item.getByTestId('item-entry')).toHaveCount(1);
  await shot(page, 'odkazy');
  await item.getByTestId('item-entry').click();
  await expect(d.locator('article[data-shown]')).toContainText('Kabely');
  await d.getByTestId('entry-invoice').click();
  const top = budget(page).last();
  await expect(top.locator('tr[data-shown]')).toContainText('F-07');
  await expect(top.getByTestId('invoice-entry')).toHaveCount(1);
  await top.getByTestId('invoice-item').click();
  await expect(top.locator(`tr[data-item="${cable}"]`)).toBeVisible();
  // zavření vrací po jednom okně
  await top.getByRole('button', { name: 'Zavřít', exact: true }).click();
  await expect(d).toBeVisible();
  await d.getByRole('button', { name: 'Zavřít', exact: true }).click();
  await expect(b.getByTestId('budget-search')).toHaveValue('kabel');

  // do výkresu a zpět na stejnou položku
  await item.getByText('Najít ve výkresu').click();
  await item.getByRole('listitem').getByRole('button').first().click();
  await expect(b).toHaveCount(0);
  await page.getByTestId('back-to-area').click();
  await expect(b.locator('tr[data-shown]')).toHaveAttribute('data-item', cable);
  await expect(b.getByTestId('budget-search')).toHaveValue('kabel');

  // z místa v zápisu do výkresu a zpět na tentýž zápis
  await item.getByTestId('item-entry').click();
  await d.getByTestId('entry-place').click();
  await expect(d).toHaveCount(0);
  await expect(page.getByTestId('back-to-area')).toHaveText('Zpět do Řízení');
  await page.getByTestId('back-to-area').click();
  await expect(d.locator('article[data-shown]')).toContainText('Tažení kabelů');
  await shot(page, 'zapis');
  await d.getByRole('button', { name: 'Zavřít', exact: true }).click();

  // po obnovení na telefonu je doklad i zápis jednou
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload();
  await page.getByRole('button', { name: 'Řízení', exact: true }).click();
  await d.getByRole('tab', { name: 'Deník' }).click();
  await expect(d.locator('article')).toHaveCount(1);
  await d.getByTestId('entry-item').click();
  await expect(item.getByTestId('item-invoice')).toHaveCount(1);
  await expect(item.getByTestId('item-entry')).toHaveCount(1);
  await item.getByTestId('item-invoice').click();
  await expect(b.locator('tr[data-shown]')).toContainText('F-07');
  await shot(page, 'telefon');
});
