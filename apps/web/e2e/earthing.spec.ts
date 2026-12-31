import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, ribbonTab, selectMode } from './helpers';

test('uzemnění: zemnič, přípojnice, podklady, nález se skokem a soupis', async ({ page }) => {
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
  const dialog = page.getByTestId('foundation-panel');
  const open = async () => {
    await selectMode(page);
    await ribbonTab(page, 'Elektro');
    await page.getByTestId('open-earthing').click();
    await expect(dialog).toBeVisible();
  };
  await open();
  await expect(dialog.getByTestId('earthing-gaps')).toContainText('Není rozhodnuto');
  // z Elektra otevřená plocha umí zpět a jiná záložka nezmizí
  await page.getByTestId('step-strips').click();
  await expect(page.getByTestId('strip-start')).toBeVisible();
  await page.getByTestId('foundation-back').click();
  await open();
  await dialog.getByTestId('earthing-draw-electrode').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('route-tool-carries')).toHaveValue('earthing/electrode');
  for (const [id, value] of [
    ['route-tool-material', 'FeZn 30 × 4'],
    ['route-tool-height', '-800'],
  ] as const) {
    await page.getByTestId(id).fill(value);
    await page.getByTestId(id).press('Enter');
  }
  await clickMm(page, 0, 0);
  await clickMm(page, 4000, 0);
  await clickMm(page, 4000, 3000);
  await page.keyboard.press('Enter');

  await open();
  await dialog.getByTestId('earthing-place-earthRod').click();
  await clickMm(page, 0, 0);
  await open();
  await dialog.getByTestId('earthing-GEN-MET').click();
  await clickMm(page, 1500, 2850);

  await open();
  await dialog.getByTestId('earthing-lps').selectOption('yes');
  await dialog.getByTestId('earthing-maxOhm').fill('10');
  await dialog.getByTestId('earthing-maxOhm').press('Enter');
  await dialog.getByTestId('earthing-measuredOhm').fill('12,5');
  await dialog.getByTestId('earthing-measuredOhm').press('Enter');
  await expect(dialog.getByTestId('earthing-issue-ohmOver')).toContainText('12,5 Ω (mez 10 Ω)');
  await expect(dialog.getByTestId('earthing-issue-airMissing')).toBeVisible();
  await expect(dialog.getByTestId('earthing-issue-rodOpen')).toHaveCount(0);
  await expect(dialog.getByTestId('earthing-gaps')).toContainText('Zadané meze nemají zdroj.');
  await expect(dialog.getByTestId('earthing-quantities')).toContainText('Zemnič · FeZn 30 × 4');
  await expect(dialog.getByTestId('earthing-quantities')).toContainText('7 m');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-earth.png` });
  await dialog.getByTestId('earthing-issue-metOpen').getByTestId('earthing-jump').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('properties')).toContainText('MET');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-earth-plan.png` });

  await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await open();
  await expect(dialog.getByTestId('earthing-measuredOhm')).toHaveValue('');
});
