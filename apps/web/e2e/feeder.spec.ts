import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, pickItem, selectMode, useTool } from './helpers';

test('přívod mezi rozvaděči: napájení, chránička v desce a kabel v ní', async ({ page }) => {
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
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 600, 300);
  await clickMm(page, 3400, 300);
  await selectMode(page);
  await clickMm(page, 600, 50);
  await page.getByTestId('panel-add-breaker').click();

  // druhý rozvaděč napájený z jističe prvního
  await clickMm(page, 3400, 50);
  await expect(page.getByTestId('cable-power')).toHaveCount(0);
  await page.getByTestId('panel-open-view').click();
  await page.getByTestId('panel-feed').selectOption({ index: 1 });
  await page.getByTestId('view-plan').click();
  await expect(page.getByTestId('cable-power')).toContainText('Přívod rozvaděče');
  await expect(page.getByTestId('cable-length-power')).toContainText('bez trasy');

  // trubka v podlaze bez zadané výšky není pod stropem, chránička 600 mm pod podlahou
  await useTool(page, 'Trasa');
  await page.getByRole('button', { name: 'trubka v podlaze' }).click();
  await clickMm(page, 600, 2000);
  await clickMm(page, 3400, 2000);
  await page.keyboard.press('Enter');
  await selectMode(page);
  // první klik vybere přívod, který trubkou vede, druhý trubku pod ním
  await clickMm(page, 2000, 2000);
  await clickMm(page, 2000, 2000);
  await expect(page.getByLabel('Výška nad podlahou (mm)')).toHaveValue('0');
  await page.getByTestId('route-properties').getByRole('button', { name: 'Smazat' }).click();
  await useTool(page, 'Trasa');
  await page.getByTestId('route-tool-height').fill('-600');
  await page.getByTestId('route-tool-height').press('Enter');
  await clickMm(page, 600, 900);
  await clickMm(page, 3400, 900);
  await page.keyboard.press('Enter');
  await selectMode(page);

  await clickMm(page, 3400, 50);
  await expect(page.getByTestId('cable-length-power')).toContainText('po trasách');
  await page.getByTestId('cable-via-add-power').selectOption({ index: 1 });
  await expect(page.getByTestId('cable-via')).toHaveCount(1);
  await page.getByTestId('cable-type-power').fill('CYKY-J 5×10');
  await page.getByTestId('cable-type-power').press('Enter');
  if (process.env['ZZ_SHOT']) await page.screenshot({ path: process.env['ZZ_SHOT'] });

  await page.getByTestId('view-cables').click();
  await expect(page.getByTestId('cable-row')).toHaveCount(1);
  await expect(page.getByTestId('cables-table')).toContainText('trubka v podlaze');
  await expect(page.getByTestId('cables-totals')).toContainText('CYKY-J 5×10');
});
