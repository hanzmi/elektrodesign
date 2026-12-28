import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, selectMode, useTool } from './helpers';

test('větrání: potrubí, zařízení, průtoky, kontrola se skokem a soupis', async ({ page }) => {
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
  await page.keyboard.press('Escape');
  await useTool(page, 'Trasa');
  await page.getByTestId('route-tool-carries').selectOption('ventilation/supplyAir');
  for (const [id, value] of [
    ['route-tool-diameter', '125'],
    ['route-tool-bore', '125'],
    ['route-tool-height', '2400'],
  ] as const) {
    await page.getByTestId(id).fill(value);
    await page.getByTestId(id).press('Enter');
  }
  await clickMm(page, 800, 1500);
  await clickMm(page, 3200, 1500);
  await page.keyboard.press('Enter');

  await useTool(page, 'Zařízení TZB');
  await page.getByTestId('unit-kind').selectOption('ahu');
  await clickMm(page, 800, 1500);
  await page.getByTestId('unit-kind').selectOption('supplyVent');
  await clickMm(page, 3200, 1500);

  await page.getByTestId('open-services').click();
  const dialog = page.getByRole('dialog', { name: 'Kontrola potrubních rozvodů' });
  // jednotka nemá odvod, venkovní ani odpadní vzduch
  await expect(dialog.getByTestId('service-portOpen')).toHaveCount(3);
  await dialog.getByTestId('service-noFlow').getByTestId('service-jump').click();
  await expect(dialog).toBeHidden();

  // skok vybral vyústku
  await page.getByTestId('unit-flow-supplyAir').fill('90');
  await page.getByTestId('unit-flow-supplyAir').press('Enter');
  await expect(page.getByTestId('unit-state-supplyAir')).toContainText('Napojeno');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-unit.png` });
  await page.getByTestId('unit-lock').check();
  await expect(
    page.getByTestId('unit-properties').getByRole('button', { name: 'Smazat' }),
  ).toBeDisabled();

  await page.getByRole('tab', { name: 'Půdorys' }).click();
  await page.getByTestId('open-services').click();
  await expect(dialog.getByTestId('service-noFlow')).toHaveCount(0);
  await expect(dialog.getByTestId('services-difference')).toContainText('90 m³/h');
  await expect(dialog.getByTestId('services-pipes')).toContainText('2,04');
  await expect(dialog.getByTestId('services-quantities')).toContainText('⌀ 125');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-check.png` });
  await dialog.getByRole('button', { name: 'Zavřít' }).click();

  // výběr trasy ukáže médium
  await selectMode(page);
  await clickMm(page, 2000, 1500);
  await expect(page.getByTestId('route-medium')).toHaveValue('supplyAir');
});
