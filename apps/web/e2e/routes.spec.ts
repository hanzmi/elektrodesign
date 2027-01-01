import { type Page, expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  newProject,
  pickItem,
  screen,
  selectMode,
  toggleProposal,
  useTool,
  openView,
  openBudget,
  leaveHome,
} from './helpers';

/** Místnost 4 × 3 m: rozvaděč a dvě zásuvky na horní stěně, zapojené návrhem. */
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
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 600, 300);
  await clickMm(page, 1600, 300);
  await selectMode(page);
  await toggleProposal(page);
  await page.getByTestId('proposal-apply').click();
}

test.describe('kabelové trasy a kabely (M4)', () => {
  test('bez trasy kabel délku nemá; nakreslená trasa ji dopočítá, zámek, export', async ({
    page,
  }) => {
    await setup(page);

    // bez tras: tabulka kabelů hlásí chybějící trasu
    await openView(page, 'circuits');
    await expect(page.getByTestId('cable-row')).toHaveCount(2);
    await expect(page.getByTestId('cable-length').first()).toHaveText('—');
    await expect(page.getByTestId('cables-table')).toContainText('Kabel nemá trasu');

    // trasa pod stropem po horní stěně
    await openView(page, 'plan');
    await useTool(page, 'Trasa');
    await page.getByTestId('route-tool-height').fill('2300');
    await page.getByTestId('route-tool-height').press('Enter');
    await clickMm(page, 300, 120);
    await clickMm(page, 3700, 120);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('plan-stats')).toContainText('Trasy: 1');
    await selectMode(page);

    // rezervy a tabulka s délkami
    await openView(page, 'cables');
    await page.getByTestId('settings-reserves').click();
    await page.getByTestId('reserve-box').fill('300');
    await page.getByTestId('reserve-box').press('Enter');
    await page.getByTestId('reserve-panel').fill('1000');
    await page.getByTestId('reserve-panel').press('Enter');
    await expect(page.getByTestId('reserve-box')).toHaveValue('300');
    await expect(page.getByTestId('reserve-panel')).toHaveValue('1000');
    await openView(page, 'circuits');
    await expect(page.getByTestId('circuits-view')).not.toContainText('Rezervy v krabici');
    await expect(page.getByTestId('cable-length').first()).not.toHaveText('—');
    await expect(page.getByTestId('cables-table')).toContainText('drážka ve zdi');
    await expect(page.getByTestId('cables-table')).not.toContainText('Kabel nemá trasu');
    await expect(page.getByTestId('cables-totals')).toContainText('CYKY-J 3×2,5');
    const download = page.waitForEvent('download');
    await page.getByTestId('cables-export').click();
    expect((await download).suggestedFilename()).toBe('kabelova-tabulka.xlsx');
    if (process.env['ZZ_SHOT']) await page.screenshot({ path: process.env['ZZ_SHOT'] });

    // v půdorysu kabel po trase, u prvku délka a zámek
    await openView(page, 'plan');
    await clickMm(page, 600, 150);
    const length = page.getByTestId('cable-length-power');
    await expect(length).toContainText('m');
    const before = (await length.textContent())!.split('·')[0]!.trim();
    await page.getByTestId('cable-lock-power').check();
    await expect(page.getByTestId('cable-free-power')).toBeDisabled();
    if (process.env['ZZ_SHOT2']) await page.screenshot({ path: process.env['ZZ_SHOT2'] });

    // hrana trasy: po ní vede vodič – první klik vybere vodič, druhý trasu pod ním
    await clickMm(page, 2400, 120);
    await expect(page.getByTestId('cable-properties')).toBeVisible();
    await clickMm(page, 2400, 120);
    await expect(page.getByTestId('route-properties')).toBeVisible();
    await page.getByTestId('route-capacity').fill('1');
    await page.getByTestId('route-capacity').press('Enter');
    await expect(page.getByTestId('route-used')).toHaveClass(/error/);
    await openView(page, 'circuits');
    await expect(page.getByTestId('cables-table')).toContainText('Trasa je přeplněná');
    await openView(page, 'plan');

    // zamčený kabel: posun trasy jeho délku nezmění; zpět vrátí kapacitu
    await page.keyboard.press('Control+z');
    await clickMm(page, 600, 150);
    await expect(page.getByTestId('cable-length-power')).toContainText(before);
    await expect(page.getByTestId('cable-length-power')).toContainText('zamčený');
    await page.getByTestId('cable-lock-power').uncheck();
    await page.getByTestId('cable-free-power').check();
    await expect(page.getByTestId('cable-power')).toContainText('volně');
    const direction = page.getByLabel('Vedení kabelu', { exact: true });
    await direction.selectOption('floorConduit');
    await expect(page.getByTestId('cable-length-power')).toContainText('2,2 m');
    await direction.selectOption('ceilingConduit');
    await expect(page.getByTestId('cable-length-power')).toContainText('6,2 m');
  });

  test('stoupačka do druhého podlaží', async ({ page }) => {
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
    await useTool(page, 'Trasa');
    await clickMm(page, 300, 120);
    await clickMm(page, 3700, 120);
    await page.keyboard.press('Enter');
    await useTool(page, 'Stoupačka');
    await clickMm(page, 3700, 120);
    await expect(page.getByText('Stoupačka potřebuje další podlaží.')).toBeVisible();
    await page.getByRole('button', { name: 'Přidat podlaží' }).click();
    await page.getByTestId('floors').getByRole('button').first().click();
    await useTool(page, 'Stoupačka');
    await clickMm(page, 3700, 120);
    await expect(page.getByTestId('plan-stats')).toContainText('Trasy: 2');
    await page.getByTestId('floors').getByRole('button').nth(1).click();
    await expect(page.getByTestId('plan-stats')).toContainText('Trasy: 1');
    // klik na značku stoupačky ukáže její vlastnosti
    await selectMode(page);
    await clickMm(page, 3700, 120);
    await page.getByTestId('route-riser-link').click();
    await expect(page.getByTestId('route-properties')).toContainText(
      'Stoupačka 1. podlaží → 2. podlaží',
    );
  });

  test('trasy mají označení, jdou přejmenovat a kabel jde vést zvolenou trasou', async ({
    page,
  }) => {
    await setup(page);
    await useTool(page, 'Trasa');
    await page.getByTestId('route-tool-height').fill('2300');
    await page.getByTestId('route-tool-height').press('Enter');
    // T1 pod stropem po horní stěně
    await clickMm(page, 300, 120);
    await clickMm(page, 3700, 120);
    await page.keyboard.press('Enter');
    // T2 z levého konce T1 dolů a po spodní stěně (oklika); dokončí ji pravé tlačítko
    await clickMm(page, 300, 120);
    await clickMm(page, 300, 2880);
    await clickMm(page, 3700, 2880);
    const end = await screen(page, 3700, 2880);
    await page.mouse.click(end.x, end.y, { button: 'right' });
    await expect(page.getByTestId('plan-stats')).toContainText('Trasy: 3');
    // prodloužení T1 přes volbu „Navázat na trasu“
    await page.getByTestId('route-tool-target').selectOption({ label: 'T1' });
    await clickMm(page, 3700, 120);
    await clickMm(page, 3700, 1500);
    await page.keyboard.press('Enter');
    await selectMode(page);

    // hrana ukáže označení trasy; přejmenování a souhrn (první klik vybere vodič na trase)
    await clickMm(page, 2400, 120);
    await clickMm(page, 2400, 120);
    await expect(page.getByTestId('route-label')).toHaveValue('T1');
    await expect(page.getByTestId('route-summary')).toContainText('2 úseků');
    await page.getByTestId('route-label').fill('Chodba');
    await page.getByTestId('route-label').press('Enter');
    await expect(page.getByTestId('route-summary')).toContainText('Trasa Chodba');
    // stejné označení jako jiná trasa se odmítne
    await page.getByTestId('route-label').fill('t2');
    await page.getByTestId('route-label').press('Enter');
    await expect(page.getByRole('alert')).toContainText('už existuje');

    // kabel zásuvky: automaticky po Chodbě, ručně přes T2
    await clickMm(page, 600, 150);
    await expect(page.getByTestId('cable-actual-power')).toContainText('Chodba');
    await expect(page.getByTestId('cable-actual-power')).not.toContainText('T2');
    const auto = await page.getByTestId('cable-length-power').textContent();
    await page.getByTestId('cable-via-add-power').selectOption({ label: 'T2' });
    await expect(page.getByTestId('cable-via')).toHaveText(/T2/);
    await expect(page.getByTestId('cable-actual-power')).toContainText('T2');
    await expect(page.getByTestId('cable-length-power')).not.toHaveText(auto!);
    if (process.env['ZZ_SHOT3']) await page.screenshot({ path: process.env['ZZ_SHOT3'] });

    // tabulka kabelů ukazuje trasy po cestě
    await openView(page, 'circuits');
    await expect(page.getByTestId('cables-table')).toContainText('T2');
    await openView(page, 'plan');

    // zpět na automatické vedení
    await clickMm(page, 600, 150);
    await page.getByTestId('cable-via-reset-power').click();
    await expect(page.getByTestId('cable-via')).toHaveCount(0);
    await expect(page.getByTestId('cable-length-power')).toHaveText(auto!);
  });
});

