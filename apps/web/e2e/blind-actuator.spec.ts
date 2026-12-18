import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, pickItem, selectMode } from './helpers';

test('žaluziový aktor: napájení elektroniky dole a jistič u každého kanálu', async ({ page }) => {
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
  await selectMode(page);
  await page.getByTestId('view-panel').click();
  for (let i = 0; i < 2; i++)
    await page.getByRole('button', { name: 'Jistič s chráničem', exact: true }).click();
  await page.getByRole('button', { name: 'KNX aktor', exact: true }).click();
  const ak = page.locator('[data-testid="panel-front-device"][data-label="AK1"]');
  await ak.click();
  const detail = page.getByTestId('panel-view-device');
  await detail.getByTestId('pd-channel-type').selectOption({ label: 'žaluziový' });
  await detail.getByTestId('pd-channels').fill('8');
  await detail.getByTestId('pd-channels').press('Enter');
  await detail.getByTestId('pd-fed-from').selectOption({ index: 1 });

  // u každého kanálu ▲, L a ▼ nahoře, dole L a N napájení elektroniky
  const ports = ak.locator('[data-testid="pf-port"]');
  await expect(ports).toHaveCount(26);
  await expect(ak.locator('[data-pole="AL"]')).toHaveCount(1);
  await expect(ak.locator('[data-pole="N"]')).toHaveCount(1);

  // každý kanál má svou volbu jističe, výchozí je jistič aktoru
  const channels = detail.getByTestId('pd-blind-channel');
  await expect(channels).toHaveCount(8);
  const breaker = (c: number) => channels.nth(c).getByTestId('pd-blind-breaker');
  await expect(breaker(0)).toHaveValue('');
  await expect(breaker(0).locator('option').first()).toContainText('jako aktor (FA01)');
  await breaker(4).selectOption({ label: 'FA02' });
  await expect(breaker(4)).not.toHaveValue('');
  await breaker(6).selectOption({ label: 'FA02' });
  await expect(breaker(6)).not.toHaveValue('');
  await expect(breaker(5)).toHaveValue('');

  // spínací proud kontaktů
  await detail.getByTestId('pd-blind-max').fill('6');
  await detail.getByTestId('pd-blind-max').press('Enter');
  await expect(detail.getByTestId('pd-blind-max')).toHaveValue('6');
  if (process.env['BLIND_SHOT'])
    await page.getByTestId('panel-front').screenshot({ path: process.env['BLIND_SHOT'] });

  // zpět na jistič aktoru
  await breaker(4).selectOption({ index: 0 });
  await expect(breaker(4)).toHaveValue('');
});
