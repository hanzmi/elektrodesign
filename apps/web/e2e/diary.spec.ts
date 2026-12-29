import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { newProject, ribbonTab } from './helpers';
test('deník propojí fakturu, uloží fotku a přenese zápis přes .edc', async ({ page }) => {
  test.setTimeout(120000);
  await newProject(page);
  await page.getByRole('button', { name: 'Rozpočet', exact: true }).click();
  const b = page.getByRole('dialog', { name: 'Materiál a rozpočet' });
  await b.getByText('Faktury', { exact: true }).click();
  await b.getByText('Přidat fakturu').click();
  await b.getByLabel('Dodavatel').fill('Test');
  await b.getByLabel('Číslo faktury').fill('F-01');
  await b.getByLabel('Částka (Kč)').fill('250');
  await b.getByText('Uložit fakturu').click();
  await b.getByText('Zavřít').click();
  const open = () => page.getByRole('button', { name: 'Řízení', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Řízení stavby' });
  await open();
  await d.getByText('Přidat zápis').click();
  await d.getByLabel('Provedené práce').fill('Montáž zásuvek');
  await d.getByLabel('Pracovníci').fill('Elektro');
  await d.getByLabel('Počasí').fill('Jasno');
  await d.getByRole('checkbox', { name: /F-01/ }).check();
  const png = await page.evaluate(
    () => document.createElement('canvas').toDataURL().split(',')[1]!,
  );
  await d.getByLabel('Přidat fotografie').setInputFiles({
    name: 'stavba.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  });
  await expect(d.locator('img')).toBeVisible();
  await d.getByText('Uložit zápis').click();
  await expect(d.locator('article')).toContainText('F-01');
  await d.getByText('Zavřít').click();
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await open();
  await d.getByRole('tab', { name: 'Deník' }).click();
  await expect(d.locator('article')).toContainText('Montáž zásuvek');
  await d.getByText('Zavřít').click();
  const saved = page.waitForEvent('download');
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Uložit .edc' }).click();
  const buffer = await readFile((await (await saved).path())!);
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Vytvořit stavbu' }).click();
  await expect(page.getByTestId('save-state')).not.toHaveText('Ukládám…');
  await page
    .getByTestId('open-input')
    .setInputFiles({ name: 'denik.edc', mimeType: 'application/zip', buffer });
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await open();
  await d.getByRole('tab', { name: 'Deník' }).click();
  await expect(d.locator('article')).toContainText('F-01');
  await expect
    .poll(() => d.locator('img').evaluate((i) => (i as HTMLImageElement).naturalWidth))
    .toBe(300);
  await d.getByText('Upravit').click();
  await d.getByLabel('Provedené práce').fill('Hotovo');
  await d.getByText('Uložit zápis').click();
  await expect(d.locator('article')).toContainText('Hotovo');
  page.once('dialog', (dialog) => dialog.accept());
  await d.getByText('Smazat').click();
  await expect(d.locator('article')).toHaveCount(0);
});
