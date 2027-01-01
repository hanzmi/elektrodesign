import { readFileSync } from 'node:fs';
import { type Page, expect, test } from '@playwright/test';
import { newProject, ribbonTab } from './helpers';

const file = (name: string) => ({
  name,
  mimeType: '',
  buffer: readFileSync(new URL(`../../../fixtures/dxf/${name}`, import.meta.url)),
});

async function importPlan(page: Page, name: string) {
  await newProject(page);
  await ribbonTab(page, 'Importy');
  await page.getByTestId('import-open').click();
  const dialog = page.getByTestId('import-dialog');
  await dialog.getByTestId('import-file').setInputFiles(file(name));
  await expect(dialog.getByTestId('import-summary')).toContainText('místností: 2');
  return dialog;
}

test('prvky z DXF: značky na stěny a do místností, opakovaný import nic nezdvojí', async ({
  page,
}) => {
  const plan = await importPlan(page, 'dum-mm-r2000.dxf');
  await expect(plan.getByTestId('import-with-devices')).toHaveCount(0);
  await plan.getByTestId('import-apply').click();
  await expect(plan).toBeHidden();

  const open = async () => {
    await ribbonTab(page, 'Importy');
    await page.getByTestId('dxf-devices-open').click();
    const dialog = page.getByTestId('dxf-devices-dialog');
    await dialog.getByTestId('dxf-devices-file').setInputFiles(file('elektro.dxf'));
    return dialog;
  };
  let dialog = await open();
  await expect(dialog.getByTestId('dxf-devices-align')).toContainText('Výkres sedí na stěny');
  const block = (name: string) => dialog.getByTestId(`dxf-block-${name}`);
  await expect(block('ZASUVKA').getByRole('combobox')).toHaveValue('GEN-ZAS-1');
  await expect(block('ZIDLE').getByRole('combobox')).toHaveValue('');
  // 4 zásuvky, dvojzásuvka (podruhé přes sebe), vypínač, 2 stropní a 1 nástěnné svítidlo, rozvaděč
  const summary = dialog.getByTestId('dxf-devices-summary');
  await expect(summary).toContainText('Vloží se 10 prvků.');
  await expect(summary).toContainText('4 značky jsou mimo místnosti');
  await expect(summary).toContainText('1 značka leží ve výkresu přes stejnou');
  await expect(summary).toContainText('3 svítidla nemají příkon');

  await dialog.getByTestId('dxf-devices-list-file').setInputFiles({
    name: 'svitidla.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Typ;Název;P [W];Φ [lm]\nA1;Svitidlo A1;11,5;1200\n'),
  });
  await expect(block('SVITIDLO_A1').getByLabel('Příkon svítidla')).toHaveValue('11,5');
  await expect(summary).toContainText('2 svítidla nemají příkon');

  // ruční zarovnání podle dvou rohů (kliknutí se přichytí k rohu) dá totéž
  const align = dialog.getByTestId('dxf-devices-align');
  await dialog.getByTestId('dxf-devices-align-points').click();
  const click = async (where: 'drawing' | 'floor', x: number, y: number) => {
    const canvas = dialog.getByTestId(`dxf-devices-${where}`);
    const k = (await canvas.boundingBox())!.width / 640;
    await canvas.click({ position: { x: x * k, y: y * k } });
  };
  await expect(align).toContainText('1. Klepněte');
  await click('drawing', 32, 385);
  await expect(align).toContainText('2. Klepněte');
  await click('floor', 76, 413);
  await click('drawing', 445, 76);
  await click('floor', 563, 48);
  await expect(align).toContainText('zarovnaný podle dvou bodů');
  await expect(summary).toContainText('Vloží se 10 prvků.');

  await block('SVITIDLO_A1').getByLabel('Příkon svítidla').hover();
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] });
  await dialog.getByTestId('dxf-devices-confirm').click();
  await expect(dialog).toBeHidden();
  if (process.env['SHOT2']) await page.screenshot({ path: process.env['SHOT2'] });

  dialog = await open();
  await expect(dialog.getByTestId('dxf-devices-summary')).toContainText(
    '11 prvků už na svém místě v projektu je.',
  );
});

test('prvky z DXF: výkres se stěnami i značkami se naimportuje najednou', async ({ page }) => {
  const plan = await importPlan(page, 'elektro.dxf');
  await expect(plan.getByTestId('import-with-devices')).toBeChecked();
  await plan.getByTestId('import-apply').click();
  const dialog = page.getByTestId('dxf-devices-dialog');
  await expect(dialog.getByTestId('dxf-devices-summary')).toContainText('Vloží se 10 prvků.');
  await dialog.getByTestId('dxf-block-RH').getByRole('combobox').selectOption('');
  await dialog.getByTestId('dxf-devices-confirm').click();
  await expect(dialog).toBeHidden();
  // přiřazení se pamatuje
  await ribbonTab(page, 'Importy');
  await page.getByTestId('dxf-devices-open').click();
  await dialog.getByTestId('dxf-devices-file').setInputFiles(file('elektro.dxf'));
  await expect(dialog.getByTestId('dxf-block-RH').getByRole('combobox')).toHaveValue('');
});
