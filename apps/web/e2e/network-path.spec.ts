import { readFile } from 'node:fs/promises';
import { loadEdc } from '@ed/io';
import { expect, type Page, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  leaveHome,
  newProject,
  openView,
  pickItem,
  pickProduct,
  ribbonTab,
  selectMode,
} from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}/${name}.png` });
};
const SOCKET = [2000, 300] as const;

/** Dvojzásuvka, kamera a rack 6 U se switchem USW-Pro-Max-24-PoE a zapojenou kabeláží. */
async function network(page: Page) {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [5000, 0],
      [5000, 3000],
      [0, 3000],
    ],
    true,
  );
  await pickItem(page, 'GEN-DR');
  await clickMm(page, 400, 300);
  await pickItem(page, 'GEN-DZ-2');
  await clickMm(page, ...SOCKET);
  await pickItem(page, 'GEN-KAM');
  await clickMm(page, 3500, 300);
  await selectMode(page);
  await openView(page, 'rack');
  await page.getByTestId('net-tab-rack').click();
  await page.getByTestId('rack-new-height').fill('6');
  await page.getByTestId('rack-create').click();
  await page.getByTestId('rack-add-kind').selectOption('switch');
  await pickProduct(page.getByTestId('rack-model'), 'USW-Pro-Max-24-PoE');
  await page.getByTestId('net-tab-overview').click();
  await page.getByTestId('cabling-propose').click();
  await page.getByTestId('cabling-apply').click();
  await page.getByTestId('net-tab-endpoints').click();
  await expect(page.getByTestId('endpoint')).toHaveCount(3);
  await page.getByTestId('net-tab-rack').click();
}
const device = (page: Page, kind: string) =>
  page.locator(`[data-testid="rack-device"][data-kind="${kind}"]`);
const portRow = (page: Page, n: number) =>
  page.locator(`[data-testid="switch-port-row"][data-port="${n}"]`);

test('dva porty UniFi s různou rychlostí a PoE, optický port a stejné údaje po uložení', async ({
  page,
}) => {
  await network(page);
  await device(page, 'switch').locator('text').click();
  await page.getByTestId('rack-open-ports').click();
  await expect(portRow(page, 1).getByTestId('switch-port-can')).toHaveText(
    'RJ45 · 1 Gb/s · PoE 32 W',
  );
  await expect(portRow(page, 17).getByTestId('switch-port-can')).toHaveText(
    'RJ45 · 2,5 Gb/s · PoE 60 W',
  );
  await expect(portRow(page, 25).getByTestId('switch-port-can')).toHaveText('SFP+ · 10 Gb/s');
  await expect(portRow(page, 25)).toContainText('Pro optiku nebo DAC, na patch panel nejde');
  await expect(page.getByLabel('PoE portu 25', { exact: true })).toBeDisabled();

  await page.getByLabel('Rychlost portu 10', { exact: true }).selectOption('2500');
  await page.getByLabel('Výkon PoE portu 10', { exact: true }).selectOption('90');
  await expect(portRow(page, 10).getByTestId('switch-port-over')).toHaveCount(2);
  await expect(portRow(page, 10)).toContainText('Nastavená rychlost je vyšší, než port umí');
  await page.getByLabel('Rychlost portu 18', { exact: true }).selectOption('1000');
  await page.getByLabel('PoE portu 18', { exact: true }).uncheck();
  // schopnost portu se nastavením nemění
  await expect(portRow(page, 18).getByTestId('switch-port-can')).toContainText('2,5 Gb/s · PoE');
  await expect(portRow(page, 18).getByTestId('switch-port-over')).toHaveCount(0);
  await expect(portRow(page, 18)).toContainText('Volný, bez napájení');
  await portRow(page, 10).scrollIntoViewIfNeeded();
  await shot(page, 'porty');

  const saved = page.waitForEvent('download');
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Uložit .edc' }).click();
  const buffer = await readFile((await (await saved).path())!);
  const sw = Object.values(loadEdc(buffer).project.rackDevices).find((d) => d.kind === 'switch')!;
  expect(sw.portSettings![9]).toEqual({
    port: 10,
    poe: true,
    sfp: false,
    speedMbps: 2500,
    poeW: 90,
  });
  expect(sw.portSettings![17]).toEqual({ port: 18, poe: false, sfp: false, speedMbps: 1000 });
  await page.goto('/');
  await page
    .getByTestId('open-input')
    .setInputFiles({ name: 'sit.edc', mimeType: 'application/zip', buffer });
  await leaveHome(page);
  await openView(page, 'rack');
  await page.getByTestId('net-tab-rack').click();
  await device(page, 'switch').locator('text').click();
  await page.getByTestId('rack-open-ports').click();
  await expect(page.getByLabel('Rychlost portu 10', { exact: true })).toHaveValue('2500');
  await expect(page.getByLabel('Výkon PoE portu 10', { exact: true })).toHaveValue('90');
  await expect(page.getByLabel('Konektor portu 25', { exact: true })).toHaveValue('SFP');
});

test('od zásuvky ke switchi a zpět; filtr a výběr zůstanou', async ({ page }) => {
  await network(page);
  await openView(page, 'plan');
  await clickMm(page, ...SOCKET);
  await page.getByRole('button', { name: /Port v racku/ }).click();
  const on = page.locator('[data-testid="switch-port-row"][data-port-on]');
  await expect(on).toHaveCount(1);
  await expect(on.getByTestId('switch-port-panel')).toHaveText(/^P1\.0\d$/);
  await expect(page.locator('.port-grid button[aria-pressed=true]')).toHaveCount(1);
  await expect(page.getByTestId('map-device')).toBeInViewport();
  await expect(page.locator('.patch-cord path')).toHaveAttribute('d', /^M /);
  await shot(page, 'cesta');
  // hlavička tabulky zůstává vidět i u posledního portu
  await page.getByTestId('switch-port-row').last().scrollIntoViewIfNeeded();
  await expect(page.getByTestId('switch-ports').locator('thead')).toBeInViewport();

  // filtr v seznamu a výběr portu přežijí cestu do výkresu
  await page.getByTestId('net-tab-endpoints').click();
  await page.getByTestId('endpoint-search').fill('kamera');
  await expect(page.getByTestId('endpoint')).toHaveCount(1);
  await page.getByTestId('endpoint-panel').click();
  const panelRow = page.locator('[data-testid="rack-port-row"][data-port-on]');
  await expect(panelRow).toHaveCount(1);
  await page.getByTestId('net-tab-endpoints').click();
  await page.getByTestId('endpoint-switch').click();
  await expect(on.getByTestId('switch-port-device')).toContainText(/kamera/i);
  const port = await on.getAttribute('data-port');
  await page.getByTestId('net-tab-endpoints').click();
  await page.getByTestId('endpoint-plan').click();
  await page.getByTestId('back-to-view').click();
  await expect(page.getByTestId('endpoint-search')).toHaveValue('kamera');
  await page.getByTestId('net-tab-ports').click();
  await expect(on).toHaveAttribute('data-port', port!);
  await page.getByTestId('net-tab-endpoints').click();
  await page.getByTestId('endpoint-search').fill('');
  await page.getByTestId('endpoint-state-unlinked').click();
  await expect(page.getByTestId('net-endpoints')).toContainText('Filtru nic neodpovídá');
  await page.getByTestId('endpoint-state-all').click();
  await page.getByTestId('net-endpoints').scrollIntoViewIfNeeded();
  await shot(page, 'seznam');

  // obsazený a optický port nejde vybrat a řekne proč
  await page.getByTestId('net-tab-ports').click();
  const move = page.getByLabel(`Přepojit z portu ${port}`, { exact: true });
  await expect(move.locator('option[value="24"]')).toHaveText('25 · SFP, na patch panel nejde');
  await expect(move.locator('option[value="24"]')).toBeDisabled();
  await expect(move.locator('option:disabled').filter({ hasText: 'obsazeno' })).toHaveCount(2);
  await move.selectOption('9');
  await expect(on).toHaveAttribute('data-port', '10');
});

test('velikost racku: přístroje zůstanou, nedostatek místa řekne důvod', async ({ page }) => {
  await network(page);
  await expect(page.getByTestId('rack-space')).toHaveText('Volné pozice shora: 3–6');
  await device(page, 'switch').locator('text').click();
  const position = page.getByTestId('rack-device-position');
  const panelAt = position.locator('option').filter({ hasText: 'obsazeno: P1' });
  await expect(panelAt).toBeDisabled();
  const handle = await device(page, 'switch').locator('text').boundingBox();
  const drag = async (n: number) => {
    const x = handle!.x + 5,
      y = handle!.y + 6;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + n * 22, { steps: 5 });
    await page.mouse.up();
  };
  await drag(1);
  await expect(position).toHaveValue('1');
  await drag(4);
  await expect(position).toHaveValue('5');
  await position.selectOption('6');
  const height = page.getByTestId('rack-height');
  await height.fill('4');
  await height.press('Enter');
  await expect(page.getByText(/Přístroje zabírají 6 U\. Do 4 U se nevejde SW1/)).toBeVisible();
  await shot(page, 'misto');
  await expect(page.getByTestId('rack-card')).toContainText('DR1 · 6 U');
  await expect(device(page, 'switch')).toHaveCount(1);
  await position.selectOption('3');
  await height.fill('3');
  await height.press('Enter');
  await expect(page.getByTestId('rack-card')).toContainText('DR1 · 3 U · volno');
  await expect(page.locator('[data-testid="rack-device"]')).toHaveCount(2);
  await page.getByTestId('net-tab-endpoints').click();
  await expect(page.getByTestId('endpoint')).toHaveCount(3);
});

test('mapa portů zachová kabel při přepojení, odmítne SFP a vrátí hromadnou změnu', async ({
  page,
}) => {
  await network(page);
  const button = (id: string) => page.getByTestId(id);
  await button('net-tab-overview').click();
  await shot(page, 'prehled');
  await button('net-tab-ports').click();
  await button('map-patchPanel-1').click();
  await expect(button('map-path')).toContainText('P1.01');
  await button('map-patch').click();
  await expect(button('map-switch-25')).toBeDisabled();
  await expect(page.locator('[data-testid^="map-switch-"][data-used]:disabled')).toHaveCount(3);
  await button('map-switch-12').click();
  await expect(button('map-path')).toContainText('SW1.12');
  await shot(page, 'mapa');
  await button('map-unpatch').click();
  await expect(button('map-path')).toContainText('P1.01');
  await expect(button('map-path')).not.toContainText('SW1.');
  await button('map-patchPanel-1').dragTo(button('map-switch-14'));
  await expect(button('map-path')).toContainText('SW1.14');
  await button('map-bulk').click();
  await button('map-power').selectOption('off');
  await button('map-apply').click();
  const poe = (n: number) => page.getByLabel('PoE portu ' + n, { exact: true });
  await expect(poe(1)).not.toBeChecked();
  await expect(poe(24)).not.toBeChecked();
  await page.keyboard.press('Control+z');
  await expect(poe(1)).toBeChecked();
  await expect(poe(24)).toBeChecked();
  await expect(poe(25)).toBeDisabled();
});
