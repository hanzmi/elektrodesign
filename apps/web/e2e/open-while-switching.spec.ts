import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { newProject, ribbonTab } from './helpers';

test('soubor otevřený během zakládání nového projektu se neztratí', async ({ page }) => {
  await newProject(page);
  const name = page.locator('.project-name');
  await name.fill('Chata');
  await name.press('Enter');
  const saved = page.waitForEvent('download');
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Uložit .edc' }).click();
  const file = await readFile((await (await saved).path())!);
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');

  // pomalé úložiště: zápis nového projektu čeká, dokud běží tato transakce
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const req = indexedDB.open('elektrodesign');
        req.onsuccess = () => {
          const store = req.result.transaction('autosave', 'readwrite').objectStore('autosave');
          const end = performance.now() + 1500;
          const hold = () => {
            if (performance.now() < end) store.count().onsuccess = hold;
            else req.result.close();
          };
          store.count().onsuccess = () => {
            hold();
            resolve();
          };
        };
      }),
  );
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Vytvořit stavbu' }).click();
  await page
    .getByTestId('open-input')
    .setInputFiles({ name: 'chata.edc', mimeType: 'application/zip', buffer: file });
  // přepnutí na nový projekt ještě běží
  await expect(page.getByRole('button', { name: 'Realizace', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Realizace', exact: true })).toBeEnabled();
  await expect(name).toHaveValue('Chata');
  // a zůstane i po obnovení stránky
  await page.reload();
  await expect(name).toHaveValue('Chata');
});
