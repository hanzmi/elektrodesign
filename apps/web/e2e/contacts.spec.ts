import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, openConnect, pickItem, selectMode } from './helpers';

test('okenní kontakt se připojí na vstup KNX binárního vstupu a na rozhraní v krabici', async ({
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
  await pickItem(page, 'GEN-OKNO-KONTAKT');
  await clickMm(page, 600, 300);
  await clickMm(page, 1600, 300);
  await pickItem(page, 'GEN-KNX-BI2');
  await clickMm(page, 1600, 2700);
  await selectMode(page);

  // bez binárního vstupu v rozvaděči okno řekne, co chybí
  await clickMm(page, 600, 130);
  const status = page.getByTestId('link-status');
  await expect(status).toHaveText('Nepřipojeno');
  await openConnect(page);
  await expect(page.getByTestId('connect-no-inputs')).toBeVisible();

  // binární vstup; jistič se kontaktu nenabízí
  await clickMm(page, 3200, 50);
  await page.getByTestId('panel-add-breaker').click();
  await page.getByTestId('panel-add-breaker').click();
  await page.getByTestId('panel-device').first().getByRole('button').first().click();
  await page.getByTestId('pd-kind').selectOption({ label: 'KNX binární vstup' });
  await page.getByTestId('pd-channels').fill('4');
  await page.getByTestId('pd-channels').press('Enter');
  await page.getByTestId('pd-label').fill('BI01');
  await page.getByTestId('pd-label').press('Enter');

  await clickMm(page, 600, 130);
  await expect(page.getByTestId('connect-device').locator('option')).toHaveCount(2);
  // u přístroje je vidět, kolik vstupů zbývá
  await page
    .getByTestId('connect-device')
    .selectOption({ label: 'BI01 · KNX binární vstup – volné 4/4' });
  await page.getByTestId('connect-save').click();
  await expect(status).toHaveText('Připojeno: RP/BI01.1 · RP/BI01.1.1');
  await expect(page.getByTestId('cable-signal')).toContainText('Signální kabel kontaktu');
  await page.screenshot({ path: process.env['SHOT'] ?? 'test-results/contact.png' });

  // druhému kontaktu se nabídne první volný vstup; pak ho přepojit na rozhraní v krabici
  await clickMm(page, 1600, 130);
  await page
    .getByTestId('connect-device')
    .selectOption({ label: 'BI01 · KNX binární vstup – volné 3/4' });
  await expect(page.getByTestId('connect-channel')).toHaveValue('2');
  await page.getByTestId('connect-mode-device').click();
  await page.getByTestId('connect-pick').click();
  await clickMm(page, 1600, 2870);
  await expect(status).toContainText('Připojeno na vstup: ');
});
