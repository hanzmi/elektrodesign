import { expect, test } from '@playwright/test';
import { clickMm, newProject, pickItem, ribbonTab, selectMode } from './helpers';

test('Zobrazení skryje celou skupinu prvků; vkládání skupinu zase ukáže', async ({ page }) => {
  await newProject(page);
  await pickItem(page, 'GEN-SV-STROP');
  await clickMm(page, 3200, 300);
  await pickItem(page, 'GEN-LED24-CCT');
  await clickMm(page, 1000, 1500);
  await clickMm(page, 2000, 1500);
  await selectMode(page);
  await page.keyboard.press('Escape');

  await ribbonTab(page, 'Zobrazení');
  const button = page.getByTestId('hidden-groups');
  await expect(button).toHaveText('Zobrazeny všechny');
  await button.click();
  // nabídka má jen skupiny, které v projektu jsou
  await expect(page.getByRole('menuitemcheckbox')).toHaveCount(2);
  const led = page.getByTestId('show-group-led');
  await expect(led).toContainText('(2)');
  await led.click();
  await expect(led).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('plan-hidden')).toContainText('2 prvky skryté');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-hid.png` });
  await page.keyboard.press('Escape');
  await expect(button).toHaveText('Skryta 1 skupina');

  // na skrytý prvek nejde kliknout
  await selectMode(page);
  await clickMm(page, 1000, 1500);
  await expect(page.getByTestId('led-section')).toHaveCount(0);

  // vkládaný prvek musí být vidět
  await pickItem(page, 'GEN-LED24-CCT');
  await expect(page.getByTestId('plan-hidden')).toHaveCount(0);
  await selectMode(page);
  await clickMm(page, 1000, 1500);
  await expect(page.getByTestId('led-section')).toBeVisible();
});
