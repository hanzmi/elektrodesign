import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, useTool } from './helpers';

test('ztráta místnosti z doložených vstupů a návrh podlahového vytápění', async ({ page }) => {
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
  await page.getByTestId('area-heating').click();
  await useTool(page, 'Zařízení TZB');
  await page.getByTestId('unit-kind').selectOption('manifold');
  await clickMm(page, 1000, 1000);

  await page.getByTestId('area-heating').click();
  await page.getByTestId('open-heat').click();
  const dialog = page.getByRole('dialog', { name: 'Tepelné ztráty a vytápění' });
  await expect(dialog.getByTestId('heat-issues')).toContainText('Chybí venkovní návrhová teplota');
  await expect(dialog.getByTestId('heat-total')).toHaveText('—');
  const fill = async (id: string, value: string) => {
    await dialog.getByTestId(id).fill(value);
    await dialog.getByTestId(id).press('Enter');
  };
  await fill('heat-outdoor', '-12');
  for (const row of await dialog.getByTestId(/^heat-u-/).all()) {
    await row.fill('0,2');
    await row.press('Enter');
  }
  await dialog.getByRole('textbox', { name: /^Teplota \(°C\)/ }).fill('20');
  await dialog.getByRole('textbox', { name: /^Teplota \(°C\)/ }).press('Enter');
  await dialog.getByRole('textbox', { name: /^Venkovní vzduch/ }).fill('20');
  await dialog.getByRole('textbox', { name: /^Venkovní vzduch/ }).press('Enter');
  await expect(dialog.getByTestId('heat-issues')).toHaveCount(0);
  await expect(dialog.getByTestId('heat-total')).toHaveText(/^\d{3}$/);

  for (const [id, value] of [
    ['heat-supplyC', '35'],
    ['heat-returnC', '30'],
    ['heat-outerMm', '16'],
    ['heat-boreMm', '12'],
    ['heat-maxLoopM', '80'],
  ] as const)
    await fill(id, value);
  await dialog.getByTestId('heat-new-spacing').fill('100');
  await dialog.getByTestId('heat-new-output').fill('90');
  await dialog.getByTestId('heat-add-output').click();
  await dialog.getByTestId('heat-propose').click();
  await expect(dialog.getByTestId('heat-manifold')).toContainText('okruhů 2');
  await expect(dialog.getByTestId('heat-propose')).toBeDisabled();
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-heat1.png` });
  await dialog.getByTestId('heat-manifold').scrollIntoViewIfNeeded();
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-heat2.png` });
});

test('součinitel U ze skladby vyplní ztrátu a ruční hodnota má přednost', async ({ page }) => {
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
  await page.getByTestId('area-heating').click();
  await page.getByTestId('open-heat').click();
  const dialog = page.getByRole('dialog', { name: 'Tepelné ztráty a vytápění' });
  const type = async (name: RegExp | string, value: string) => {
    const field = dialog.getByRole('textbox', { name }).or(dialog.getByRole('combobox', { name }));
    await field.fill(value);
    await field.press('Enter');
  };
  await dialog.getByTestId('heat-outdoor').fill('-12');
  await dialog.getByTestId('heat-outdoor').press('Enter');
  await type(/^Teplota \(°C\)/, '20');
  await type(/^Venkovní vzduch/, '0');

  // stěna: zdivo se sloupky, pak izolace
  await dialog.getByTestId(/^heat-layers-wall:/).click();
  const editor = dialog.getByTestId('heat-assembly');
  await editor.getByTestId('heat-add-layer').click();
  await type(/^Materiál 1/, 'Zdivo');
  await type(/^Tloušťka \(mm\) 1/, '200');
  await editor.getByTestId('heat-add-layer').click();
  await type(/^Materiál 2/, 'Izolace');
  await type(/^Tloušťka \(mm\) 2/, '150');
  await expect(editor).toContainText('doplňte vodivost: Zdivo, Izolace');
  await type(/^Vodivost λ \(W\/mK\) Zdivo/, '0,2');
  await type(/^Vodivost λ \(W\/mK\) Izolace/, '0,04');
  // 0,13 + 1 + 3,75 + 0,04 = 4,92
  await expect(editor.getByTestId('heat-assembly-u')).toContainText('U = 0,203');
  await type(/^Výztuha ve vrstvě 2/, 'Dřevo');
  await expect(editor).toContainText('chybí podíl na ploše');
  await type(/^Podíl výztuhy \(%\) 2/, '10');
  await type(/^Vodivost λ \(W\/mK\) Dřevo/, '0,13');
  await expect(editor.getByTestId('heat-assembly-u')).toContainText('U = 0,2');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-u1.png` });

  // podlaha a strop převezmou vrstvy stěny
  for (const side of ['floor', 'ceiling']) {
    await dialog.getByTestId(new RegExp(`^heat-layers-${side}:`)).click();
    await editor.getByTestId('heat-copy').selectOption({ index: 1 });
    await expect(editor.getByTestId('heat-layer')).toHaveCount(2);
  }
  await expect(dialog.getByTestId('heat-issues')).toHaveCount(0);
  await expect(dialog.getByTestId('heat-total')).toHaveText(/^\d{3}$/);
  const total = await dialog.getByTestId('heat-total').textContent();
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-u2.png` });

  const own = dialog.getByTestId(/^heat-u-wall:/);
  await own.fill('0,5');
  await own.press('Enter');
  await expect(dialog.getByTestId('heat-total')).not.toHaveText(total!);
  await own.fill('');
  await own.press('Enter');
  await expect(dialog.getByTestId('heat-total')).toHaveText(total!);
});

