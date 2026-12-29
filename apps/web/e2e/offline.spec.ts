import { expect, test } from '@playwright/test';
import { leaveHome, newProject, ribbonTab } from './helpers';

test.use({ serviceWorkers: 'allow' });

test('bez signálu jde zapsat den s fotkou, rozepsaný zápis přežije a fotka je v záloze', async ({
  page,
  context,
}) => {
  test.setTimeout(45_000);
  await newProject(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await context.setOffline(true);
  await page.reload();
  const open = page.getByRole('button', { name: 'Řízení', exact: true });
  await open.click();
  const d = page.getByRole('dialog', { name: 'Řízení stavby' });
  await d.getByRole('button', { name: '+ Přidat zápis' }).click();
  await d.getByLabel('Provedené práce').fill('Kabely v kuchyni');
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 40;
    c.getContext('2d')!.fillRect(0, 0, 20, 40);
    return c.toDataURL('image/png').split(',')[1]!;
  });
  await d
    .getByLabel('Fotografie')
    .setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(d.locator('.diary-photo img')).toHaveCount(1);
  // uložení rozepsaného textu je zpožděné, počkat na obsah v databázi
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<number>((resolve, reject) => {
            const q = indexedDB.open('elektrodesign');
            q.onerror = () => reject(q.error);
            q.onsuccess = () => {
              const g = q.result.transaction('diaryDrafts').objectStore('diaryDrafts').getAll();
              g.onsuccess = () => {
                q.result.close();
                resolve(Object.keys(g.result[0]?.photos ?? {}).length);
              };
            };
          }),
      ),
    )
    .toBe(1);

  await page.reload();
  await open.click();
  await expect(d.getByTestId('diary-unsaved')).toBeVisible();
  await d.getByRole('button', { name: 'Pokračovat v zápisu' }).click();
  await expect(d.getByLabel('Provedené práce')).toHaveValue('Kabely v kuchyni');
  await expect(d.locator('.diary-photo img')).toHaveCount(1);
  await d.getByRole('button', { name: 'Uložit zápis' }).click();
  await expect(d.locator('article img')).toHaveCount(1);
  await expect(d.getByTestId('diary-unsaved')).toHaveCount(0);
  // PDF deníku nesmí potřebovat síť
  const pdf = page.waitForEvent('download');
  await d.getByRole('button', { name: 'Stáhnout deník PDF' }).click();
  await pdf;
  await d.getByText('Zavřít', { exact: true }).click();
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');

  await ribbonTab(page, 'Domů');
  await page.getByTestId('home-item-backup').getByRole('button').click();
  const backups = page.getByTestId('backups');
  await backups.getByRole('button', { name: 'Zálohovat teď' }).click();
  await expect(backups.getByRole('status')).toHaveText('Aktuální stav je v zálohách.');
  await leaveHome(page);
  await open.click();
  await d.getByRole('tab', { name: 'Deník' }).click();
  page.once('dialog', (x) => x.accept());
  await d.locator('article').getByRole('button', { name: 'Smazat' }).click();
  await expect(d.locator('article')).toHaveCount(0);
  await d.getByText('Zavřít', { exact: true }).click();
  await ribbonTab(page, 'Domů');
  await page.getByTestId('home-item-backup').getByRole('button').click();
  await backups
    .locator('[data-reason="manual"]')
    .getByRole('button', { name: 'Obnovit', exact: true })
    .click();
  await backups.getByRole('button', { name: 'Obnovit jako samostatnou stavbu' }).click();
  await expect(page.getByRole('status')).toContainText('Obnovena záloha');
  await open.click();
  await d.getByRole('tab', { name: 'Deník' }).click();
  await expect(d.locator('article img')).toHaveCount(1);

  await context.setOffline(false);
  await d.getByText('Zavřít', { exact: true }).click();
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await open.click();
  await d.getByRole('tab', { name: 'Deník' }).click();
  await expect(d.locator('article img')).toHaveCount(1);
});
