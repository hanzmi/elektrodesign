import { test, expect } from '@playwright/test';
import { newProject, drawTwoRooms, drawPolyline, selectMode, clickMm } from './helpers';
test('rozpočet místnosti násobí cenu počtem a sdílí ji s celou stavbou', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4000, 0],
      [4000, 3000],
      [0, 3000],
    ],
    true,
  );
  await page.getByTestId('guide-rooms').click();
  await page.getByTestId('room-design').click();
  await page.getByTestId('room-apply').click();
  await page.getByText('Materiál a rozpočet').click({ timeout: 3000 });
  const dialog = page.getByRole('dialog', { name: 'Materiál a rozpočet' });
  const first = dialog.getByRole('textbox').first();
  await first.fill('123,50');
  await first.press('Enter');
  await expect(dialog.getByText('Vlastní cena')).toBeVisible();
  await dialog.getByRole('combobox').selectOption('all');
  await expect(first).toHaveValue('123,5');
  await expect(dialog.locator('.budget-total strong')).toContainText('247,00');
  const rate = dialog.getByRole('textbox', { name: 'Montáž – Zásuvka 230 V' });
  await rate.fill('150');
  await rate.press('Enter');
  await expect(dialog.getByTestId('work-summary')).toContainText('300,00');
  await expect(dialog.locator('.budget-total strong')).toContainText('547,00');
  await dialog.getByRole('button', { name: 'Materiál', exact: true }).click();
  await expect(rate).toHaveCount(0);
  await expect(dialog.locator('.budget-total strong')).toContainText('247,00');
  await dialog.getByRole('button', { name: 'Práce', exact: true }).click();
  await expect(dialog.locator('.budget-total strong')).toContainText('300,00');
  await expect(rate).toHaveValue('150');
  await dialog.getByLabel('Tisknout ceny').uncheck();
  await page.emulateMedia({ media: 'print' });
  const paper = page.locator('.budget-paper');
  await expect(paper).toBeVisible();
  await expect(paper).toContainText('Montáž – Zásuvka');
  await expect(paper).not.toContainText('Kč');
  await expect(paper).not.toContainText('GEN-ZAS');
  await page.emulateMedia({ media: 'screen' });
  await dialog.getByLabel('Tisknout ceny').check();
  await dialog.getByRole('button', { name: 'Souhrn' }).click();
  await expect(dialog.locator('.budget-total strong')).toContainText('547,00');
  const download = page.waitForEvent('download');
  await dialog.getByText('Stáhnout Excel').click();
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
  await dialog.getByText('Zavřít').click();
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 4');
  await selectMode(page);
  await clickMm(page, 1000, 1200);
  await page.getByText('Materiál a rozpočet').click({ timeout: 3000 });
  await expect(first).toHaveValue('123,5');
  await expect(rate).toHaveValue('150');
});

test('celkový soupis otevře celou stavbu a sečte obě místnosti', async ({ page }) => {
  await newProject(page);
  const show = page.getByRole('button', { name: 'Celkový soupis' });
  await show.click();
  const dialog = page.getByRole('dialog', { name: 'Materiál a rozpočet' });
  await expect(dialog.getByRole('combobox')).toHaveValue('all');
  await dialog.getByText('Zavřít').click();
  await drawTwoRooms(page);
  await page.getByTestId('guide-rooms').click();
  for (const x of [1000, 4000]) {
    await selectMode(page);
    await clickMm(page, x, 1200);
    await page.getByTestId('room-design').click();
    await page.getByTestId('room-apply').click();
  }
  await show.click();
  const scope = dialog.getByRole('combobox');
  await expect(scope).toHaveValue('all');
  const sockets = dialog.getByRole('row').filter({ hasText: 'GEN-ZAS-1' });
  const quantity = async () => parseInt(await sockets.locator('td').nth(1).innerText(), 10);
  const total = await quantity();
  const download = page.waitForEvent('download');
  await dialog.getByText('Stáhnout Excel').click();
  expect((await download).suggestedFilename()).toContain('Cela-stavba');
  await scope.selectOption({ index: 1 });
  const first = await quantity();
  await scope.selectOption({ index: 2 });
  expect(first + (await quantity())).toBe(total);
  await sockets.getByText('Najít ve výkresu').click();
  await expect(sockets.getByRole('listitem')).toHaveCount(await quantity());
  await scope.selectOption('all');
  await sockets.getByText('Najít ve výkresu').click();
  await expect(sockets.getByRole('listitem')).toHaveCount(total);
  await sockets.getByText('Ukázat v půdorysu').last().click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByTestId('device-height')).toBeVisible();
});
