import { readFileSync } from 'node:fs';
import { type Page, expect, test } from '@playwright/test';

async function open(page: Page) {
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles({
    name: 'Dum.edc',
    mimeType: 'application/zip',
    buffer: readFileSync('../../fixtures/twin/house.edc'),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A1');
}
const dialogOf = async (page: Page) => {
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await page.getByTestId('space-view-visual').click();
  await expect(page.getByTestId('visual-viewport')).toHaveAttribute('data-backend', 'webgl', {
    timeout: 20_000,
  });
  await page.getByTestId('view-name').fill('Zahrada');
  await page.getByTestId('view-save').click();
  await page.getByTestId('image-open').click();
  const dialog = page.getByRole('dialog', { name: 'Kvalitní obrázek' });
  await expect(dialog.getByTestId('image-view')).toBeVisible();
  return dialog;
};

test('kvalitní obrázek: uložené nastavení, hotový PNG s údaji a zahození po změně domu', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await open(page);
  const d = await dialogOf(page);
  await d.getByTestId('image-view').selectOption({ label: 'Zahrada' });
  await d.getByTestId('image-date').fill('2026-06-21');
  await d.getByTestId('image-time').fill('13:00');
  await d.getByTestId('image-size').selectOption('960x540');
  await d.getByTestId('image-samples').selectOption('8');
  await d.getByTestId('image-run').click();
  await expect(d.getByTestId('image-result')).toBeVisible({ timeout: 60_000 });
  if (process.env['SHOTS']) await page.screenshot({ path: '/tmp/shots/quality.png' });
  await d.getByTestId('image-meta').locator('summary').click();
  await expect(d.getByTestId('image-meta')).toContainText('960 × 540, 8 paprsků na bod, 5 odrazů');
  await expect(d.getByTestId('image-meta')).toContainText('Sklo je tenká tabule');
  const download = page.waitForEvent('download');
  await d.getByTestId('image-save').click();
  const png = readFileSync(await (await download).path());
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([960, 540]);
  expect(png.toString('utf8')).toContain('"pohled":"Zahrada"');

  // zrušení a změna stavby uprostřed výpočtu
  await d.getByTestId('image-samples').selectOption('256');
  await d.getByTestId('image-run').click();
  await expect(d.getByTestId('image-progress')).toContainText('Zbývá');
  await d.getByTestId('image-cancel').click();
  await expect(d.getByTestId('image-state')).toContainText('zrušený');
  await d.getByTestId('image-run').click();
  await expect(d.getByTestId('image-finish')).toBeEnabled({ timeout: 30_000 });
  await page.getByLabel('Název projektu').evaluate((e: HTMLInputElement) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(e, 'Dům C');
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  await expect(d.getByTestId('image-state')).toContainText('Dům se během výpočtu změnil');
  await expect(d.getByTestId('image-result')).toHaveCount(0);
  // předčasné ukončení dá obraz z hotových průchodů
  await d.getByTestId('image-run').click();
  await expect(d.getByTestId('image-finish')).toBeEnabled({ timeout: 30_000 });
  await d.getByTestId('image-finish').click();
  await expect(d.getByTestId('image-result')).toBeVisible({ timeout: 30_000 });
});