test('radiátor dostane typ z návrhu a zdroj ukáže bivalenci a roční spotřebu', async ({ page }) => {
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
  await page.getByTestId('area-heating').click();
  await useTool(page, 'Zařízení TZB');
  await page.getByTestId('unit-kind').selectOption('radiator');
  await clickMm(page, 2000, 500);

  await page.getByTestId('open-heat').click();
  const dialog = page.getByRole('dialog', { name: 'Tepelné ztráty a vytápění' });
  const fill = async (id: string, value: string) => {
    await dialog.getByTestId(id).fill(value);
    await dialog.getByTestId(id).press('Enter');
  };
  await fill('heat-outdoor', '-12');
  for (const row of await dialog.getByTestId(/^heat-u-/).all()) {
    await row.fill('0,2');
    await row.press('Enter');
  }
  for (const [name, value] of [
    [/^Teplota \(°C\)/, '20'],
    [/^Venkovní vzduch/, '20'],
  ] as const) {
    await dialog.getByRole('textbox', { name }).fill(value);
    await dialog.getByRole('textbox', { name }).press('Enter');
  }

  await dialog.getByTestId('heat-tab-radiators').click();
  await expect(dialog.getByTestId('radiator-noType')).toBeVisible();
  await expect(dialog.getByTestId('radiators-propose')).toBeDisabled();
  for (const [id, value] of [
    ['radiators-supplyC', '55'],
    ['radiators-returnC', '45'],
    ['radiators-ratedSupplyC', '75'],
    ['radiators-ratedReturnC', '65'],
    ['radiators-ratedRoomC', '20'],
  ] as const)
    await fill(id, value);
  for (const [name, watts] of [
    ['11/600/600', '600'],
    ['22/600/1000', '1600'],
  ] as const) {
    await dialog.getByTestId('radiator-types-new-name').fill(name);
    await dialog.getByTestId('radiator-types-new-watts').fill(watts);
    await dialog.getByTestId('radiator-types-new-exponent').fill('1,3');
    await dialog.getByTestId('radiator-types-add').click();
  }
  await dialog.getByTestId('radiators-propose').click();
  await expect(dialog.getByRole('combobox', { name: 'Typ radiátoru Radiátor' })).toHaveValue(
    '22/600/1000',
  );
  // 1600 W × 0,6^1,3
  await expect(dialog.getByTestId('radiators-rooms')).toContainText('824');
  await expect(dialog.getByTestId('radiators-propose')).toBeDisabled();
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-rad1.png` });
  await dialog.getByTestId('radiators-rooms').scrollIntoViewIfNeeded();
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-rad2.png` });

  await dialog.getByTestId('heat-tab-source').click();
  await expect(dialog.getByTestId('source-missing')).toContainText('Chybí výkon zdroje');
  for (const [t, kw] of [
    ['7', '0,8'],
    ['-15', '0,3'],
  ] as const) {
    await dialog.getByTestId('source-points-new-outdoorC').fill(t);
    await dialog.getByTestId('source-points-new-kw').fill(kw);
    await dialog.getByTestId('source-points-add').click();
  }
  for (const [id, value] of [
    ['source-backupKw', '1'],
    ['source-seasonDays', '220'],
    ['source-seasonMeanC', '4'],
    ['source-seasonFactor', '3'],
    ['source-waterLitres', '100'],
    ['source-hotC', '55'],
    ['source-coldC', '10'],
    ['source-tankL', '200'],
  ] as const)
    await fill(id, value);
  await expect(dialog.getByTestId('source-missing')).toHaveCount(0);
  await expect(dialog.getByTestId('source-short')).toContainText('pokryje záložní zdroj');
  await expect(dialog.getByTestId('source-bivalence')).toContainText('°C');
  // 100 l × 45 K × 365 dní = 1 910 kWh
  await expect(dialog.getByTestId('source-hotWater')).toHaveText(/^1\s910 kWh$/);
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-src1.png` });
  await dialog.getByTestId('source-results').scrollIntoViewIfNeeded();
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-src2.png` });

  await dialog.getByTestId('heat-tab-radiators').click();
  await dialog.getByTestId('radiator-row').getByRole('button').first().click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('unit-radiator')).toHaveValue('22/600/1000');
});
