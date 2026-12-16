import { expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  newProject,
  openConnect,
  pickItem,
  ribbonTab,
  selectMode,
  useTool,
} from './helpers';

test('RGB pásek na KNX LED stmívači: kanály, příkon a průřez podle délky kabelu', async ({
  page,
}) => {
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
  await clickMm(page, 3200, 300);
  await pickItem(page, 'GEN-LED24-RGB');
  await clickMm(page, 1000, 1500);
  await selectMode(page);

  // LED aktor se čtyřmi kanály
  await clickMm(page, 3200, 50);
  await page.getByTestId('panel-add-breaker').click();
  await page.getByTestId('panel-device').first().getByRole('button').first().click();
  await page.getByTestId('pd-kind').selectOption({ label: 'KNX aktor' });
  await page.getByTestId('pd-channel-type').selectOption({ label: 'LED CV' });
  await page.getByTestId('pd-channels').fill('4');
  await page.getByTestId('pd-channels').press('Enter');
  await page.getByTestId('pd-label').fill('AK1');
  await page.getByTestId('pd-label').press('Enter');

  await clickMm(page, 1000, 1500);
  await openConnect(page);
  await page.getByTestId('connect-mode-panel').click();
  await page.getByTestId('connect-device').selectOption({ label: 'AK1 · KNX aktor LED CV' });
  // na třetím kanálu by už nezbyly tři vedle sebe
  await expect(page.getByTestId('connect-channel').locator('option').nth(2)).toBeDisabled();
  await page.getByTestId('connect-save').click();
  await expect(page.getByTestId('link-status')).toHaveText('Připojeno: RP/AK1.A · RP/AK1.A.1');
  await page.getByTestId('connect-popover').getByRole('button', { name: 'Zrušit' }).click();

  await page.getByTestId('led-watts').fill('14,4');
  await page.getByTestId('led-watts').press('Enter');
  await page.getByTestId('led-length').fill('5');
  await page.getByTestId('led-length').press('Enter');
  await expect(page.getByTestId('led-power')).toHaveText('Příkon 72 W · proud kabelem 3 A');
  await expect(page.getByTestId('led-gap-cable')).toBeVisible();

  // trasa od rozvaděče k pásku
  await ribbonTab(page, 'Elektro');
  await useTool(page, 'Trasa');
  await clickMm(page, 3200, 400);
  await clickMm(page, 1000, 1400);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await selectMode(page);
  await clickMm(page, 1000, 1500);
  await expect(page.getByTestId('led-drops')).toBeVisible();
  await page.getByTestId('led-max-drop').fill('1');
  await page.getByTestId('led-max-drop').press('Enter');
  await expect(page.getByTestId('led-section-result')).toContainText('Doporučený průřez: ');
  await page.getByTestId('led-section').scrollIntoViewIfNeeded();
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-props.png` });

  if (process.env['SHOT']) {
    await pickItem(page, 'GEN-LED24-RGB');
    await page.getByTestId('catalog-search').fill('LED');
    await page.screenshot({ path: `${process.env['SHOT']}-cat.png` });
  }
});
