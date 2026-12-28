import { expect, test } from '@playwright/test';
import { newProject, ribbonTab } from './helpers';

test('letní den: panely, baterie, wallbox, výpadek a bilance', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Elektro');
  await page.getByTestId('open-energy').click();
  const dialog = page.getByRole('dialog', { name: 'Fotovoltaika, baterie a řízení spotřeby' });
  const fill = async (id: string, value: string, within = dialog.locator('xpath=.')) => {
    const field = within.getByTestId(id);
    await field.fill(value);
    await field.blur();
  };
  await fill('energy-latitude', '50');
  await fill('energy-inverter', '10');
  await fill('energy-backup', '3');
  await dialog.getByTestId('energy-add-pv').click();
  await fill('energy-kwp', '8');
  await dialog.getByTestId('energy-add-battery').click();
  for (const [id, value] of [
    ['energy-usableKwh', '10'],
    ['energy-chargeKw', '5'],
    ['energy-dischargeKw', '5'],
    ['energy-reservePct', '20'],
  ] as const)
    await fill(id, value);
  await dialog.getByTestId('energy-add-profile').click();
  await fill('energy-hourly', '1 1 1');
  await expect(dialog.getByText('Zadejte 24 nezáporných čísel, teď jich je 3.')).toBeVisible();
  await fill('energy-hourly', new Array(24).fill('0,5').join(' '));
  await dialog.getByTestId('energy-add-ev').click();
  const car = dialog.getByTestId('energy-load-ev');
  await fill('energy-maxKw', '11', car);
  await fill('energy-minKw', '4,1', car);
  await fill('energy-kwh', '12', car);
  await dialog.getByTestId('energy-add-summer').click();

  await expect(dialog.getByTestId('energy-loadKwh')).toHaveText('24 kWh');
  await expect(dialog.getByTestId('energy-unservedKwh')).toHaveText('0 kWh');
  await expect(dialog.getByTestId('energy-issues')).toHaveCount(0);
  await dialog.getByTestId('energy-outage').check();
  await expect(dialog.getByTestId('energy-issues')).toHaveCount(0);
  await dialog.getByTestId('energy-loadKwh').scrollIntoViewIfNeeded();
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-energy.png` });
});
