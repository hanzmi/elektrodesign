import { readFile } from 'node:fs/promises';
import { loadEdc } from '@ed/io';
import { type Page, expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  newProject,
  openView,
  pickItem,
  pickProduct,
  ribbonTab,
  selectMode,
} from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/swap-${name}.png` });
};
const row = (page: Page, code: string) =>
  page.locator(`[data-testid="picker-item"][data-code="${code}"]`);

const house = (page: Page) =>
  drawPolyline(
    page,
    [
      [0, 0],
      [5000, 0],
      [5000, 3000],
      [0, 3000],
    ],
    true,
  );

test('zásuvka a KNX tlačítko: přehled, zrušení, důvod odmítnutí a Zpět', async ({ page }) => {
  await newProject(page);
  await house(page);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 200);
  await pickItem(page, 'GEN-KNX-TL2');
  await clickMm(page, 3000, 200);
  await selectMode(page);
  await clickMm(page, 1000, 200);
  const product = page.getByTestId('device-product');
  await product.click();
  // nabízí jen stejný druh prvku
  await expect(page.getByTestId('picker-limits')).toContainText('Jen druh');
  await page.getByTestId('picker-search').fill('GEN-SP-1');
  await expect(page.getByTestId('picker-empty')).toBeVisible();
  // podlahová krabice se montuje jinam
  await page.getByTestId('picker-search').fill('GEN-ZAS');
  await row(page, 'GEN-ZAS-PODL').click();
  await expect(page.getByTestId('picker-facts')).toBeVisible();
  await expect(page.getByTestId('picker-apply')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('product-picker')).toContainText('montuje jinam');
  await shot(page, 'odmitnuti');
  // prohlížení a zavření nic nezmění
  await row(page, 'GEN-ZAS-2').click();
  await expect(page.getByTestId('picker-effect')).toContainText('Poloha, zapojení a kabely');
  await shot(page, 'zasuvka');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('properties')).toContainText('jednonásobná');
  await pickProduct(product, 'GEN-ZAS-2');
  await expect(page.getByTestId('properties')).toContainText('dvojnásobná');
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('properties')).toContainText('jednonásobná');

  await clickMm(page, 3000, 200);
  await pickProduct(product, 'GEN-KNX-TL4');
  await expect(page.getByTestId('properties')).toContainText('4násobné');
});

test('model přístroje v racku a typ kabelu z katalogu; údaje zůstanou v souboru', async ({
  page,
}) => {
  await newProject(page);
  await house(page);
  await pickItem(page, 'GEN-DR');
  await clickMm(page, 400, 300);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 2000, 200);
  await selectMode(page);
  await clickMm(page, 2000, 200);
  await pickProduct(page.getByTestId('device-product'), 'GEN-ZAS-IP44');
  await openView(page, 'rack');
  await page.getByTestId('net-tab-rack').click();
  await page.getByTestId('rack-create').click();
  await page.getByTestId('rack-options').click();
  await pickProduct(page.getByTestId('rack-data-cable-pick'), 'CABLE-U-UTP-CAT6');
  await expect(page.getByTestId('rack-data-cable')).toHaveValue('U/UTP Cat6');

  await page.getByTestId('rack-add-kind').selectOption('switch');
  await page.getByTestId('rack-add-device').click();
  await page.locator('[data-testid="rack-device"][data-kind="switch"] text').click();
  const model = page.getByTestId('rack-device-model');
  await model.click();
  await row(page, 'USW-Pro-24-PoE').click();
  await expect(page.getByTestId('picker-effect')).toContainText('Označení, pozice a zapojení');
  await shot(page, 'rack');
  await page.getByTestId('picker-apply').click();
  await page.getByTestId('rack-open-ports').click();
  await expect(page.getByLabel('Rychlost portu 25', { exact: true })).toHaveValue('10000');
  await page.getByTestId('net-tab-rack').click();
  await pickProduct(model, 'USW-Pro-Max-24-PoE');
  await page.keyboard.press('Control+z');

  const saved = page.waitForEvent('download');
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Uložit .edc' }).click();
  const buffer = await readFile((await (await saved).path())!);
  const { project } = loadEdc(buffer);
  expect(Object.values(project.rackDevices)).toMatchObject([
    { kind: 'switch', modelCode: 'USW-Pro-24-PoE', ports: 26 },
  ]);
  expect(project.lowVoltage.dataCableType).toBe('U/UTP Cat6');
  expect(Object.values(project.devices).map((d) => d.catalogCode)).toContain('GEN-ZAS-IP44');

  // nové spuštění: okno výběru si z dřívějška nic nepamatuje
  await page.goto('/');
  await page
    .getByTestId('open-input')
    .setInputFiles({ name: 'vymena.edc', mimeType: 'application/zip', buffer });
  await openView(page, 'rack');
  await page.getByTestId('net-tab-rack').click();
  await page.locator('[data-testid="rack-device"][data-kind="switch"] text').click();
  await model.click();
  // po otevření souboru okno ví, co je použité
  await expect(row(page, 'USW-Pro-24-PoE')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('picker-apply')).toHaveAttribute('aria-disabled', 'true');
});
