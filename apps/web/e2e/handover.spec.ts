import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { newProject, sitePage } from './helpers';

test('předání smlouvy: protokol PDF, konec záruky v přehledu a reklamace vady', async ({
  page,
}) => {
  page.on('dialog', (x) => x.accept());
  await newProject(page);
  await page.getByTestId('area-site').click();
  const d = sitePage(page);
  const tab = (name: string) => d.getByRole('tab', { name, exact: true }).click();
  const day = (shift: number) =>
    new Date(Date.now() + shift * 864e5).toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' });

  await tab('Smlouvy');
  await d.getByRole('button', { name: '+ Smlouva' }).click();
  await d.getByLabel('Předmět smlouvy').fill('Obklady koupelny');
  await d.getByLabel('Dodavatel', { exact: true }).fill('Obkladač Malý');
  await d.getByLabel('Sjednaná cena').fill('80000');
  await d.getByRole('button', { name: 'Uložit smlouvu' }).click();
  const card = d.getByRole('article', { name: 'Obklady koupelny' });
  await expect(card.getByRole('button', { name: 'Předání' })).toBeDisabled();
  await card.getByRole('button', { name: 'Upravit smlouvu' }).click();
  await d.getByLabel('Podepsáno dne').fill('2025-01-10');
  await d.getByRole('button', { name: 'Uložit smlouvu' }).click();

  await tab('Vady');
  await d.getByRole('button', { name: '+ Vada' }).click();
  await d.getByLabel('Co je potřeba opravit').fill('Prasklá dlaždice');
  await d.getByLabel('Smlouva', { exact: true }).selectOption({ index: 1 });
  await d.getByLabel('Zjištěno').fill(day(0));
  await d.getByRole('button', { name: 'Uložit vadu' }).click();
  const defect = d.getByRole('article', { name: 'Prasklá dlaždice' });
  await expect(defect.getByRole('button', { name: 'Reklamovat dnes' })).toHaveCount(0);

  await tab('Smlouvy');
  await expect(card).toContainText('Nepřevzaté vady: 1');
  await card.getByRole('button', { name: 'Předání' }).click();
  await expect(d.locator('form')).toContainText('Prasklá dlaždice');
  await d.getByLabel('Předané doklady').fill('Záruční listy, 2 klíče');
  // předáno před dvěma měsíci, záruka tři: konec je za měsíc a přehled ho připomene
  await d.getByLabel('Předáno dne').fill(day(-61));
  await d.getByLabel('Záruka (měsíce').fill('3');
  await d.getByLabel('Záruka (měsíce').press('Tab');
  await expect(d.locator('form')).toContainText('Záruka do');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-handover.png` });
  const waiting = page.waitForEvent('download');
  await d.getByRole('button', { name: 'Protokol PDF' }).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toContain('Předávací protokol');
  expect(
    readFileSync(await download.path())
      .subarray(0, 5)
      .toString(),
  ).toBe('%PDF-');
  if (process.env['SHOT']) await download.saveAs(`${process.env['SHOT']}-handover.pdf`);
  await d.getByRole('button', { name: 'Uložit předání' }).click();
  await expect(card).toContainText('Záruka do');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-contract.png` });

  await tab('Přehled');
  await expect(d.getByTestId('overview-next')).toContainText('Konec záruky: Obklady koupelny');
  await tab('Vady');
  await expect(defect).toContainText('Záruka do');
  await defect.getByRole('button', { name: 'Reklamovat dnes' }).click();
  await expect(defect).toContainText('Reklamováno');
  await d.getByRole('button', { name: 'Reklamace' }).click();
  await expect(defect).toBeVisible();
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-claim.png` });
});
