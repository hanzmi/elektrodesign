import { test, expect } from '@playwright/test';
import { newProject, drawPolyline } from './helpers';
test('3D náhled zobrazí podlaží a umožní skrýt stěnu', async ({ page }) => {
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
  await page.getByTestId('room-design').click();
  await page.getByTestId('room-apply').click();
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '3D náhled stavby' });
  const canvas = dialog.locator('canvas');
  await expect(canvas).toBeVisible();
  const bands = dialog.getByLabel('Instalační zóny');
  await bands.check();
  await expect(dialog.getByTestId('band-legend')).toBeVisible();
  const restore = dialog.getByRole('button', { name: /Vrátit stěny/ });
  await expect(restore).toBeDisabled();
  await expect(async () => {
    const size = await canvas.boundingBox();
    await canvas.click({ position: { x: size!.width / 2, y: size!.height * 0.73 } });
    await expect(restore).toBeEnabled({ timeout: 500 });
  }).toPass({ timeout: 8000 });
  await restore.click();
  await expect(restore).toBeDisabled();
  await dialog.getByLabel('Strop').check();
  await dialog.getByLabel('Průhledné stěny').uncheck();
  await dialog.getByText('Výchozí pohled').click();
  await expect(dialog.getByLabel('Strop')).not.toBeChecked();
  await expect(bands).not.toBeChecked();
  await dialog.getByText('Zavřít').click();
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 4');
});