test('chybějící trasu lze začít kreslit přímo z kabelové tabulky', async ({ page }) => {
  await setup(page);
  await openView(page, 'circuits');
  await expect(page.getByTestId('catalog-panel')).not.toBeVisible();
  await page.getByRole('button', { name: 'Nakreslit trasu' }).first().click();
  await expect(page.getByTestId('route-tool-height')).toBeVisible();
  await expect(page.getByTestId('editor')).toBeVisible();
});

test('3D zobrazí rozvaděč bez výšky a po jejím nastavení přepočítá přívod', async ({ page }) => {
  await setup(page);
  await clickMm(page, 1600, 150);
  await page.getByTestId('cable-free-power').check();
  await page.getByLabel('Vedení kabelu', { exact: true }).selectOption('floorConduit');
  const length = page.getByTestId('cable-length-power');
  await expect(length).toContainText('3,7 m');
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const pin = page.getByTestId('cabinet-pin');
  await expect(pin).toContainText('?');
  // bílý popisek zůstane pod myší čitelný
  await pin.hover();
  await expect(pin).toHaveCSS('background-color', 'rgb(0, 120, 109)');
  await pin.click();
  await page.getByLabel('Výška středu rozvaděče').fill('1400');
  await page.getByText('Uložit výšku').click();
  await expect(pin).not.toContainText('?');
  await page.getByRole('region', { name: '3D náhled stavby' }).getByText('Zavřít').click();
  await expect(length).toContainText('5,1 m');
});

