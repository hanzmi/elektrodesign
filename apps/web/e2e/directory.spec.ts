import { expect, test } from '@playwright/test';
import { newProject, sitePage } from './helpers';

test('adresář: jméno z nabídky se přidá, napovídá ve smlouvě a po přejmenování vazba zůstane', async ({
  page,
}) => {
  page.on('dialog', (x) => x.accept());
  await newProject(page);
  await page.getByTestId('area-site').click();
  const d = sitePage(page);
  const tab = (name: string) => d.getByRole('tab', { name, exact: true }).click();
  await tab('Nabídky');
  await d.getByRole('button', { name: '+ Poptávka' }).click();
  await d.getByLabel('Co poptáváte').fill('Střecha');
  await d.getByRole('button', { name: 'Uložit poptávku' }).click();
  await d.getByRole('button', { name: '+ Dodavatel nebo nabídka' }).click();
  await d.getByLabel('Dodavatel', { exact: true }).fill('Tesař Novák');
  await d.getByRole('button', { name: 'Uložit nabídku' }).click();

  await tab('Kontakty');
  await d.getByTestId('contact-loose').getByRole('button', { name: 'Přidat' }).click();
  await expect(d.getByLabel('Jméno nebo název firmy')).toHaveValue('Tesař Novák');
  await d.getByLabel('Telefon').fill('+420 777 123 456');
  await d.getByLabel('IČO').fill('12345678');
  await expect(d.getByText('IČO nemá správný tvar')).toBeVisible();
  await d.getByLabel('IČO').fill('27074358');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-contact1.png` });
  await d.getByRole('button', { name: 'Uložit kontakt' }).click();
  const card = d.getByRole('article', { name: 'Tesař Novák' });
  await expect(card.getByRole('link')).toHaveAttribute('href', 'tel:+420777123456');
  await expect(d.getByTestId('contact-loose')).toHaveCount(0);

  await card.getByRole('button', { name: 'Upravit kontakt' }).click();
  await d.getByLabel('Jméno nebo název firmy').fill('Novák a syn');
  await d.getByRole('button', { name: 'Uložit kontakt' }).click();
  const renamed = d.getByRole('article', { name: 'Novák a syn' });
  await expect(renamed).toContainText('Také jako: Tesař Novák');
  await renamed.locator('summary').click();
  await expect(renamed.getByRole('listitem')).toContainText('Střecha');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-contact2.png` });
  await renamed.getByRole('button', { name: 'Otevřít' }).click();
  await expect(d.getByRole('article', { name: 'Střecha' })).toBeVisible();

  await tab('Smlouvy');
  await d.getByRole('button', { name: '+ Smlouva' }).click();
  await d.getByLabel('Dodavatel', { exact: true }).fill('Novák a syn');
  await expect(d.getByLabel('Kontakt (osoba, telefon, e-mail)')).toHaveValue('+420 777 123 456');
  await d.getByRole('button', { name: 'Zpět bez uložení' }).click();

  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await page.getByTestId('area-site').click();
  await tab('Kontakty');
  await expect(renamed).toBeVisible();
});
