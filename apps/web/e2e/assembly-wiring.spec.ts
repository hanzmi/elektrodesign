import { type Page, expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject } from './helpers';

const pickItem = (page: Page, code: string) =>
  page.locator(`[data-testid="catalog-item"][data-code="${code}"]`).click();

test('zásuvky sloučené v rámečku se připojí jednou a jsou propojené mezi sebou', async ({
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
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 300);
  await clickMm(page, 1500, 300);
  await page.getByRole('button', { name: 'Výběr' }).click();
  await clickMm(page, 1000, 200);
  await page.keyboard.down('Shift');
  await clickMm(page, 1500, 200);
  await page.keyboard.up('Shift');
  await page.getByTestId('frame-horizontal').click();
  await expect(page.getByTestId('properties')).toContainText('Prvků v rámečku: 2');

  // návrh zapojení připojí rámeček jednou
  await page.getByTestId('proposal-open').click();
  await page.getByTestId('proposal-apply').click();
  await page.getByTestId('view-cables').click();
  await expect(page.getByTestId('cable-row')).toHaveCount(1);
  await page.getByTestId('view-plan').click();

  // jedna ze zásuvek je propojená v rámečku s druhou a připojení platí pro celý rámeček
  const bridged = page.getByTestId('link-bridged');
  await clickMm(page, 1215, 150);
  if (!(await bridged.isVisible())) await clickMm(page, 1285, 150);
  await expect(bridged).toContainText('Rámeček se připojuje jednou');
  await expect(page.getByTestId('link-status')).toContainText('FA');

  // jedním krokem zpět zmizí návrh, dalším rámeček i propojení
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(page.getByText('Prvků v rámečku')).toHaveCount(0);
});
