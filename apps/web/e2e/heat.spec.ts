import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, useTool } from './helpers';

test('ztráta místnosti z doložených vstupů a návrh podlahového vytápění', async ({ page }) => {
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
  await page.getByTestId('area-heating').click();
  await useTool(page, 'Zařízení TZB');
  await page.getByTestId('unit-kind').selectOption('manifold');
  await clickMm(page, 1000, 1000);

  await page.getByTestId('area-heating').click();
  await page.getByTestId('open-heat').click();
  const dialog = page.getByRole('dialog', { name: 'Tepelné ztráty a podlahové vytápění' });
  await expect(dialog.getByTestId('heat-issues')).toContainText('Chybí venkovní návrhová teplota');
  await expect(dialog.getByTestId('heat-total')).toHaveText('—');
  const fill = async (id: string, value: string) => {
    await dialog.getByTestId(id).fill(value);
    await dialog.getByTestId(id).press('Enter');
  };
  await fill('heat-outdoor', '-12');
  for (const row of await dialog.getByTestId(/^heat-u-/).all()) {
    await row.fill('0,2');
    await row.press('Enter');
  }
  await dialog.getByRole('textbox', { name: /^Teplota \(°C\)/ }).fill('20');
  await dialog.getByRole('textbox', { name: /^Teplota \(°C\)/ }).press('Enter');
  await dialog.getByRole('textbox', { name: /^Venkovní vzduch/ }).fill('20');
  await dialog.getByRole('textbox', { name: /^Venkovní vzduch/ }).press('Enter');
  await expect(dialog.getByTestId('heat-issues')).toHaveCount(0);
  await expect(dialog.getByTestId('heat-total')).toHaveText(/^\d{3}$/);

  for (const [id, value] of [
    ['heat-supplyC', '35'],
    ['heat-returnC', '30'],
    ['heat-outerMm', '16'],
    ['heat-boreMm', '12'],
    ['heat-maxLoopM', '80'],
  ] as const)
    await fill(id, value);
  await dialog.getByTestId('heat-new-spacing').fill('100');
  await dialog.getByTestId('heat-new-output').fill('90');
  await dialog.getByTestId('heat-add-output').click();
  await dialog.getByTestId('heat-propose').click();
  await expect(dialog.getByTestId('heat-manifold')).toContainText('okruhů 2');
  await expect(dialog.getByTestId('heat-propose')).toBeDisabled();
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-heat1.png` });
  await dialog.getByTestId('heat-manifold').scrollIntoViewIfNeeded();
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-heat2.png` });
});
