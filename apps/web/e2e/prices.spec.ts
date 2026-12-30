import { expect, test } from '@playwright/test';
import { drawPolyline, newProject, openBudget, sitePage } from './helpers';

test('ceník ze souboru, datum a zdroj ceny, práce z hodinové sazby', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4000, 0],
      [4000, 3000],
      [0, 3000],
    ],
    true,
  );
  await page.getByTestId('guide-rooms').click();
  await page.getByTestId('room-design').click();
  await page.getByTestId('room-apply').click();
  await openBudget(page);
  const d = sitePage(page);
  const shot = async (name: string) => {
    if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-${name}.png` });
  };
  const row = (name: RegExp) => d.locator('tbody tr').filter({ hasText: name });

  // podklad pro dodavatele obsahuje celou stavbu
  const download = page.waitForEvent('download');
  await d.getByTestId('price-template').click();
  expect((await download).suggestedFilename()).toMatch(/^podklad-k-oceneni.*\.xlsx$/);

  await d.getByTestId('price-import-open').click();
  await d.getByTestId('price-file').setInputFiles({
    name: 'Velkoobchod 2026.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'Ceník bez DPH;;;\nKód;Název;MJ;Cena\n' +
        'X1;Zásuvka jednonásobná 230V 16A;ks;100,00\nX2;Krabice KP 68;bal;250\nX3;Vrtání do zdiva;ks;80\nX4;Neznámé;ks;na dotaz\n',
    ),
  });
  await expect(d.getByTestId('price-found')).toContainText('Řádků s cenou v souboru: 3.');
  // rozpočet je s DPH, bez sazby se nic neuloží
  await expect(d.getByTestId('price-vat')).toHaveValue('excl');
  await expect(d.getByTestId('price-save')).toHaveAttribute('aria-disabled', 'true');
  await d.getByLabel('Sazba DPH (%)').fill('21');
  await d.getByLabel('Sazba DPH (%)').press('Enter');
  const socket = row(/^Zásuvka 230 V/);
  await expect(socket).toContainText('121,00');
  await expect(socket.getByRole('checkbox')).toBeChecked();
  await shot('import');

  // položku, která se sama nenašla, uživatel přiřadí
  await d.getByTestId('price-show-missing').click();
  const hole = row(/Vrtání otvoru/);
  await hole.getByRole('button', { name: 'Vybrat ručně' }).click();
  await hole.getByRole('searchbox').fill('zdiva');
  await shot('pick');
  await hole.getByRole('button', { name: /Vrtání do zdiva/ }).click();
  await d.getByTestId('price-show-found').click();
  await expect(row(/Vrtání otvoru/).getByRole('checkbox')).toBeChecked();
  await d.getByTestId('price-save').click();

  await expect(d.getByTestId('price-saved')).toContainText('Uložené ceny: 2');
  await expect(row(/^Zásuvka 230 V/).getByRole('textbox')).toHaveValue('121');
  await expect(row(/^Zásuvka 230 V/)).toContainText('Vlastní cena · Velkoobchod 2026');
  await d.getByTestId('budget-price-own').click();
  await expect(d.locator('tbody tr[data-item]')).toHaveCount(2);
  await d.getByTestId('budget-price-old').click();
  await expect(d.locator('tbody tr[data-item]')).toHaveCount(0);
  await d.getByTestId('budget-price-all').click();
  await shot('saved');

  // celý ceník je jeden krok zpět
  await page.keyboard.press('Control+z');
  await expect(row(/^Zásuvka 230 V/).getByRole('textbox')).toHaveValue('');

  await d.getByRole('button', { name: 'Práce', exact: true }).click();
  const rate = d.getByLabel('Hodinová sazba (Kč/h)');
  await rate.fill('600');
  await rate.press('Enter');
  const mount = row(/^Montáž – Zásuvka 230 V/);
  await mount.getByRole('textbox', { name: /^Minuty na/ }).fill('15');
  await mount.getByRole('textbox', { name: /^Minuty na/ }).press('Enter');
  await expect(mount).toContainText('Hodinová sazba');
  await expect(
    mount.getByRole('textbox', { name: 'Montáž – Zásuvka 230 V', exact: true }),
  ).toHaveValue('150');
  await expect(d.getByTestId('work-hours')).toContainText('Odhad práce 0,5 h');
  await shot('labor');
});
