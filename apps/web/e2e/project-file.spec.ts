import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { importUnderlay, openFloorSettings } from './helpers';

test('nový projekt → uložit .edc → otevřít → stejný obsah', async ({ page }) => {
  await page.goto('/');
  const name = page.getByLabel('Název projektu');
  await expect(name).toHaveValue('Nový projekt');

  await name.fill('Rodinný dům');
  await name.press('Enter');
  await page.getByRole('button', { name: 'Přidat podlaží' }).click();
  await expect(page.getByTestId('floors')).toContainText('2. podlaží');

  // zpět/vpřed přes příkazy jádra
  await page.getByRole('button', { name: 'Zpět' }).click();
  await expect(page.getByTestId('floors')).not.toContainText('2. podlaží');
  await page.getByRole('button', { name: 'Vpřed' }).click();
  await expect(page.getByTestId('floors')).toContainText('2. podlaží');

  // podklad se uloží do souboru projektu
  await importUnderlay(page, '../../fixtures/rastr/two-bedroom-kotovany.jpg');
  await openFloorSettings(page);
  await expect(page.getByText(/Měřítko: [\d.]+ mm\/px/)).toBeVisible();

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Uložit .edc' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('Rodinny-dum.edc');
  const bytes = await readFile((await download.path())!);

  await page.getByRole('button', { name: 'Nový projekt' }).click();
  await expect(name).toHaveValue('Nový projekt');
  await expect(page.getByTestId('floors')).not.toContainText('2. podlaží');

  await page.getByTestId('open-input').setInputFiles({
    name: 'Rodinny-dum.edc',
    mimeType: 'application/zip',
    buffer: bytes,
  });
  await expect(name).toHaveValue('Rodinný dům');
  await expect(page.getByTestId('floors')).toContainText('2. podlaží');
  await openFloorSettings(page);
  await expect(page.getByText(/Měřítko: [\d.]+ mm\/px/)).toBeVisible();
  await expect(page.getByText('chybí soubor podkladu')).toHaveCount(0);
});

test('poškozený soubor ukáže srozumitelnou chybu', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles({
    name: 'spatny.edc',
    mimeType: 'application/zip',
    buffer: Buffer.from('není zip'),
  });
  await expect(page.getByRole('alert')).toHaveText('Soubor není platný projekt .edc.');
});
