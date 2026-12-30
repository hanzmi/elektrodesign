import { expect, test } from '@playwright/test';
import { openView } from './helpers';
import { readFileSync } from 'node:fs';
import { loadEdc, saveEdc } from '@ed/io';

/** Referenční dům s doplněným proudem a póly jističů. */
function house() {
  const { project } = loadEdc(
    readFileSync(new URL('../../../fixtures/m4/reference.edc', import.meta.url)),
  );
  for (const d of Object.values(project.panelDevices))
    if (d.kind === 'breaker') Object.assign(d, { ratedCurrentA: 16, poles: 1 });
  return Buffer.from(saveEdc(project));
}

test('dimenzování: výchozí tabulky, chybějící údaje projektu, vlastní podklady a návrat', async ({
  page,
}) => {
  await page.goto('/');
  // soubor vybraný před dokončením startu by aplikace zahodila
  await expect(page.getByLabel('Název projektu')).toBeEnabled();
  await page
    .getByTestId('open-input')
    .setInputFiles({ name: 'dum.edc', mimeType: 'application/zip', buffer: house() });
  // otevření projektu přepne pohled na výkres, proto počkat
  await expect(page.getByLabel('Název projektu')).not.toHaveValue('Nový projekt');
  await openView(page, 'circuits');
  const rows = page.getByTestId('sizing-row');
  await expect(rows.first()).toBeVisible();
  await expect(page.locator('[data-testid=sizing-row][data-load=ok]')).toHaveCount(0);
  await expect(page.getByTestId('sizing-table')).toContainText('nelze posoudit');
  await expect(page.getByTestId('sizing-table')).toContainText('příkon');
  await expect(page.getByTestId('sizing-table')).not.toContainText('dovolený proud v tabulce');
  if (process.env['ZZ_SHOT'])
    await page.getByTestId('sizing').screenshot({ path: process.env['ZZ_SHOT'] });

  await openView(page, 'cables');
  await page.getByTestId('sizing-settings').click();
  const fill = async (id: string, value: string) => {
    await page.getByTestId(id).fill(value);
    await page.getByTestId(id).press('Enter');
  };
  await expect(page.getByTestId('sizing-max-drop')).toHaveValue('5');
  await expect(page.getByTestId('sizing-max-drop-lighting')).toHaveValue('3');
  await expect(page.getByTestId('sizing-method-wallChase')).toHaveValue('C');
  await expect(page.getByTestId('sizing-ampacity')).toHaveValue(/B2; Cu; PVC; 2; 2,5; 23/);
  // s účiníkem a počtem souběžných obvodů výchozí tabulky stačí
  await fill('sizing-cos', '1');
  await fill('sizing-off-route', '1');
  await page.getByTestId('sizing-unknown-load').selectOption('breaker');
  await openView(page, 'circuits');
  await expect(page.locator('[data-testid=sizing-row][data-load=ok]').first()).toBeVisible();
  await openView(page, 'cables');
  await page.getByTestId('sizing-settings').click();
  // smyšlené hodnoty pro test
  await fill('sizing-max-drop', '0,01');
  await fill('sizing-max-drop-lighting', '0,01');
  await fill('sizing-kt-PVC', '1');
  for (const l of ['wallChase', 'floorConduit', 'ceilingConduit', 'drywall', 'riser'])
    await fill(`sizing-method-${l}`, 'X');

  await page.getByTestId('sizing-ampacity').fill('X; Cu; PVC; 2');
  await page.getByTestId('sizing-ampacity-save').click();
  await expect(page.getByRole('alert')).toContainText('neuložila');
  await page
    .getByTestId('sizing-ampacity')
    .fill('X; Cu; PVC; 2; 1,5; 5\nX\tCu\tPVC\t2\t2,5\t50\nX; Cu; PVC; 3; 2,5; 50');
  await page.getByTestId('sizing-ampacity-save').click();
  await page.getByTestId('sizing-grouping').fill('50; 0,9');
  await page.getByTestId('sizing-grouping-save').click();

  await openView(page, 'circuits');
  const over = page.locator('[data-testid=sizing-row][data-drop=over]').first();
  await expect(over).toContainText('překročeno');
  await over.getByText('Zobrazit').click();
  await expect(over).toContainText('Konduktivita 56,0533');

  await page.getByTestId('findings-toggle').click();
  await expect(page.locator('[data-code=voltageDropOver]').first()).toBeAttached();

  await openView(page, 'cables');
  await page.getByTestId('sizing-settings').click();
  await page.getByTestId('sizing-reset').click();
  await expect(page.getByTestId('sizing-method-wallChase')).toHaveValue('C');
  await expect(page.getByTestId('sizing-ampacity')).toHaveValue(/B2; Cu; PVC; 2; 2,5; 23/);
});
