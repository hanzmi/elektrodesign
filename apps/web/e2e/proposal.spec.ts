import { type Page, expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject } from './helpers';

const pickItem = (page: Page, code: string) =>
  page.locator(`[data-testid="catalog-item"][data-code="${code}"]`).click();
const linkStatus = (page: Page) => page.getByTestId('link-status');
const panel = (page: Page) => page.getByTestId('proposal-panel');

/** Místnost 4 × 3 m: rozvaděč, dvě zásuvky, spínač, stropní svítidlo a KNX tlačítko. */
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
  await page.getByRole('button', { name: 'Místnost', exact: true }).click();
  await page.getByRole('button', { name: 'Najít všechny místnosti' }).click();
  await expect(page.getByTestId('plan-stats')).toContainText('Místnosti: 1');
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 600, 300);
  await clickMm(page, 1600, 300);
  await pickItem(page, 'GEN-SP-1');
  await clickMm(page, 800, 2700);
  await pickItem(page, 'GEN-SV-STROP');
  await clickMm(page, 1500, 1500);
  await pickItem(page, 'GEN-KNX-TL2');
  await clickMm(page, 300, 1500);
  await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 6');
  await page.getByRole('button', { name: 'Výběr' }).click();
}

test.describe('návrh zapojení (M3b)', () => {
  test('klasika: náhled, upozornění, použití jedním krokem, fáze, opakování a zpět', async ({
    page,
  }) => {
    await setup(page);
    await page.getByTestId('proposal-open').click();
    await expect(panel(page)).toBeVisible();
    // bez hodnoty z normy návrh skupiny nedělí a řekne to
    await expect(page.getByTestId('proposal-warnings')).toContainText('Chybí max. počet vývodů');
    await expect(page.getByTestId('proposal-summary')).toContainText('Připojení 4');
    await expect(page.getByTestId('proposal-summary')).toContainText('nové přístroje 2');
    if (process.env['ZZ_SHOT']) await page.screenshot({ path: process.env['ZZ_SHOT'] });

    // zadaná hodnota z projektu návrh přepočítá
    await page.getByTestId('proposal-max-socket').fill('10');
    await page.getByTestId('proposal-max-socket').press('Enter');
    await expect(page.getByTestId('proposal-warnings')).not.toContainText('zásuvky');

    await page.getByTestId('proposal-apply').click();
    await expect(panel(page)).toHaveCount(0);
    // řetěz začíná zásuvkou nejbližší rozvaděči
    await clickMm(page, 1600, 150);
    await expect(linkStatus(page)).toHaveText(/Připojeno: RP\/FA0\d · RP\/FA0\d\.1$/);
    await clickMm(page, 600, 150);
    await expect(linkStatus(page)).toHaveText(/Připojeno: RP\/FA0\d · RP\/FA0\d\.2$/);
    // vybraný prvek zvýrazní celý obvod; barvy kabelů podle obvodu a typu s legendou
    await expect(page.getByTestId('circuit-highlight')).toHaveText(
      /Zvýrazněn obvod RP\/FA0\d \(\d prvk/,
    );
    await expect(page.getByTestId('cable-legend-item')).toHaveCount(0);
    await page.getByTestId('cable-color-circuit').click();
    await expect(page.getByTestId('cable-legend-item').first()).toHaveText(/^RP\/FA0\d$/);
    await page.getByTestId('cable-color-type').click();
    await expect(page.getByTestId('cable-legend')).toContainText('CYKY');
    await page.getByTestId('cable-color-kind').click();
    await clickMm(page, 1500, 1500);
    await expect(linkStatus(page)).toHaveText(/RP\/FA0\d\.1\.A/);
    await expect(page.getByTestId('controlled-by')).toBeVisible();

    // rozvaděč: dva nové jističe s fázemi L1 a L2
    await clickMm(page, 3200, 50);
    await expect(page.getByTestId('panel-device')).toHaveCount(2);
    await expect(page.getByTestId('pd-phase')).toHaveText(['L1', 'L2']);
    await expect(page.getByTestId('phase-bars')).toBeVisible();
    if (process.env['ZZ_SHOT2']) await page.screenshot({ path: process.env['ZZ_SHOT2'] });

    // druhý návrh nic nemění
    await page.getByTestId('proposal-open').click();
    await expect(page.getByTestId('proposal-none')).toBeVisible();
    await expect(page.getByTestId('proposal-apply')).toBeDisabled();
    await page.getByTestId('proposal-open').click();

    // zpět vrátí celý návrh jedním krokem
    await page.keyboard.press('Control+z');
    await clickMm(page, 600, 150);
    await expect(linkStatus(page)).toHaveText('Nepřipojeno');
    await clickMm(page, 3200, 50);
    await expect(page.getByTestId('panel-device')).toHaveCount(0);
  });

  test('hybrid: svítidlo na kanálu aktoru, KNX linie a skupinové adresy s exportem', async ({
    page,
  }) => {
    await setup(page);
    await page.getByTestId('proposal-open').click();
    await page.getByTestId('proposal-mode').selectOption('hybrid');
    await expect(page.getByTestId('proposal-warnings')).toContainText('nemá počet kanálů');
    await page.getByTestId('proposal-apply').click();

    await clickMm(page, 1500, 1500);
    await expect(linkStatus(page)).toHaveText('Připojeno: RP/AK1.A · RP/AK1.A.1');

    await page.getByTestId('view-knx').click();
    await expect(page.getByTestId('knx-line')).toContainText('Linie 1.1');
    await expect(page.getByTestId('knx-line')).toContainText('1.1.1');
    await expect(page.getByTestId('knx-lengths')).toContainText('(max. 1000)');
    await expect(page.getByTestId('knx-lengths')).toContainText('mezi zařízeními');
    await expect(page.getByTestId('knx-line')).toContainText('Není zadaný proud zdroje');
    await page.getByTestId('knx-supply').fill('640');
    await page.getByTestId('knx-supply').press('Enter');
    await expect(page.getByTestId('knx-line')).not.toContainText('Není zadaný proud zdroje');
    await expect(page.getByTestId('knx-ga-address')).toHaveValue('1/0/1');

    // ruční adresa se zamkne a návrh ji příště nepřepíše
    await page.getByTestId('knx-ga-address').fill('1/0/9');
    await page.getByTestId('knx-ga-address').press('Enter');
    await expect(page.getByTestId('knx-ga')).toContainText('ručně');
    const download = page.waitForEvent('download');
    await page.getByTestId('knx-export').click();
    expect((await download).suggestedFilename()).toBe('skupinove-adresy.csv');
    if (process.env['ZZ_SHOT3']) await page.screenshot({ path: process.env['ZZ_SHOT3'] });

    await page.getByTestId('proposal-open').click();
    await expect(page.getByTestId('proposal-none')).toBeVisible();
  });

  test('KNX linie: ruční pořadí řetězu kabelu šipkami a návrat na automatiku (M4b)', async ({
    page,
  }) => {
    await setup(page);
    await pickItem(page, 'GEN-KNX-TL2');
    await clickMm(page, 2500, 2700);
    await page.getByRole('button', { name: 'Výběr' }).click();
    await page.getByTestId('proposal-open').click();
    await page.getByTestId('proposal-mode').selectOption('hybrid');
    await page.getByTestId('proposal-apply').click();

    await page.getByTestId('view-knx').click();
    const items = page.getByTestId('knx-chain-item');
    await expect(items).toHaveCount(2);
    await expect(page.getByTestId('knx-chain-mode')).toHaveText('automaticky');
    const first = (await items.first().locator('span').textContent())!;
    // oba prvky musí jít rozlišit, jinak by přesun nešel ověřit
    expect(await items.last().locator('span').textContent()).not.toBe(first);
    await page.getByTestId('knx-chain-down').first().click();
    await expect(page.getByTestId('knx-chain-mode')).toHaveText('ruční pořadí');
    await expect(items.last().locator('span')).toHaveText(first);
    await page.getByTestId('knx-chain-auto').click();
    await expect(page.getByTestId('knx-chain-mode')).toHaveText('automaticky');
    await expect(items.first().locator('span')).toHaveText(first);
  });
});
