import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, selectMode, useTool } from './helpers';

test('větrání: potrubí, zařízení, průtoky, kontrola se skokem a soupis', async ({ page }) => {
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
  await page.keyboard.press('Escape');
  await useTool(page, 'Trasa');
  await page.getByTestId('route-tool-carries').selectOption('ventilation/supplyAir');
  for (const [id, value] of [
    ['route-tool-diameter', '125'],
    ['route-tool-bore', '125'],
    ['route-tool-height', '2400'],
  ] as const) {
    await page.getByTestId(id).fill(value);
    await page.getByTestId(id).press('Enter');
  }
  await clickMm(page, 800, 1500);
  await clickMm(page, 3200, 1500);
  await page.keyboard.press('Enter');

  await useTool(page, 'Zařízení TZB');
  await page.getByTestId('unit-kind').selectOption('ahu');
  await clickMm(page, 800, 1500);
  await page.getByTestId('unit-kind').selectOption('supplyVent');
  await clickMm(page, 3200, 1500);

  await page.getByTestId('open-services').click();
  const dialog = page.getByRole('dialog', { name: 'Kontrola potrubních rozvodů' });
  // jednotka nemá odvod, venkovní ani odpadní vzduch
  await expect(dialog.getByTestId('service-portOpen')).toHaveCount(3);
  await dialog.getByTestId('service-noFlow').getByTestId('service-jump').click();
  await expect(dialog).toBeHidden();

  // skok vybral vyústku
  await page.getByTestId('unit-flow-supplyAir').fill('90');
  await page.getByTestId('unit-flow-supplyAir').press('Enter');
  await expect(page.getByTestId('unit-state-supplyAir')).toContainText('Napojeno');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-unit.png` });
  await page.getByTestId('unit-lock').check();
  await expect(
    page.getByTestId('unit-properties').getByRole('button', { name: 'Smazat' }),
  ).toBeDisabled();

  await page.getByTestId('area-ventilation').click();
  await page.getByTestId('open-services').click();
  await expect(dialog.getByTestId('service-noFlow')).toHaveCount(0);
  await expect(dialog.getByTestId('services-difference')).toContainText('90 m³/h');
  await expect(dialog.getByTestId('services-pipes')).toContainText('2,04');
  await expect(dialog.getByTestId('services-quantities')).toContainText('⌀ 125');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-check.png` });
  await dialog.getByRole('button', { name: 'Zavřít' }).click();

  // výběr trasy ukáže médium
  await selectMode(page);
  await clickMm(page, 2000, 1500);
  await expect(page.getByTestId('route-medium')).toHaveValue('supplyAir');
});

