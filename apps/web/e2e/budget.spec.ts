import { test, expect } from '@playwright/test';
import { newProject, drawPolyline, selectMode, clickMm } from './helpers';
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
});
