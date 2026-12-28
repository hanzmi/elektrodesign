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
  const summary = page.getByText('Všechny výrobky a ceny');
  await summary.click();
  await page.getByLabel('Hledat výrobek').fill('ORDER-123');
  await expect(page.getByTestId('catalog-panel')).toContainText('240 Kč/ks');
  await summary.click();
  await selectMode(page);
  await clickMm(page, 500, 100);
  await page.getByLabel('Přidat přístroj DIN z katalogu').selectOption('DIN-TEST');
  await expect(page.getByTestId('panel-device')).toHaveCount(4);
  await page
    .getByTestId('panel-device')
    .filter({ hasText: /B16/ })
    .locator('.pd-head')
    .click({ timeout: 3000 });
  await expect(page.getByTestId('panel-board')).toContainText('Model · ORDER-123');

  // osazený přístroj → konkrétní výrobek s technickým listem, zpět jedním krokem
  await page.getByTestId('pd-product').selectOption('OEZ-41640');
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
