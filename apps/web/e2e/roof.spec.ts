import { expect, test } from '@playwright/test';
import { drawPolyline, newProject, startWalls } from './helpers';

const shot = process.env['SHOT'];

test('střecha domu do L: dvě sedla, úžlabí, krov, výkaz, 3D a řez', async ({ page }) => {
  test.setTimeout(90_000);
  await newProject(page);
  await startWalls(page);
  await page.getByRole('button', { name: 'Obvodová', exact: true }).click();
  await drawPolyline(
    page,
    [
      [0, 0],
      [6000, 0],
      [6000, 3000],
      [2500, 3000],
      [2500, 4000],
      [0, 4000],
    ],
    true,
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByTestId('open-roof').click();
  const dialog = page.getByRole('dialog', { name: 'Střecha' });

  // sedlo nad celým obrysem do L nejde, obdélník ano
  await dialog.getByTestId('roof-new-name').fill('Hlavní');
  await dialog.getByTestId('roof-new-pitch').fill('40');
  await dialog.getByTestId('roof-add').click();
  await expect(dialog.getByTestId('roof-issues')).toContainText('potřebuje obdélník');
  await dialog.getByRole('button', { name: 'Smazat část' }).click();
  await dialog.getByTestId('roof-new-name').fill('Hlavní');
  await dialog.getByTestId('roof-new-pitch').fill('40');
  await dialog.getByTestId('roof-new-site').selectOption({ index: 1 });
  await dialog.getByTestId('roof-add').click();
  await expect(dialog.getByTestId('roof-issues')).toHaveCount(0);
  const parts = dialog.getByTestId('roof-part');
  await expect(parts.first().getByTestId('roof-result')).toContainText('Hřeben 6,2 m');

  await dialog.getByTestId('roof-new-name').fill('Křídlo');
  await dialog.getByTestId('roof-new-pitch').fill('40');
  await dialog.getByTestId('roof-add').click();
  await expect(parts).toHaveCount(2);
  await parts.nth(1).getByTestId('roof-side').selectOption({ label: 'vpravo · 1 m' });
  await expect(parts.nth(1).getByTestId('roof-result')).toContainText('Úžlabí');
  await expect(dialog.getByText('Celý obrys podlaží už střechu má.')).toBeVisible();

  // úžlabí patří celé připojené části
  await expect(parts.first().getByTestId('roof-result')).not.toContainText('Úžlabí');

  const main = parts.first();
  await main.getByTestId('roof-eave').fill('500');
  await main.getByTestId('roof-eave').press('Enter');
  await main.getByTestId('roof-layers-open').click();
  await main.getByTestId('roof-layers-new-name').fill('Betonová taška');
  await main.getByTestId('roof-layers-new-thicknessMm').fill('40');
  await main.getByTestId('roof-layers-add').click();
  await main.getByTestId('roof-wood-open').click();
  await main.getByTestId('rafter-widthMm').fill('100');
  await main.getByTestId('rafter-heightMm').fill('180');
  await main.getByTestId('rafter-spacingMm').fill('900');
  await main.getByTestId('rafter-add').click();
  await expect(main.getByTestId('roof-result')).toContainText('krokve 16 ks');
  await main.getByTestId('roof-edges-open').click();
  await main.getByTestId('roof-edge-ridge').fill('Hřebenáč');
  await main.getByTestId('roof-edge-ridge').press('Enter');
  const table = dialog.getByTestId('roof-materials');
  await expect(table).toContainText('Krokve · 100 × 180 mm');
  await expect(table).toContainText('Vrstva střechy · Betonová taška · 40 mm');
  await expect(table).toContainText('Hřeben · Hřebenáč');
  await expect(table).toContainText('Montáž krovu');
  if (shot) await dialog.screenshot({ path: `${shot}-roof.png` });
  if (shot) {
    await main.scrollIntoViewIfNeeded();
    await dialog.evaluate((el) => el.scrollTo(0, 0));
    await page.screenshot({ path: `${shot}-roof1.png` });
  }

  await dialog.getByRole('button', { name: 'Ukázat ve 3D' }).click();
  await expect(page.getByRole('checkbox', { name: 'Střecha' })).toBeChecked();
  if (shot) {
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${shot}-roof3d.png` });
  }
  await page.getByTestId('space-view-section').click();
  await page.getByTestId('section-axis').selectOption('y');
  await expect(page.getByTestId('section-roof').first()).toBeVisible();
  if (shot) await page.screenshot({ path: `${shot}-roofsection.png` });
});