test('3D skladba kontroluje hloubku a přepočítá délku kabelu', async ({ page }) => {
  await setup(page);
  await clickMm(page, 600, 150);
  await page.getByTestId('cable-free-power').check();
  await page.getByLabel('Vedení kabelu', { exact: true }).selectOption('floorConduit');
  const length = page.getByTestId('cable-length-power');
  await expect(length).toContainText('2,2 m');
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const dialog = page.getByRole('region', { name: '3D náhled stavby' });
  await dialog.getByText(/Skladba podlahy a stropu/).click();
  await dialog.getByLabel(/Hloubka osy kabelu/).fill('80');
  const save = dialog.getByText('Uložit skladbu');
  await save.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.getByLabel('Tloušťka skladby (mm)').first().fill('150');
  await save.click();
  await expect(dialog.getByText(/Kabel pod podlahou 80 mm/)).toBeVisible();
  await dialog.getByText('Zavřít').click();
  await expect(length).toContainText('2,4 m');
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 3');
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await expect(dialog.getByText(/Kabel pod podlahou 80 mm/)).toBeVisible();
});

test('3D skladba stropu přijímá numerickou klávesnici a desetinnou čárku', async ({ page }) => {
  await newProject(page);
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const summary = page.getByText(/Skladba podlahy a stropu/);
  await summary.click();
  const thickness = page.getByLabel('Tloušťka skladby (mm)').last();
  await thickness.click();
  for (const key of ['Numpad2', 'Numpad8', 'Numpad0']) await thickness.press(key);
  await expect(thickness).toHaveValue('280');
  const depth = page.getByLabel(/Výška osy kabelu nad stropem/);
  await depth.click();
  await depth.pressSequentially('290');
  await depth.press('NumpadEnter');
  await expect(page.getByRole('alert')).toContainText('Strop');
  await expect(thickness).toBeFocused();
  await thickness.pressSequentially('310,5');
  await thickness.press('NumpadEnter');
  await summary.click();
  await expect(thickness).toHaveValue('310,5');
  await expect(depth).toHaveValue('290');
});

