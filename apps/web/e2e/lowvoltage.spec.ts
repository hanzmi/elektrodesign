import { type Page, expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  newProject,
  pickItem,
  ribbonTab,
  selectMode,
  showCatalog,
} from './helpers';

const stats = (page: Page) => page.getByTestId('plan-stats');
const tile = (page: Page, code: string) =>
  page.locator(`[data-testid="catalog-item"][data-code="${code}"]`);

test('slaboproud (v2 S1): datová zásuvka do rámečku se zásuvkou a filtr profese', async ({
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
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 300);
  // datová zásuvka těsně vedle silové → společný rámeček
  await pickItem(page, 'GEN-DZ-2');
  await clickMm(page, 1200, 300);
  // kamera samostatně
  await pickItem(page, 'GEN-KAM');
  await clickMm(page, 3000, 300);
  await expect(stats(page)).toContainText('Prvky: 3');

  await selectMode(page);
  // rámeček 2×: na výkrese po 240 mm kolem středu (1 035 mm)
  await clickMm(page, 1155, 200);
  await expect(page.getByTestId('device-item')).toHaveText('Datová zásuvka 2× RJ45');
  await expect(page.getByTestId('device-bound')).toHaveText('V rámečku');
  await page.keyboard.press('Escape');

  // filtr Elektro: paleta bez slaboproudu, kamera ztlumená a nejde vybrat
  await ribbonTab(page, 'Zobrazení');
  await page.getByTestId('discipline-electrical').click();
  await showCatalog(page);
  await expect(tile(page, 'GEN-ZAS-1')).toHaveCount(1);
  await expect(tile(page, 'GEN-KAM')).toHaveCount(0);
  await selectMode(page);
  await clickMm(page, 3000, 200);
  await expect(page.getByTestId('device-item')).toHaveCount(0);

  // filtr Slaboproud: paleta jen slaboproud, kamera jde vybrat
  await ribbonTab(page, 'Zobrazení');
  await page.getByTestId('discipline-lowVoltage').click();
  await showCatalog(page);
  await expect(tile(page, 'GEN-KAM')).toHaveCount(1);
  await expect(tile(page, 'GEN-ZAS-1')).toHaveCount(0);
  await selectMode(page);
  await clickMm(page, 3000, 200);
  await expect(page.getByTestId('device-item')).toHaveText('IP kamera (PoE)');
});
