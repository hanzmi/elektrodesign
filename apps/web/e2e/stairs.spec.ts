import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, screen } from './helpers';

const shot = process.env['SHOT'];

test('schody: vložení do místnosti, lomený tvar, posun ve výkresu, výkaz, 3D a zpět', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [6000, 0],
      [6000, 3500],
      [0, 3500],
    ],
    true,
  );
  await page.keyboard.press('Escape');
  await page.getByTestId('guide-rooms').click();
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-stairs').click();
  const dialog = page.getByRole('dialog', { name: 'Schody' });
  await dialog.getByTestId('stair-new-name').fill('Hlavní');
  await dialog.getByTestId('stair-new-shape').selectOption('quarter');
  await dialog.getByTestId('stair-new-risers').fill('16');
  await dialog.getByTestId('stair-new-widthMm').fill('900');
  await dialog.getByTestId('stair-new-treadMm').fill('260');
  await dialog.getByTestId('stair-add').click();
  // okno se zavře, schodiště je ve výkresu
  await expect(dialog).toHaveCount(0);
  if (shot) await page.screenshot({ path: `${shot}-stairs-plan.png` });

  // tažením se posune a klepnutím na novém místě se okno otevře
  const from = await screen(page, 500, 500);
  const to = await screen(page, 3500, 700);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await clickMm(page, 500, 500);
  await expect(dialog).toHaveCount(0);
  await clickMm(page, 3500, 700);
  const part = dialog.getByTestId('stair-part');
  await expect(part.getByTestId('stair-result')).toContainText('zadejte výšku schodiště');
  await part.getByTestId('stair-rise').fill('2880');
  await part.getByTestId('stair-rise').press('Enter');
  await expect(part.getByTestId('stair-result')).toContainText('16 výšek po 180 mm');
  await expect(part.getByTestId('stair-result')).toContainText('2 × výška + šířka = 620 mm');
  await part.getByTestId('stair-slab').fill('150');
  await part.getByTestId('stair-slab').press('Enter');
  await part.getByTestId('stair-item-tread').fill('Dubová stupnice');
  await part.getByTestId('stair-item-tread').press('Enter');
  const table = dialog.getByTestId('stair-materials');
  await expect(table).toContainText('Beton schodiště');
  await expect(table).toContainText('Povrch stupnic · Dubová stupnice');
  await expect(table).toContainText('Betonáž schodiště');
  if (shot) await page.screenshot({ path: `${shot}-stairs.png` });
  await part.getByTestId('stair-rotate').click();
  await expect(part.getByTestId('stair-rotation')).toHaveValue('90');
  await dialog.getByRole('button', { name: 'Zpět' }).click();
  await expect(part.getByTestId('stair-rotation')).toHaveValue('0');

  await dialog.getByRole('button', { name: 'Ukázat ve 3D' }).click();
  if (shot) {
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${shot}-stairs3d.png` });
  }
  await page.getByTestId('space-view-section').click();
  await page.getByTestId('section-position').fill('25');
  await expect(page.getByTestId('section-stair').first()).toBeVisible();
  if (shot) await page.screenshot({ path: `${shot}-stairs-section.png` });
});