test('dimenzování: podklady, návrh průměru jedním krokem a tlak u výtoku', async ({ page }) => {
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
  await page.keyboard.press('Escape');
  await useTool(page, 'Trasa');
  await page.getByTestId('route-tool-carries').selectOption('water/cold');
  await clickMm(page, 800, 1500);
  await clickMm(page, 3200, 1500);
  await clickMm(page, 3200, 2500);
  await page.keyboard.press('Enter');
  await useTool(page, 'Zařízení TZB');
  await page.getByTestId('unit-kind').selectOption('waterInlet');
  await clickMm(page, 800, 1500);
  await page.getByTestId('unit-kind').selectOption('tap');
  await clickMm(page, 3200, 2500);

  await page.getByTestId('open-services').click();
  const dialog = page.getByRole('dialog', { name: 'Kontrola potrubních rozvodů' });
  await dialog.getByTestId('service-noFlow').getByTestId('service-jump').click();
  await page.getByTestId('unit-flow-cold').fill('12');
  await page.getByTestId('unit-flow-cold').press('Enter');

  await page.getByTestId('area-water').click();
  await page.getByTestId('open-services').click();
  await dialog.getByTestId('services-tab-sizing').click();
  const row = dialog.getByTestId('sizing-route');
  await expect(row).toContainText('Chybí řada nebo rychlost');
  await expect(dialog.getByTestId('sizing-apply')).toBeDisabled();
  await expect(dialog.getByTestId('sizing-water')).toContainText('chybí: drsnost');
  const fill = async (id: string, value: string) => {
    await dialog.getByTestId(`sizing-water-${id}`).fill(value);
    await dialog.getByTestId(`sizing-water-${id}`).press('Enter');
  };
  await fill('sizes', '16x2');
  await expect(dialog.getByTestId('sizing-bad')).toBeVisible();
  await fill('sizes', '20/16; 16/12; 25/20');
  await expect(dialog.getByTestId('sizing-bad')).toHaveCount(0);
  for (const [id, value] of [
    ['maxMs', '1,5'],
    ['roughnessMm', '0,01'],
    ['localFactor', '1,5'],
    ['supply', '300'],
    ['outlet', '100'],
  ] as const)
    await fill(id, value);
  // 12 l/min: ⌀ 12 → 1,77 m/s, ⌀ 16 → 0,99 m/s
  await expect(row).toContainText('⌀ 20 / 16');
  await expect(row).toContainText('0,99');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-sizing1.png` });
  await dialog.getByTestId('sizing-apply').click();
  await expect(row).toHaveAttribute('data-state', 'ok');
  await expect(dialog.getByTestId('sizing-water').locator('tbody td').last()).toHaveText(/^19\d/);
  await dialog.getByTestId('sizing-water').scrollIntoViewIfNeeded();
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-sizing2.png` });

  await dialog.getByRole('button', { name: 'Zavřít' }).click();
  await page.keyboard.press('Control+z');
  await page.getByTestId('open-services').click();
  await dialog.getByTestId('services-tab-sizing').click();
  await expect(row).toHaveAttribute('data-state', 'missing');

  // místní odpory z výkresu: násobek nahradí poloměr kolena a výtok ukáže rozpis
  await dialog.getByTestId('sizing-apply').click();
  await dialog.getByTestId('sizing-water-local').selectOption('fittings');
  await expect(dialog.getByTestId('sizing-water-localFactor')).toHaveCount(0);
  await expect(dialog.getByTestId('sizing-water')).toContainText('chybí: poloměr kolena');
  await fill('bendRatio', '0,5');
  await expect(dialog.getByTestId('sizing-local')).toHaveText(/^koleno 1×: \d,\d+ kPa$/);
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-sizing3.png` });
  await dialog.getByTestId('sizing-water-local').selectOption('factor');
  await expect(dialog.getByTestId('sizing-water-localFactor')).toHaveValue('1,5');
});

test('návrh tras: voda a kanalizace jedním krokem s náhledem výsledku', async ({ page }) => {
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
  await page.keyboard.press('Escape');
  await page.getByTestId('area-water').click();
  await useTool(page, 'Zařízení TZB');
  for (const [kind, x, y] of [
    ['waterInlet', 600, 600],
    ['sewerOutlet', 600, 2400],
    ['wc', 3400, 600],
    ['tap', 3400, 2400],
  ] as const) {
    await page.getByTestId('unit-kind').selectOption(kind);
    await clickMm(page, x, y);
  }
  await page.getByTestId('open-services').click();
  const dialog = page.getByRole('dialog', { name: 'Kontrola potrubních rozvodů' });
  await dialog.getByTestId('services-tab-routes').click();
  await dialog.getByTestId('pipe-routes-run').click();
  const result = dialog.getByTestId('pipe-routes-result');
  await expect(result).toContainText('Kanalizace: zadejte nejmenší spád');
  await expect(result).toContainText('Studená voda: připojí 2');

  await dialog.getByTestId('pipe-routes-slope').fill('2');
  await dialog.getByTestId('pipe-routes-slope').press('Enter');
  // změna projektu starý návrh zahodí
  await expect(result).toHaveCount(0);
  await dialog.getByTestId('pipe-routes-run').click();
  await expect(result).toContainText('Kanalizace: připojí 1');
  await result.scrollIntoViewIfNeeded();
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-routes1.png` });
  await dialog.getByTestId('pipe-routes-apply').click();
  await expect(result).toHaveCount(0);

  await dialog.getByTestId('services-tab-check').click();
  await expect(dialog.getByTestId('service-portOpen')).toHaveCount(0);
  await expect(dialog.getByTestId('service-backfall')).toHaveCount(0);
  await expect(dialog.getByTestId('services-pipes').locator('tbody tr').first()).toBeVisible();
  await page.keyboard.press('Escape');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-routes2.png` });

  await page.keyboard.press('Control+z');
  await page.getByTestId('open-services').click();
  await expect(dialog.getByTestId('service-portOpen')).toHaveCount(5);
});
