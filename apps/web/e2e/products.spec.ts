import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { loadEdc, saveEdc } from '@ed/io';
import { newProject, clickMm, selectMode } from './helpers';

test('Ceník a přidání katalogového jističe na DIN', async ({ page }) => {
  const { project } = loadEdc(readFileSync('../../fixtures/m4/reference.edc'));
  const model = {
    catalog: 'din',
    kind: 'breaker',
    name: 'Zkušební jistič',
    manufacturer: 'Test',
    orderCode: 'ORDER-123',
    code: 'DIN-TEST',
    priceCzk: 240,
    parameters: { ratedCurrentA: 16, poles: 1, characteristic: 'B', modules: 1 },
  };
  await newProject(page);
  await page.getByTestId('open-input').setInputFiles({
    name: 'Test.edc',
    mimeType: 'application/zip',
    buffer: Buffer.from(saveEdc({ ...project, catalogItems: [model] })),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('M4');
  await page.getByTestId('catalog-products').click();
  await page.getByTestId('picker-search').fill('ORDER-123');
  await expect(page.getByTestId('picker-item')).toContainText('240 Kč/ks');
  await page.keyboard.press('Escape');
  await selectMode(page);
  await clickMm(page, 500, 100);
  await page.getByTestId('panel-add-product').click();
  await page.getByTestId('picker-search').fill('DIN-TEST');
  await page.locator('[data-testid="picker-item"][data-code="DIN-TEST"]').click();
  await page.getByTestId('picker-apply').click();
  await expect(page.getByTestId('panel-device')).toHaveCount(4);
  await page
    .getByTestId('panel-device')
    .filter({ hasText: /B16/ })
    .locator('.pd-head')
    .click({ timeout: 3000 });
  await expect(page.getByTestId('panel-board')).toContainText('Model · ORDER-123');

  // osazený přístroj → konkrétní výrobek s technickým listem, zpět jedním krokem
  await page.getByTestId('pd-product').click();
  await page.locator('[data-testid="picker-item"][data-code="OEZ-41640"]').click();
  await expect(page.getByTestId('picker-effect')).toContainText('zapojení a umístění zůstanou');
  await page.getByTestId('picker-apply').click();
  await expect(page.getByTestId('pd-product-info')).toContainText('OEZ:41640 · ztráty 1,8 W');
  await expect(page.getByRole('link', { name: 'Technický list' })).toHaveAttribute(
    'href',
    /oez\.cz/,
  );
  if (process.env['ZZ_SHOT'])
    await page.getByTestId('panel-board').screenshot({ path: process.env['ZZ_SHOT'] });
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('pd-product-info')).toContainText('ORDER-123');
});
