import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { newProject, ribbonTab } from './helpers';

test('telefon: druhý den stačí převzít údaje, zkontrolovat je a napsat práci', async ({ page }) => {
  test.setTimeout(90_000);
  await newProject(page);
  const open = page.getByRole('button', { name: 'Řízení', exact: true });
  await open.click();
  await page.setViewportSize({ width: 390, height: 800 });
  const d = page.getByRole('dialog', { name: 'Řízení stavby' });

  await d.getByRole('button', { name: 'Karta stavby' }).click();
  await d.getByLabel('Číslo povolení').fill('12/2026');
  await d.getByRole('button', { name: '+ Účastník' }).click();
  await d.getByLabel('Role').fill('Stavební dozor');
  await d.getByLabel('Změnu zapsal').fill('Jan Vzor');
  await d.getByRole('button', { name: 'Uložit kartu' }).click();
  await d.getByRole('button', { name: 'Karta stavby' }).click();
  await d.getByText('Historie změn (3)').click();
  await expect(d.locator('details li').filter({ hasText: 'Číslo povolení' })).toContainText(
    'Jan Vzor · Číslo povolení: — → 12/2026',
  );
  await d.getByRole('button', { name: 'Uložit kartu' }).click();

  // první den: vlastní práce i firma
  await d.getByRole('button', { name: '+ Přidat zápis' }).click();
  await d.getByLabel('Datum').fill('2026-12-01');
  await d.getByLabel('Zapsal').fill('Jan Vzor');
  await d.getByRole('button', { name: 'Jasno' }).click();
  for (const [i, surname] of ['Vzor', 'Zedník'].entries()) {
    await d.getByRole('button', { name: '+ Osoba' }).click();
    const row = d.getByRole('group', { name: 'Kdo pracoval' }).locator('.diary-line').nth(i);
    await row.getByLabel('Příjmení').fill(surname);
    await row.getByLabel('Od', { exact: true }).fill('08:00');
    await row.getByLabel('Do', { exact: true }).fill(i ? '12:30' : '16:00');
    if (i) await row.getByLabel('Druh').selectOption('paid');
  }
  await d.getByLabel('Den bez dodávek').check();
  await d.getByLabel('Provedené práce').fill('Příčky');
  await expect(d.getByTestId('diary-missing')).toContainText('mechanizace');
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-day.png' });
  await d.getByRole('button', { name: 'Uložit zápis' }).click();
  await expect(d).toContainText('vlastní práce 8 h, placení řemeslníci 4,5 h');

  // běžný den: pět dotyků a jedna věta
  await d.getByRole('button', { name: '+ Přidat zápis' }).click();
  await expect(d.getByLabel('Zapsal')).toHaveValue('Jan Vzor');
  await d.getByRole('button', { name: /Převzít pracovníky/ }).click();
  await d.getByLabel('Provedené práce').fill('Omítky');
  await d.getByRole('button', { name: 'Uložit zápis' }).click();
  await expect(d.getByRole('alert')).toContainText('Zkontrolujte převzaté údaje');
  await d.getByLabel('Zkontroloval jsem').check();
  await d.getByRole('button', { name: 'Uložit zápis' }).click();
  await expect(d).toContainText('vlastní práce 16 h, placení řemeslníci 9 h');

  // koncept se nepočítá a jde dokončit
  await d.getByRole('button', { name: '+ Přidat zápis' }).click();
  await d.getByRole('button', { name: 'Uložit jako koncept' }).click();
  await expect(d.locator('article').filter({ hasText: 'Koncept' })).toHaveCount(1);
  expect(await d.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-list.png' });

  await d.getByText('Zavřít').click();
  await page.setViewportSize({ width: 1280, height: 900 });
  const saved = page.waitForEvent('download');
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Uložit .edc' }).click();
  const buffer = await readFile((await (await saved).path())!);
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Vytvořit stavbu' }).click();
  await expect(page.getByTestId('save-state')).not.toHaveText('Ukládám…');
  await page
    .getByTestId('open-input')
    .setInputFiles({ name: 'a.edc', mimeType: 'application/zip', buffer });
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await open.click();
  await d.getByRole('tab', { name: 'Deník' }).click();
  await expect(d.locator('article')).toHaveCount(3);
});
