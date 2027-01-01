import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, openConnect, pickItem, selectMode } from './helpers';

test('kabel ke světlu jde vést stropem, kabel mezi spínači podlahou', async ({ page }) => {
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
  await pickItem(page, 'GEN-SP-6');
  await clickMm(page, 600, 300);
  await clickMm(page, 2400, 300);
  await pickItem(page, 'GEN-SV-STROP');
  await clickMm(page, 2000, 1500);
  await selectMode(page);

  // druhý spínač svorkami za první, světlo za druhý
  await clickMm(page, 600, 120);
  await openConnect(page);
  await page.getByTestId('terminal-travellerA').getByRole('button').click();
  await clickMm(page, 2400, 120);
  await clickMm(page, 2400, 120);
  await page.getByTestId('control-pick').click();
  await clickMm(page, 2000, 1500);
  await page.getByTestId('connect-popover').getByRole('button', { name: 'Zavřít' }).click();

  const entry = page.getByTestId('cable-entry-power');
  const finding = page.getByTestId('cable-finding').filter({ hasText: 'kabel jde přímo' });
  await clickMm(page, 2400, 120);
  await expect(page.getByTestId('cable-length-power')).toContainText('bez trasy');
  await entry.selectOption('floorConduit');
  await expect(page.getByTestId('cable-length-power')).toContainText('volně');
  await expect(finding).toBeVisible();

  await clickMm(page, 2000, 1500);
  await expect(entry).toHaveValue('auto');
  await entry.selectOption('ceilingConduit');
  await expect(page.getByTestId('cable-length-power')).toContainText('volně');
  // volba světla se kabelu mezi spínači nedotkla
  await clickMm(page, 2400, 120);
  await expect(entry).toHaveValue('floorConduit');

  // stejná volba je i ve 3D u vybraného prvku
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const dialog = page.getByRole('region', { name: '3D náhled stavby' });
  const canvas = dialog.locator('canvas');
  await expect(canvas).toBeVisible();
  const cables = dialog.getByTestId('model-cable');
  await expect(async () => {
    const box = (await canvas.boundingBox())!;
    for (let y = 0.2; y < 0.6; y += 0.02)
      for (let x = 0.4; x < 0.62; x += 0.015) {
        await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
        if (await cables.count()) return;
      }
    throw new Error('prvek se nepodařilo vybrat');
  }).toPass({ timeout: 25000 });
  const shot = process.env['ENTRY_SHOT'];
  if (shot) await page.screenshot({ path: shot });
  await cables.first().getByRole('combobox').selectOption('auto');
  await dialog.getByText('Zavřít').click();
  await page.keyboard.press('Control+z');
});
