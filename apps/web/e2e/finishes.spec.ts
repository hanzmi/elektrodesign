import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, sitePage } from './helpers';

const shot = process.env['SHOT'];

test('povrchy víc místností, prořez a balení, rozpočet a text poptávky', async ({ page }) => {
  test.setTimeout(90_000);
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [6000, 0],
      [6000, 3000],
      [0, 3000],
    ],
    true,
  );
  await drawPolyline(
    page,
    [
      [3000, 0],
      [3000, 3000],
    ],
    false,
  );
  await page.keyboard.press('Escape');
  await page.getByTestId('guide-rooms').click();
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-finishes').click();
  const dialog = page.getByRole('dialog', { name: 'Dokončovací práce' });
  await expect(dialog.getByText('Zatím nejsou zadané žádné povrchy')).toBeVisible();

  await dialog.getByRole('checkbox', { name: /^Všechny místnosti/ }).check();
  const fill = async (id: string, value: string) => {
    await dialog.getByTestId(`finish-${id}`).fill(value);
    await dialog.getByTestId(`finish-${id}`).press('Enter');
  };
  await fill('floor', 'Vinyl');
  await fill('wallBase', 'Sádrová omítka');
  await fill('wallPaint', 'Bílá malba');
  const rooms = dialog.getByTestId('finish-rooms').getByRole('checkbox');
  await expect(rooms).toHaveCount(3);

  // jen první místnost dostane obklad, u obou je pak podlaha různá
  await rooms.nth(2).uncheck();
  await fill('floor', 'Dlažba');
  await fill('tile', 'Keramický obklad');
  await fill('tileHeightMm', '2000');
  await rooms.nth(2).check();
  await expect(dialog.getByTestId('finish-floor')).toHaveValue('');
  await expect(dialog.getByTestId('finish-floor')).toHaveAttribute('placeholder', 'různé');
  if (shot) await page.screenshot({ path: `${shot}-finish1.png` });

  const table = dialog.getByTestId('finish-materials');
  await expect(table.getByRole('row')).toHaveCount(6);
  await dialog.getByLabel('Prořez pro všechny povrchy (%)').fill('10');
  await dialog.getByLabel('Prořez pro všechny povrchy (%)').press('Enter');
  const pack = table.getByRole('textbox', { name: /^Balení.*Dlažba/ });
  await pack.fill('1,5');
  await pack.press('Enter');
  await expect(
    table
      .getByRole('row', { name: /Dlažba/ })
      .getByRole('cell')
      .last(),
  ).toHaveText(/^\d+$/);
  await table.scrollIntoViewIfNeeded();
  if (shot) await page.screenshot({ path: `${shot}-finish2.png` });
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Stáhnout Excel' }).click();
  expect((await download).suggestedFilename()).toBe('povrchy.xlsx');

  await dialog.getByRole('button', { name: 'Otevřít rozpočet' }).click();
  const site = sitePage(page);
  await expect(site.getByText('Obklad · Keramický obklad')).toBeVisible();
  await expect(site.getByText('Obkládání stěn')).toBeVisible();
  if (shot) await page.screenshot({ path: `${shot}-finish3.png` });

  await site.getByRole('tab', { name: 'Nabídky', exact: true }).click();
  await site.getByRole('button', { name: '+ Poptávka' }).click();
  await site.getByLabel('Co poptáváte').fill('Podlahy');
  await site.getByLabel('Vložit výměry dokončovacích prací').selectOption('floor');
  await expect(site.getByLabel('Rozsah a požadavky')).toHaveValue(/Podlaha · Dlažba: [\d,]+ m²/);
  if (shot) await page.screenshot({ path: `${shot}-finish4.png` });
  await site.getByRole('button', { name: 'Uložit poptávku' }).click();
  await expect(site.getByRole('article', { name: 'Podlahy' })).toContainText('Vinyl');
});

test('vybraná místnost otevře své povrchy a změna jde vrátit', async ({ page }) => {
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
  await page.keyboard.press('Escape');
  await clickMm(page, 1000, 1000);
  await page.getByTestId('room-finishes').click();
  const dialog = page.getByRole('dialog', { name: 'Dokončovací práce' });
  await dialog.getByTestId('finish-floor').fill('Dlažba');
  await dialog.getByTestId('finish-floor').press('Enter');
  await expect(dialog.getByTestId('finish-rooms')).toContainText('Podlaha: Dlažba');
  await dialog.getByRole('button', { name: 'Vymazat povrchy' }).click();
  await expect(dialog.getByTestId('finish-rooms')).toContainText('nezadáno');
  await dialog.getByRole('button', { name: 'Zpět' }).click();
  await expect(dialog.getByTestId('finish-rooms')).toContainText('Podlaha: Dlažba');
});
