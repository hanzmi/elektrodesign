import { type Page, expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  newProject,
  pickItem,
  selectMode,
  toggleProposal,
  useTool,
  openConnect,
  openView,
  ribbonTab,
} from './helpers';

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
  await useTool(page, 'Místnost');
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
  await selectMode(page);
}

test.describe('návrh zapojení (M3b)', () => {
  test('jištění: potvrzené hodnoty doplní jističe, chránič a přepěťovou ochranu', async ({
    page,
  }) => {
    await setup(page);
    await toggleProposal(page);
    const warnings = page.getByTestId('proposal-warnings');
    await expect(warnings.locator('[data-code="protectionMissing"]')).toHaveCount(1);
    // změna konceptu se nepoužije, dokud ji uživatel nepotvrdí
    await page.getByTestId('protection-lighting').fill('6');
    await page.getByTestId('protection-lighting').press('Enter');
    await expect(warnings.locator('[data-code="protectionMissing"]')).toHaveCount(1);
    if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-form.png` });
    await page.getByTestId('protection-confirm').click();
    await expect(warnings.locator('[data-code="protectionMissing"]')).toHaveCount(0);
    await expect(page.getByTestId('proposal-summary')).toContainText(
      'nové přístroje 4 · jištění 2',
    );
    await panel(page)
      .getByText(/^Změny \(/)
      .click();
    const list = panel(page).locator('.proposal-changes');
    await expect(list).toContainText('B16 A, pod chráničem FI01');
    await expect(list).toContainText('B6 A, pod chráničem FI01');
    if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-list.png` });
    await page.getByTestId('proposal-apply').click();
    await toggleProposal(page);
    await expect(page.getByTestId('proposal-none')).toBeVisible();
  });

  test('klasika: náhled, upozornění, použití jedním krokem, fáze, opakování a zpět', async ({
    page,
  }) => {
    await setup(page);
    await toggleProposal(page);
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
    await ribbonTab(page, 'Zobrazení');
    await page.getByTestId('cable-color-circuit').click();
    await expect(page.getByTestId('cable-legend-item').first()).toHaveText(/^RP\/FA0\d$/);
    await page.getByTestId('cable-color-type').click();
    await expect(page.getByTestId('cable-legend')).toContainText('CYKY');
    await page.getByTestId('cable-color-kind').click();
    await ribbonTab(page, 'Elektro');
    await clickMm(page, 1500, 1500);
    await expect(linkStatus(page)).toHaveText(/RP\/FA0\d\.1\.A/);
    await openConnect(page);
    await expect(page.getByTestId('controlled-by')).toBeVisible();

    // rozvaděč: dva nové jističe s fázemi L1 a L2
    await clickMm(page, 3200, 50);
    await expect(page.getByTestId('panel-device')).toHaveCount(2);
    await expect(page.getByTestId('pd-phase')).toHaveText(['L1', 'L2']);
    await expect(page.getByTestId('phase-bars')).toBeVisible();
    if (process.env['ZZ_SHOT2']) await page.screenshot({ path: process.env['ZZ_SHOT2'] });

    // druhý návrh nic nemění
    await toggleProposal(page);
    await expect(page.getByTestId('proposal-none')).toBeVisible();
    await expect(page.getByTestId('proposal-apply')).toBeDisabled();
    await toggleProposal(page);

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
    await toggleProposal(page);
    await page.getByTestId('proposal-mode').selectOption('hybrid');
    await expect(page.getByTestId('proposal-warnings')).toContainText('nemá počet kanálů');
    await page.getByTestId('proposal-apply').click();

    await clickMm(page, 1500, 1500);
    await expect(linkStatus(page)).toHaveText('Připojeno: RP/AK1.A · RP/AK1.A.1');

    await openView(page, 'knx');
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

    await toggleProposal(page);
    await expect(page.getByTestId('proposal-none')).toBeVisible();
  });

  test('LED pásek: v klasice chybí zdroj, v KNX dostane kanály aktoru a zdroj 24 V', async ({
    page,
  }) => {
    await setup(page);
    await pickItem(page, 'GEN-LED24-RGB');
    await clickMm(page, 2500, 2000);
    await selectMode(page);
    await toggleProposal(page);
    await expect(page.getByTestId('proposal-warnings')).toContainText('LED pásky bez zdroje: 1');

    await page.getByTestId('proposal-mode').selectOption('knx');
    const warnings = page.getByTestId('proposal-warnings');
    await expect(warnings).not.toContainText('LED pásky bez zdroje');
    await expect(warnings).toContainText('nemá výkon');
    await panel(page)
      .getByText(/^Změny \(/)
      .click();
    await expect(page.locator('.proposal-changes')).toContainText(/RP\/AK\d\.A\+B\+C/);
    if (process.env['ZZ_SHOT4']) await page.screenshot({ path: process.env['ZZ_SHOT4'] });
    await page.getByTestId('proposal-apply').click();

    await clickMm(page, 2500, 2000);
    await expect(linkStatus(page)).toHaveText(/Připojeno: RP\/AK\d\.A/);
    await toggleProposal(page);
    await expect(page.getByTestId('proposal-none')).toBeVisible();
    await toggleProposal(page);
    await openView(page, 'panel');
    await expect(page.getByText('Načítám pohled')).toHaveCount(0);
    if (process.env['ZZ_SHOT4'])
      await page.screenshot({ path: process.env['ZZ_SHOT4'].replace('.png', '-rp.png') });
  });

  test('KNX linie: ruční pořadí řetězu kabelu šipkami a návrat na automatiku (M4b)', async ({
    page,
  }) => {
    await setup(page);
    await pickItem(page, 'GEN-KNX-TL2');
    await clickMm(page, 2500, 2700);
    await selectMode(page);
    await toggleProposal(page);
    await page.getByTestId('proposal-mode').selectOption('hybrid');
    await page.getByTestId('proposal-apply').click();

    await openView(page, 'knx');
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
