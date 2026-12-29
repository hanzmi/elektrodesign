import { type Locator, expect, test } from '@playwright/test';
import { newProject } from './helpers';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');

async function addBid(d: Locator, supplier: string, price: string, vat?: string) {
  await d.getByRole('button', { name: '+ Dodavatel nebo nabídka' }).click();
  await d.getByLabel('Dodavatel', { exact: true }).fill(supplier);
  await d.getByLabel('Celková cena').fill(price);
  if (vat) await d.getByRole('combobox', { name: 'Cena je' }).selectOption(vat);
}

test('poptávka, porovnání nabídek, výběr a přehled; po obnovení stránky zůstane', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await newProject(page);
  await page.getByTestId('area-site').click();
  const d = page.getByRole('dialog', { name: 'Řízení stavby' });
  await d.getByRole('tab', { name: 'Nabídky' }).click();
  await d.getByRole('button', { name: '+ Poptávka' }).click();
  await d.getByLabel('Co poptáváte').fill('Střecha');
  await d.getByLabel('Nabídky do').fill('2099-05-01');
  await d.getByRole('button', { name: 'Uložit poptávku' }).click();
  const card = d.getByRole('article', { name: 'Střecha' });
  await expect(card).toContainText('nikdo neosloven');

  await addBid(d, 'Tesař Novák', '250000');
  await d.locator('input[type=file]').setInputFiles({
    name: 'nabidka.pdf',
    mimeType: 'application/pdf',
    buffer: PDF,
  });
  await expect(d.getByText('nabidka.pdf')).toBeVisible();
  await d.getByRole('button', { name: 'Uložit nabídku' }).click();
  await addBid(d, 'Střechy Dvořák', '230000');
  await d.getByRole('button', { name: 'Uložit nabídku' }).click();
  await addBid(d, 'Bez sazby', '200000', 'excl');
  await d.getByRole('button', { name: 'Uložit nabídku' }).click();
  await expect(card).toContainText('k rozhodnutí');
  await expect(card.getByRole('row', { name: /Dvořák/ })).toContainText('nejnižší');
  await expect(card.getByRole('row', { name: /Bez sazby/ })).toContainText('nejde porovnat');

  // rozepsaná nabídka se bez dotazu neztratí
  await addBid(d, 'Rozepsaná', '1');
  page.once('dialog', (x) => x.dismiss());
  await d.getByRole('tab', { name: 'Přehled' }).click();
  await expect(d.getByLabel('Dodavatel', { exact: true })).toHaveValue('Rozepsaná');
  page.once('dialog', (x) => x.accept());
  await d.getByRole('button', { name: 'Zpět bez uložení' }).click();

  page.once('dialog', (x) => x.accept());
  await card.getByRole('row', { name: /Novák/ }).getByRole('button', { name: 'Přijmout' }).click();
  await expect(card).toContainText('vybráno: Tesař Novák');
  await expect(card.getByRole('row', { name: /Dvořák/ })).toContainText('nevybraná');
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-tenders.png' });
  await d.getByRole('tab', { name: 'Přehled' }).click();
  await expect(d.getByTestId('overview-tenders')).toContainText(/vybráno 1 · přijaté za 250\s000/);
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-overview.png' });

  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await page.getByTestId('area-site').click();
  await d.getByRole('tab', { name: 'Nabídky' }).click();
  await expect(card).toContainText('vybráno: Tesař Novák');
  const download = page.waitForEvent('download');
  await card.getByRole('button', { name: 'Stáhnout PDF' }).click();
  expect((await download).suggestedFilename()).toBe('nabidka.pdf');

  page.once('dialog', (x) => x.accept());
  await card.getByRole('button', { name: 'Zrušit přijetí' }).click();
  await expect(card.getByRole('row', { name: /Dvořák/ })).toContainText('došla');
});

test('na telefonu se okno vejde a tabulka nabídek se posouvá sama', async ({ page }) => {
  await newProject(page);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByTestId('area-site').click();
  const d = page.getByRole('dialog', { name: 'Řízení stavby' });
  await d.getByRole('tab', { name: 'Nabídky' }).click();
  await d.getByRole('button', { name: '+ Poptávka' }).click();
  await d.getByLabel('Co poptáváte').fill('Okna');
  await d.getByRole('button', { name: 'Uložit poptávku' }).click();
  await addBid(d, 'Okna s.r.o.', '1000');
  await d.getByRole('button', { name: 'Uložit nabídku' }).click();
  await expect(d.getByRole('row', { name: /Okna s\.r\.o\./ })).toBeVisible();
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-phone.png' });
  const wide = await d.evaluate((e) => e.scrollWidth - e.clientWidth);
  expect(wide).toBeLessThanOrEqual(1);
});
