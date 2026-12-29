import { type Page, expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, pickItem, selectMode } from './helpers';

const room = async (page: Page) => {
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
};

test('LED pásek: součiny sedí a Zpět vrátí původní přesnost', async ({ page }) => {
  await room(page);
  await page.getByTestId('guide-rooms').click();
  await page.keyboard.press('Escape');
  await page.getByTestId('area-wiring').click();
  await page.getByRole('button', { name: 'Osvětlení', exact: true }).click();
  await page.getByText('+ LED pásek', { exact: true }).click();
  const map = page.getByTestId('lux-map');
  await map.click({ position: { x: 80, y: 20 } });
  await map.click({ position: { x: 80, y: 250 } });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const change = async (name: string, v: string) => {
    await field(name).fill(v);
    await field(name).press('Enter');
  };
  await change('Délka (m)', '2,50');
  await change('Příkon (W/m)', '8');
  await change('Tok (lm/m)', '800');
  await expect(field('Celkem (W)')).toHaveValue('20');
  await expect(field('Celkový tok (lm)')).toHaveValue('2000');
  await expect(page.getByText('dopočítá se')).toHaveCount(2);
  const watts = field('Příkon (W/m)');
  await change('Příkon (W/m)', '8,3337');
  await change('Příkon (W/m)', '9');
  await page.locator('.lux').getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(watts).toHaveValue('8,3337');
  // mez pole: důvod u pole, hodnota se nezapíše, první Escape okno nezavře
  await change('Výška (mm)', '99999');
  await expect(page.getByText(/^Nejvýše .* mm\.$/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(field('Výška (mm)')).not.toHaveValue('99999');
  await expect(map).toBeVisible();
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-pole.png' });
});

test('výška prvku: desetiny, vložený text, prázdná hodnota a Delete', async ({ page }) => {
  await room(page);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 2000, 200);
  await selectMode(page);
  await clickMm(page, 2000, 200);
  const height = page.getByTestId('device-height');
  await height.fill('1 362,5 mm');
  await height.press('Enter');
  await expect(height).toHaveValue('1362,5');
  await height.fill('dvacet');
  await height.press('Tab');
  await expect(height).toHaveValue('dvacet');
  await expect(height).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('Zadejte číslo, například 12,5.')).toBeVisible();
  await height.fill('');
  await height.press('Enter');
  await expect(page.getByText('Vyplňte hodnotu.')).toBeVisible();
  await height.press('Escape');
  await expect(height).toHaveValue('1362,5');
  await height.focus();
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 1');
  await height.press('Escape');
  // Enter a opuštění pole je jedna změna: jedno Zpět vrátí výchozí výšku
  await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(height).not.toHaveValue('1362,5');
});

test('kladečský plán: nulová spára a prázdný rozměr', async ({ page }) => {
  await room(page);
  await selectMode(page);
  await clickMm(page, 500, 0);
  await page.getByTestId('wall-detail-open').click();
  await page.getByTestId('wall-view-masonry').click();
  const d = page.getByRole('dialog', { name: 'Kladečský plán' });
  const joint = d.getByLabel('Svislá spára');
  await joint.fill('0');
  await expect(joint).toHaveAttribute('aria-invalid', 'false');
  const length = d.getByLabel('Délka', { exact: true });
  await length.fill('362,');
  await expect(length).toHaveValue('362,');
  await length.fill('362,5');
  await expect(length).toHaveValue('362,5');
  await length.fill('');
  await expect(d.getByText('Vyplňte hodnotu.')).toBeVisible();
  await expect(d.getByRole('button', { name: /^Uložit/ })).toBeDisabled();
  await length.press('Escape');
  await expect(length).not.toHaveValue('');
});

test('cena s haléři a příliš velká hodnota v rozpočtu', async ({ page }) => {
  await room(page);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 2000, 200);
  await page.getByRole('button', { name: 'Rozpočet', exact: true }).click();
  const d = page.getByRole('dialog').filter({ hasText: 'Materiál' }).first();
  const price = d.locator('td .ui-number input').first();
  await price.fill('1 249,90 Kč');
  await price.press('Enter');
  await expect(price).toHaveValue('1249,9');
  await price.fill('-5');
  await price.press('Enter');
  await expect(d.getByText('Nejméně 0 Kč.')).toBeVisible();
});