test('chráničky v pohledu na stěnu sledují vypočtený kabel a přesouvají řez', async ({ page }) => {
  await setup(page);
  await clickMm(page, 600, 150);
  await page.getByTestId('cable-free-power').check();
  await page.getByLabel('Vedení kabelu', { exact: true }).selectOption('floorConduit');
  await useTool(page, 'Stěna');
  await clickMm(page, 2500, 0);
  await page.getByTestId('wall-detail-open').click();
  await expect(page.getByTestId('brick-cable').first()).toBeAttached();
  await page.getByTestId('wall-view-section').click();
  const d = page.getByRole('dialog', { name: 'Pohled na stěnu' });
  const parts = d.getByTestId('wall-sleeve');
  await expect(parts).toHaveCount(2);
  await expect(d.locator('.wall-sleeves summary')).toContainText('300 mm');
  await expect(parts.first()).toHaveAttribute('stroke', '#8835c5');
  await d.getByText(/Navržené chráničky na tomto líci/).click();
  await d.getByTestId('sleeve-jump').first().click();
  await expect(d.getByRole('slider')).toHaveValue('600');
  await d.getByLabel('Chráničky', { exact: true }).uncheck();
  await expect(parts).toHaveCount(0);
});

test('rozpočet ocení dvě svislé drážky bez vedení v podlaze', async ({ page }) => {
  await setup(page);
  await clickMm(page, 600, 150);
  await page.getByTestId('cable-free-power').check();
  await page.getByLabel('Vedení kabelu', { exact: true }).selectOption('floorConduit');
  await openBudget(page);
  const rate = page.getByRole('textbox', { name: 'Drážkování zdiva – svislé' });
  await expect(page.getByRole('row').filter({ has: rate })).toContainText('0,6 m');
  await expect(page.getByText('Drážkování zdiva – vodorovné')).toHaveCount(0);
  await rate.fill('200');
  await rate.press('Enter');
  await expect(page.getByTestId('work-summary')).toContainText('120,00');
  await leaveHome(page);
  await openBudget(page);
  await expect(rate).toHaveValue('200');
});

test('výška zásuvky přijímá numerické klávesy i s otevřeným připojením', async ({ page }) => {
  await setup(page);
  await clickMm(page, 600, 150);
  const input = page.getByTestId('device-height');
  await page.getByTestId('device-connect').click();
  await expect(page.getByTestId('connect-popover')).toBeVisible();
  await input.click();
  for (const key of ['Numpad6', 'Numpad0', 'Numpad0', 'NumpadEnter']) await input.press(key);
  await expect(input).toHaveValue('600');
  await input.blur();
  await input.click();
  await input.pressSequentially('450');
  await input.press('Tab');
  await expect(input).toHaveValue('450');
  await clickMm(page, 1600, 150);
  await clickMm(page, 600, 150);
  await expect(input).toHaveValue('450');
});
