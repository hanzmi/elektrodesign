import { readFile } from 'node:fs/promises';
import { type Page, expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  newProject,
  pickItem,
  selectMode,
  openConnect,
  openView,
  ribbonTab,
} from './helpers';

const popover = (page: Page) => page.getByTestId('connect-popover');
const linkStatus = (page: Page) => page.getByTestId('link-status');

async function setup(page: Page) {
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
  // rozvaděč na horní stěně, dvě zásuvky, spínač a stropní svítidlo
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 600, 300);
  await clickMm(page, 1600, 300);
  await pickItem(page, 'GEN-SP-1');
  await clickMm(page, 800, 2700);
  await pickItem(page, 'GEN-SV-STROP');
  await clickMm(page, 1500, 1500);
  await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 5');
  await selectMode(page);
}

test.describe('propojení prvků jako v UniFi (M3a)', () => {
  test('rozvaděč, Připojit k, průběžný obvod, klasické světlo, zpět', async ({ page }) => {
    await setup(page);

    // rozvaděč vznikl s prvkem; přidat chránič a jistič
    await clickMm(page, 3200, 50);
    await expect(page.getByTestId('panel-board')).toContainText('Rozvaděč RP');
    // výběr okno Připojit k neotevře; otevřené pak přechází na další vybraný prvek
    await expect(popover(page)).toHaveCount(0);
    await page.getByTestId('device-toolbar').getByRole('button', { name: 'Připojit k' }).click();
    await expect(popover(page)).toContainText('Rozvaděč RP');
    await page.getByTestId('panel-add-rcd').click();
    await page.getByTestId('panel-add-breaker').click();
    await expect(page.getByTestId('panel-device')).toHaveCount(2);
    await expect(page.getByTestId('panel-occupancy')).toHaveText([
      'Obsazeno vývodů a kanálů: 0/1',
      'Obsazeno vývodů a kanálů: 0/1',
    ]);

    // první zásuvka: Připojit k → RP / FA01
    await clickMm(page, 600, 150);
    await expect(linkStatus(page)).toHaveText('Nepřipojeno');
    await page.getByTestId('connect-device').selectOption({ label: 'FA01 · Jistič' });
    await page.getByTestId('connect-save').click();
    await expect(linkStatus(page)).toHaveText('Připojeno: RP/FA01 · RP/FA01.1');

    // druhá zásuvka za první (výběr v půdorysu)
    await clickMm(page, 1600, 150);
    await page.getByTestId('connect-mode-device').click();
    await page.getByTestId('connect-pick').click();
    await expect(page.getByTestId('pick-banner')).toBeVisible();
    await clickMm(page, 600, 150);
    await expect(page.getByTestId('pick-banner')).toHaveCount(0);
    await expect(linkStatus(page)).toHaveText('Připojeno: RP/FA01 · RP/FA01.2');

    // spínač za druhou zásuvkou, svítidlo za spínačem → ovládací vazba sama (klasické světlo)
    await clickMm(page, 800, 2850);
    await page.getByTestId('connect-mode-device').click();
    await page.getByTestId('connect-pick').click();
    await clickMm(page, 1600, 150);
    await expect(linkStatus(page)).toHaveText('Připojeno: RP/FA01 · RP/FA01.3');
    await clickMm(page, 1500, 1500);
    await page.getByTestId('connect-mode-device').click();
    await page.getByTestId('connect-pick').click();
    await clickMm(page, 800, 2850);
    await expect(linkStatus(page)).toHaveText('Připojeno: RP/FA01 · RP/FA01.3.A');
    await expect(page.getByTestId('controlled-by')).toContainText('RP/FA01.3');

    // spínač ukazuje, co ovládá
    await clickMm(page, 800, 2850);
    await expect(page.getByTestId('control-list')).toContainText('spínání → RP/FA01.3.A');

    // přehled rozvaděče: jistič má obvod se 4 prvky
    await clickMm(page, 3200, 50);
    await page.getByTestId('panel-device').filter({ hasText: 'FA01' }).locator('.pd-head').click();
    await expect(page.getByTestId('pd-outputs').locator('.linklike')).toHaveCount(4);

    // topologie: rozvaděč → chránič → jistič → řetěz; klik vrátí do půdorysu s výběrem
    await openView(page, 'topology');
    await expect(page.getByTestId('topology')).toContainText('Rozvaděč RP');
    await expect(page.getByTestId('topology-device')).toHaveCount(4);
    await page.getByTestId('topology-device').filter({ hasText: 'RP/FA01.3.A' }).click();
    await expect(page.getByTestId('editor')).toBeVisible();
    await expect(linkStatus(page)).toHaveText('Připojeno: RP/FA01 · RP/FA01.3.A');

    // zpět: svítidlo ztratí připojení i vazbu jedním krokem
    await page.keyboard.press('Control+z');
    await clickMm(page, 1500, 1500);
    await expect(linkStatus(page)).toHaveText('Nepřipojeno');
    await openConnect(page);
    await expect(page.getByTestId('controlled-by')).toHaveCount(0);

    // přepínač vrstev a zavření okna
    await ribbonTab(page, 'Zobrazení');
    await page.getByTestId('layer-off').click();
    await expect(page.getByTestId('layer-off')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('ribbon-view').click();
    await popover(page).getByRole('button', { name: 'Zrušit' }).click();
    await expect(popover(page)).toHaveCount(0);
    if (process.env['ZZ_SHOT']) await page.screenshot({ path: process.env['ZZ_SHOT'] });
  });

  test('KNX: LED pásek na kanálu LED stmívače, tlačítko ovládá kanál', async ({ page }) => {
    await setup(page);
    await pickItem(page, 'GEN-SV-LED');
    await clickMm(page, 2500, 1500);
    await pickItem(page, 'GEN-KNX-TL6');
    await clickMm(page, 300, 1500);
    await selectMode(page);

    await clickMm(page, 3200, 50);
    await page.getByTestId('panel-add-knxActuator').click();
    await page.getByTestId('panel-device').filter({ hasText: 'AK1' }).locator('.pd-head').click();
    await page.getByLabel('Druh kanálů').selectOption({ label: 'LED CV' });
    await page.getByTestId('pd-channels').fill('4');
    await page.getByTestId('pd-channels').press('Enter');
    await expect(page.getByTestId('pd-occupancy')).toHaveText('0/4');

    // zásuvka na LED kanál nejde (jiný druh kanálu)
    await clickMm(page, 600, 150);
    await openConnect(page);
    await expect(
      page.getByTestId('connect-device').locator('option', { hasText: 'AK1' }),
    ).toBeDisabled();

    // LED pásek → AK1 kanál B
    await clickMm(page, 2500, 1500);
    await page.getByTestId('connect-device').selectOption({ index: 1 });
    await page.getByTestId('connect-channel').selectOption({ index: 1 });
    await page.getByTestId('connect-save').click();
    await expect(linkStatus(page)).toHaveText('Připojeno: RP/AK1.B · RP/AK1.B.1');

    // KNX tlačítko → kanál AK1.B
    await clickMm(page, 150, 1500);
    await popover(page).getByRole('button', { name: '6', exact: true }).click();
    await popover(page).getByText('Dlouhý stisk').click();
    await page.getByTestId('control-channel').selectOption({ index: 2 });
    await expect(popover(page).getByLabel('Klávesa a stisk')).toHaveValue('13');
    await popover(page).getByLabel('Povel', { exact: true }).selectOption('darker');
    await page.getByTestId('key-address').fill('2/0/6');
    await page.getByTestId('key-address').press('Enter');
    await expect(page.getByTestId('key-address')).toHaveValue('2/0/6');
    await expect(page.getByTestId('control-list')).toContainText('stmívání → RP/AK1.B');
    await clickMm(page, 2500, 1500);
    await expect(page.getByTestId('controlled-by')).toBeVisible();
    await openView(page, 'knx');
    const download = page.waitForEvent('download');
    await page.getByTestId('knx-export').click();
    const csv = await readFile(await (await download).path(), 'utf8');
    const line = csv.split('\r\n').find((row) => row.includes('"2/0/6"'));
    expect(line).toContain('klávesa 6 · dlouhý stisk · Ztlumit');
    expect(line).toContain('DPST-3-7');
    if (process.env['ZZ_SHOT2']) await page.screenshot({ path: process.env['ZZ_SHOT2'] });

    // volná klávesa zavolá centrální povel
    await page.getByTestId('knx-fn-add-central').click();
    await openView(page, 'plan');
    await clickMm(page, 150, 1500);
    if ((await popover(page).count()) === 0) await openConnect(page);
    await popover(page).getByRole('button', { name: '5', exact: true }).click();
    await page.getByTestId('key-function').selectOption({ index: 1 });
    await expect(page.getByTestId('control-list')).toContainText(
      'spínání → Celý dům – světla zapnout/vypnout',
    );
  });
});

test('ruční KNX z půdorysu i ze seznamu', async ({ page }) => {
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
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await pickItem(page, 'GEN-KNX-TL6');
  await clickMm(page, 600, 300);
  await pickItem(page, 'GEN-KNX-PIR');
  await clickMm(page, 1300, 2100);
  await selectMode(page);
  await clickMm(page, 600, 150);
  await openConnect(page);
  await page.getByTestId('bus-pick').click();
  await clickMm(page, 3200, 50);
  await expect(page.getByTestId('manual-bus')).toContainText('1.1.1');
  await clickMm(page, 1300, 2100);
  await page.getByLabel('Připojit KNX za').selectOption({ index: 2 });
  await expect(page.getByTestId('manual-bus')).toContainText('1.1.2');
});
