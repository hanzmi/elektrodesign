import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  newProject,
  pickItem,
  selectMode,
  toggleProposal,
  useTool,
} from './helpers';

const fixture = (name: string) =>
  fileURLToPath(new URL(`../../../fixtures/knxproj/${name}`, import.meta.url));

test('projekt z ETS: přehled rozdílů, převzetí přejmenované adresy a zpět', async ({ page }) => {
  // místnost jako v e2e návrhu zapojení: hybrid dá světlu kanál aktoru a adresu 1/0/1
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
  await useTool(page, 'Místnost');
  await page.getByRole('button', { name: 'Najít všechny místnosti' }).click();
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await pickItem(page, 'GEN-SV-STROP');
  await clickMm(page, 1500, 1500);
  await pickItem(page, 'GEN-KNX-TL2');
  await clickMm(page, 300, 1500);
  await selectMode(page);
  await toggleProposal(page);
  await page.getByTestId('proposal-mode').selectOption('hybrid');
  await page.getByTestId('proposal-apply').click();
  await page.getByTestId('view-knx').click();
  await expect(page.getByTestId('knx-ga-address')).toHaveValue('1/0/1');
  const ga = page.getByTestId('knx-ga');
  await expect(ga).not.toContainText('Pokoj – strop');

  // poškozený soubor ohlásí chybu a nic neotevře
  await page
    .getByTestId('knx-ets-input')
    .setInputFiles({ name: 'x.knxproj', mimeType: 'application/zip', buffer: Buffer.from('x') });
  await expect(page.getByTestId('knx-ets-error')).toContainText('není archiv');

  await page.getByTestId('knx-ets-input').setInputFiles(fixture('e2e.knxproj'));
  const dialog = page.getByTestId('knx-ets-dialog');
  await expect(dialog).toContainText('Projekt z ETS6: Pokoj z e2e');
  await expect(page.getByTestId('knx-ets-error')).toHaveCount(0);
  await expect(page.getByTestId('knx-ets-changes')).toContainText('„Pokoj – strop“');
  await expect(page.getByTestId('knx-ets-only-ets')).toContainText('4/0/0 Vše vypnout');
  const devices = page.getByTestId('knx-ets-devices');
  await expect(devices).toContainText('Spínací aktor');
  await expect(devices.locator('tr', { hasText: '1.1.20' })).toContainText('chybí');
  await expect(devices).toContainText('KNX tlačítko');
  if (process.env['ZZ_SHOT']) await page.waitForTimeout(500);
  if (process.env['ZZ_SHOT']) await page.screenshot({ path: process.env['ZZ_SHOT'] });

  await expect(page.getByTestId('knx-ets-links')).toContainText('1.1.');

  // bez zaškrtnutí nejde nic převzít
  await page.getByTestId('knx-ets-change').uncheck();
  await expect(page.getByTestId('knx-ets-apply')).toBeDisabled();
  await page.getByTestId('knx-ets-change').check();
  await page.getByTestId('knx-ets-apply').click();
  await expect(dialog).toHaveCount(0);
  await expect(ga).toContainText('Pokoj – strop');
  await expect(ga).toContainText('ručně');

  // opětovné načtení už změnu nenabídne
  await page.getByTestId('knx-ets-input').setInputFiles(fixture('e2e.knxproj'));
  await expect(page.getByTestId('knx-ets-nochanges')).toBeVisible();
  await page.getByTestId('knx-ets-close').click();

  // převzetí vrátí jedno zpět
  await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(ga).not.toContainText('Pokoj – strop');

  // co zůstane na ruční nastavení
  await page.getByTestId('knx-handover-open').click();
  await expect(page.getByTestId('knx-handover')).toContainText('spínání');
  const download = page.waitForEvent('download');
  await page.getByTestId('knx-handover-csv').click();
  expect((await download).suggestedFilename()).toBe('nastaveni-ets.csv');
  await page.getByTestId('knx-handover-close').click();

  // výrobek z databáze ETS proti aktoru z návrhu
  await page
    .getByTestId('knx-product-input')
    .setInputFiles({ name: 'x.knxprod', mimeType: 'application/zip', buffer: Buffer.from('x') });
  await expect(page.getByTestId('knx-product-error')).toContainText('není archiv');
  await page.getByTestId('knx-product-input').setInputFiles(fixture('product.knxprod'));
  const product = page.getByTestId('knx-product-dialog');
  await product.getByLabel('Výrobek', { exact: true }).selectOption({ index: 1 });
  await expect(product.getByTestId('knx-product-info')).toContainText('12 mA');
  const role = (name: string) => product.locator(`tr[data-role="${name}"]`);
  await expect(role('light.switch')).toHaveAttribute('data-match', 'exact');
  await expect(role('light.switchStatus')).toContainText('3 Kanál A');
  // modulový aktor stav nehlásí
  await product.getByLabel('Výrobek', { exact: true }).selectOption({ index: 0 });
  await expect(role('light.switchStatus')).toHaveAttribute('data-match', 'no');
  await product.getByTestId('knx-product-close').click();
  await expect(product).toHaveCount(0);
});
