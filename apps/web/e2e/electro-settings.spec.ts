import { expect, test } from '@playwright/test';
import { newProject, openView } from './helpers';

test('Nastavení elektro funguje i bez připojených prvků a sdílí hodnoty s ostatními pohledy', async ({
  page,
}) => {
  await newProject(page);
  await openView(page, 'cables');
  await expect(page.getByTestId('view-cables')).toHaveText('Nastavení');
  // Nastavení je poslední záložka a tabulky v něm nejsou
  await expect(page.locator('.ribbon-views button[aria-pressed]').last()).toHaveText('Nastavení');
  await expect(page.getByTestId('cables-export')).toHaveCount(0);
  await expect(page.getByTestId('sizing')).toHaveCount(0);
  await expect(page.getByTestId('auto-route-open')).toHaveCount(0);
  await expect(page.getByTestId('view-draw-route')).toHaveCount(0);
  await expect(page.locator('.ribbon-body')).toHaveCount(0);
  const led = page.getByTestId('project-led-max-drop');
  await expect(led).toBeVisible();
  await expect(led).toHaveValue('');
  await led.fill('6');
  await led.press('Enter');
  await page.getByRole('heading', { name: 'Nastavení elektro' }).click();
  await page.keyboard.press('Control+z');
  await expect(led).toHaveValue('');
  await page.keyboard.press('Control+y');
  await expect(led).toHaveValue('6');
  if (process.env['SET_SHOT']) await page.screenshot({ path: process.env['SET_SHOT'] });
  await page.getByTestId('settings-supply').click();
  await expect(page.getByTestId('incoming-network')).toBeVisible();
  await expect(page.getByTestId('supply-voltage')).toHaveValue('230');
  await page.getByTestId('settings-placement').click();
  const height = page.getByTestId('placement-height-socket');
  await expect(height).toHaveValue('300');
  await height.fill('450');
  await height.press('Enter');
  await page.getByTestId('settings-data').click();
  const cable = page.getByTestId('rack-data-cable');
  await cable.fill('Cat 6A test');
  await cable.press('Enter');
  await expect(page.getByTestId('alarm-backup_h')).toBeVisible();
  await openView(page, 'rack');
  await page.getByTestId('net-tab-rack').click();
  await page.getByTestId('rack-options').click();
  await expect(cable).toHaveValue('Cat 6A test');
  await openView(page, 'cables');
  await expect(led).toHaveValue('6');
  await expect(height).toHaveValue('450');
  await expect(page.getByTestId('sizing-max-drop')).toHaveValue('5');
  await expect(page.getByTestId('sizing-max-drop-lighting')).toHaveValue('3');
});
