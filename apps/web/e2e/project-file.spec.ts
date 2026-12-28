import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { importUnderlay, openFloorSettings, openMore, ribbonTab } from './helpers';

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
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Uložit .edc' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('Rodinny-dum.edc');
  const bytes = await readFile((await download.path())!);

  await ribbonTab(page, 'Domů');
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
  // Import stejného souboru má vlastní lokální záznam, včetně původního podkladu.
  await name.fill('Kopie domu');
  await name.press('Enter');
  await openMore(page, 'Moje stavby');
  await page.getByRole('button', { name: /Rodinný dům/ }).click();
  await expect(name).toHaveValue('Rodinný dům');
  await openFloorSettings(page);
  await expect(page.getByText(/Měřítko: [\d.]+ mm\/px/)).toBeVisible();
  await expect(page.getByText('chybí soubor podkladu')).toHaveCount(0);
  await openMore(page, 'Moje stavby');
  await expect(page.getByRole('button', { name: /Kopie domu/ })).toBeVisible();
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

test('Moje stavby uloží i poslední změnu, najdou název bez diakritiky a oddělí historii', async ({
  page,
}) => {
  await page.goto('/');
  const name = page.getByLabel('Název projektu');
  await openMore(page, 'Moje stavby');
  await page.getByLabel('Název nové stavby').fill('Přízemí domu');
  await page.getByRole('button', { name: 'Vytvořit stavbu' }).click();
  await expect(name).toHaveValue('Přízemí domu');
  await page.getByRole('button', { name: 'Přidat podlaží' }).click();
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Nový projekt' }).click();
  await expect(name).toHaveValue('Nový projekt');
  await name.fill('Chata');
  await name.press('Enter');
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await expect(name).toHaveValue('Chata');
  await openMore(page, 'Moje stavby');
  await page.getByLabel('Hledat stavbu').fill('prizemi');
  const previous = page.getByRole('button', { name: /Přízemí domu/ });
  await expect(previous).toContainText('Podlaží 2');
  await previous.click();
  await expect(name).toHaveValue('Přízemí domu');
  await expect(page.getByTestId('floors')).toContainText('2. podlaží');
  await page.keyboard.press('Control+z');
  await expect(name).toHaveValue('Přízemí domu');
  await openMore(page, 'Moje stavby');
  await page.getByRole('button', { name: /Chata/ }).click();
  await expect(name).toHaveValue('Chata');
  await expect(page.getByTestId('floors')).not.toContainText('2. podlaží');
});

test('zastaralá karta nesmí přepsat práci uloženou v jiné kartě', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByTestId('plan-stats')).toBeVisible();
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByTestId('plan-stats')).toBeVisible();
  const name = page.getByLabel('Název projektu');
  await name.fill('První karta');
  await name.press('Enter');
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await ribbonTab(other, 'Domů');
  await other.getByRole('button', { name: 'Nový projekt' }).click();
  await expect(other.getByText(/Jiná karta uložila/)).toBeVisible();
  await page.reload();
  await expect(name).toHaveValue('První karta');
});

test('chyba zápisu při přepnutí zachová výkres i dřívější stavbu', async ({ page }) => {
  await page.goto('/');
  const title = page.getByLabel('Název projektu');
  await expect(page.getByTestId('plan-stats')).toBeVisible();
  await title.fill('První dům');
  await title.press('Enter');
  await openMore(page, 'Moje stavby');
  await page.getByLabel('Název nové stavby').fill('Druhý dům');
  await page.getByRole('button', { name: 'Vytvořit stavbu' }).click();
  await expect(title).toHaveValue('Druhý dům');
  await openMore(page, 'Moje stavby');
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
      if (this.name === 'autosave') {
        IDBObjectStore.prototype.put = put;
        throw new DOMException('Full', 'QuotaExceededError');
      }
      return put.apply(this, args);
    };
  });
  await page.getByRole('button', { name: /První dům/ }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(title).toHaveValue('Druhý dům');
  await openMore(page, 'Moje stavby');
  await page.getByRole('button', { name: /První dům/ }).click();
  await expect(title).toHaveValue('První dům');
});
