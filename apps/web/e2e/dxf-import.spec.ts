import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { newProject, openFloorSettings, ribbonTab } from './helpers';

const file = (name: string) => ({
  name,
  mimeType: '',
  buffer: readFileSync(new URL(`../../../fixtures/dxf/${name}`, import.meta.url)),
});

test('půdorys z DXF: třídy z názvů vrstev, jednotky ze souboru, podklad přežije načtení', async ({
  page,
}) => {
  await newProject(page);
  await ribbonTab(page, 'Importy');
  await page.getByTestId('import-open').click();
  const dialog = page.getByTestId('import-dialog');
  const input = dialog.getByTestId('import-file');

  await input.setInputFiles({
    name: 'dum.dwg',
    mimeType: '',
    buffer: Buffer.from('AC1032\0\0\0\0'),
  });
  await expect(dialog.getByText('Uložte výkres v CADu jako DXF')).toBeVisible();

  await input.setInputFiles(file('dum-m-r2018.dxf'));
  await expect(dialog.getByTestId('import-dxf-unit')).toHaveValue('m');
  await expect(dialog.getByTestId('import-scale')).toHaveCount(0);
  await expect(dialog.getByTestId('import-thicknesses')).toHaveValue('125, 300');
  const row = dialog.getByTestId('import-styles').locator('tr', { hasText: 'PŘÍČKY' });
  await expect(row.getByRole('combobox')).toHaveValue('wall');
  await expect(dialog.getByTestId('import-summary')).toContainText(
    'Stěn: 7, otvorů: 3, místností: 2',
  );

  // špatná jednotka stěny rozbije, správná je vrátí
  await dialog.getByTestId('import-dxf-unit').selectOption('cm');
  await expect(dialog.getByTestId('import-summary')).not.toContainText('Stěn: 7');
  await dialog.getByTestId('import-dxf-unit').selectOption('m');
  await expect(dialog.getByTestId('import-summary')).toContainText('Stěn: 7');
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] });

  await dialog.getByTestId('import-apply').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 7 · Otvory: 3');
  await openFloorSettings(page);
  await expect(page.getByText('Měřítko: 17.639 mm/bod')).toBeVisible();
  if (process.env['SHOT2']) await page.screenshot({ path: process.env['SHOT2'] });
});
