import { expect, test } from '@playwright/test';
import { openView } from './helpers';
import { readFileSync } from 'node:fs';
import { loadEdc, saveEdc } from '@ed/io';

/** Referenční dům s doplněnými hodnotami jističů. */
function house() {
  const { project } = loadEdc(
    readFileSync(new URL('../../../fixtures/m4/reference.edc', import.meta.url)),
  );
  for (const d of Object.values(project.panelDevices))
    if (d.kind === 'breaker')
      Object.assign(d, { ratedCurrentA: 16, characteristic: 'B', poles: 1, breakingKa: 6 });
  return Buffer.from(saveEdc(project));
}

test('ochrany: údaje o síti, měření, doklad a vrácení', async ({ page }) => {
  await page.goto('/');
  // soubor vybraný před dokončením startu by aplikace zahodila
  await expect(page.getByLabel('Název projektu')).toBeEnabled();
  await page
    .getByTestId('open-input')
    .setInputFiles({ name: 'dum.edc', mimeType: 'application/zip', buffer: house() });
  await expect(page.getByLabel('Název projektu')).not.toHaveValue('Nový projekt');
  await openView(page, 'panel');
  await page.getByTestId('panel-sub-protection').click();
  const fill = async (id: string, value: string) => {
    await page.getByTestId(id).fill(value);
    await page.getByTestId(id).press('Enter');
  };
  const used = page
    .getByTestId('protection-breaker')
    .filter({ has: page.locator('[data-testid="protection-loop"][data-status]') })
    .first();
  const breaking = used.getByTestId('protection-breaking');
  await expect(breaking).toHaveAttribute('data-status', 'unknown');

  await fill('protection-shortCircuitKa', '6');
  await expect(breaking).toHaveAttribute('data-status', 'unverified');
  await page.getByTestId('protection-shortCircuitKa-basis').selectOption('documented');
  await fill('protection-shortCircuitKa-source', 'Distributor');

  await used.click();
  await expect(page.getByTestId('protection-ka-save')).toBeDisabled();
  await fill('protection-ka-source', 'Katalog');
  await page.getByTestId('protection-ka-save').click();
  await expect(breaking).toHaveAttribute('data-status', 'ok');

  const loop = used.getByTestId('protection-loop');
  await fill('protection-measured-ohm', '5');
  await fill('protection-measured-source', 'Revize');
  await page.getByTestId('protection-measured-save').click();
  await expect(loop).toHaveAttribute('data-status', 'over');
  if (process.env['ZZ_SHOT'])
    await page.getByTestId('protection').screenshot({ path: process.env['ZZ_SHOT'] });
  await fill('protection-measured-ohm', '1');
  await page.getByTestId('protection-measured-save').click();
  await expect(loop).toHaveAttribute('data-status', 'ok');
  await expect(loop).toContainText('podle měření');
  await page.keyboard.press('Control+z');
  await expect(loop).toHaveAttribute('data-status', 'over');
});
