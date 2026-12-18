import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, pickItem, selectMode } from './helpers';

test('žaluziový aktor: skupiny kanálů s vlastním jističem a napájení elektroniky', async ({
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

  // u každého kanálu ▲, L a ▼; dole nic, dokud se elektronika nenapájí 230 V
  const ports = ak.locator('[data-testid="pf-port"]');
  await expect(ports).toHaveCount(24);
  await expect(ak.locator('[data-pole="AL"]')).toHaveCount(1);
  await detail.getByTestId('pd-mains-powered').check();
  await expect(ports).toHaveCount(26);
  await expect(ak.locator('[data-pole="N"]')).toHaveCount(1);

  // druhá skupina od kanálu E z druhého jističe
  await detail.getByTestId('pd-blind-add').click();
  const groups = detail.getByTestId('pd-blind-group');
  await expect(groups).toHaveCount(2);
  await expect(groups.nth(0)).toContainText('A–D');
  await expect(groups.nth(1)).toContainText('E–H');
  await detail.getByTestId('pd-blind-breaker').selectOption({ index: 2 });
  await expect(detail.getByTestId('pd-blind-breaker')).not.toHaveValue('');
  await detail.getByTestId('pd-blind-from').selectOption({ label: 'G' });
  await expect(groups.nth(0)).toContainText('A–F');
  await expect(groups.nth(1)).toContainText('G–H');

  // spínací proud kontaktů menší než jistič skupiny → nález
  await detail.getByTestId('pd-blind-max').fill('6');
  await detail.getByTestId('pd-blind-max').press('Enter');
  await expect(detail.getByTestId('pd-blind-max')).toHaveValue('6');
  if (process.env['BLIND_SHOT'])
    await page.getByTestId('panel-front').screenshot({ path: process.env['BLIND_SHOT'] });

  await detail.getByTestId('pd-blind-remove').click();
  await expect(groups).toHaveCount(1);
  await expect(groups.nth(0)).toContainText('A–H');
});
