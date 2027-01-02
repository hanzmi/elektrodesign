import { type Page, expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  useTool,
  newProject,
  pickItem,
  ribbonTab,
  selectMode,
  toggleProposal,
  openView,
  screen,
} from './helpers';

/** Místnost 4 × 3 m: rozvaděč a tři zásuvky zapojené návrhem. */
async function setup(page: Page, wired = true) {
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
  await clickMm(page, 2000, 2800);
  await selectMode(page);
  if (!wired) return;
  await toggleProposal(page);
  await page.getByTestId('proposal-apply').click();
}

async function openPanel(page: Page) {
  await ribbonTab(page, 'Elektro');
  await page.getByTestId('auto-route-open').click();
  await expect(page.getByTestId('auto-route-panel')).toBeVisible();
  await page.getByTestId('auto-route-settings').click();
}

const total = (page: Page) => page.getByTestId('auto-route-total');

test.describe('automatický návrh kabelových tras', () => {
  test('návrh s náhledem, zahození, použití, materiál, rezerva a vrácení zpět', async ({
    page,
  }) => {
    await setup(page);
    await openPanel(page);
    await expect(page.getByTestId('auto-route-offset')).toHaveValue('200');
    await expect(page.getByTestId('auto-route-disclaimer')).toContainText('nenahrazuje');

    // náhled do modelu nezapisuje
    await page.getByTestId('auto-route-propose').click();
    await expect(page.getByTestId('auto-route-summary')).toContainText('Koridory: 3');
    await expect(
      page.getByTestId('auto-route-warnings').locator('[data-code=floorBuildUpUnknown]'),
    ).toBeVisible();
    await expect(page.getByTestId('plan-stats')).not.toContainText(/Trasy: [1-9]/);
    if (process.env['ZZ_SHOT']) await page.screenshot({ path: `${process.env['ZZ_SHOT']}-a.png` });
    await page.getByTestId('auto-route-discard').click();
    await expect(page.getByTestId('auto-route-propose')).toBeVisible();

    await page.getByTestId('auto-route-propose').click();
    const planned = await total(page).textContent();
    // Tři ramena T místo objížďky kolem tří stěn (dříve 7,8 m vedení a 9,7 m kabelu).
    await expect(total(page).locator('th').nth(1)).toHaveText('5,8');
    await expect(total(page).locator('th').nth(2)).toHaveText('12,1');
    await page.getByTestId('auto-route-apply').click();
    await expect(page.getByTestId('plan-stats')).toContainText(/Trasy: [1-9]/);
    await expect(total(page)).toHaveText(planned!);
    await expect(page.getByTestId('auto-route-circuit').first()).not.toContainText('—');
    await expect(page.getByTestId('auto-route-types')).toContainText('CYKY-J 3×2,5');
    if (process.env['ZZ_SHOT']) await page.screenshot({ path: `${process.env['ZZ_SHOT']}-b.png` });

    await expect(page.getByTestId('auto-route-heightUnknown')).toBeVisible();

    // rezerva v procentech zvětší kabel, ne trasu
    const cells = () => total(page).locator('th').allTextContents();
    const before = await cells();
    await page.getByTestId('auto-route-reserve').fill('20');
    await page.getByTestId('auto-route-reserve').press('Enter');
    await expect.poll(async () => (await cells())[2]).not.toBe(before[2]);
    expect((await cells())[1]).toBe(before[1]);

    // použití návrhu i rezerva jsou po jednom kroku zpět
    const undo = page.getByRole('button', { name: 'Zpět', exact: true });
    await undo.click();
    await undo.click();
    await expect(page.getByTestId('plan-stats')).not.toContainText(/Trasy: [1-9]/);
  });

  test('změna nastavení návrh přepočítá, obvod jde skrýt, zamčený úsek zůstane', async ({
    page,
  }) => {
    await setup(page);
    await openPanel(page);
    await page.getByTestId('auto-route-propose').click();
    const first = await total(page).textContent();
    await page.getByTestId('auto-route-offset').fill('600');
    await page.getByTestId('auto-route-offset').press('Enter');
    await expect(page.getByTestId('auto-route-summary')).toBeVisible();
    await expect(total(page)).not.toHaveText(first!);
    await page.getByTestId('auto-route-apply').click();

    const box = page.getByTestId('auto-route-circuit').first().getByRole('checkbox');
    await box.uncheck();
    await expect(box).not.toBeChecked();
    await box.check();

    // úsek 600 mm od líce horní stěny vybrat a zamknout
    await page.getByTestId('auto-route-open').click();
    await ribbonTab(page, 'Zobrazení');
    await page.getByTestId('layer-off').click();
    await clickMm(page, 2400, 700);
    await expect(page.getByTestId('route-properties')).toBeVisible();
    await page.getByTestId('route-lock').check();
    await openPanel(page);
    await page.getByTestId('auto-route-propose').click();
    await expect(page.getByTestId('auto-route-summary')).toContainText('ponechané 1');
  });

  test('nezapojené zásuvky návrh připojí a do prázdného rozvaděče doplní jistič', async ({
    page,
  }) => {
    await setup(page, false);
    await openPanel(page);
    await page.getByTestId('auto-route-propose').click();
    await expect(page.getByTestId('auto-route-connected')).toContainText(
      'Nově připojené prvky: 3. Do rozvaděče přibude: FA',
    );
    await expect(page.getByTestId('auto-route-circuit')).toHaveCount(1);
    if (process.env['ZZ_SHOT']) await page.screenshot({ path: `${process.env['ZZ_SHOT']}-c.png` });
    await page.getByTestId('auto-route-apply').click();
    await expect(page.getByTestId('plan-stats')).toContainText(/Trasy: [1-9]/);
    await openView(page, 'circuits');
    await expect(page.getByTestId('cable-row')).toHaveCount(3);
    await expect(page.getByTestId('cables-table')).not.toContainText('Kabel nemá trasu');

    // připojení, jistič i trasy jsou jeden krok zpět
    await page.getByRole('button', { name: 'Zpět', exact: true }).click();
    await expect(page.getByTestId('cable-row')).toHaveCount(0);
  });

  test('vedení stropem se bere z nastavení prvku, panel se na něj neptá', async ({ page }) => {
    await setup(page, false);
    await clickMm(page, 600, 200);
    const entry = page.getByTestId('section-advanced').locator('.entry-field select');
    await entry.selectOption('ceilingConduit');
    await openPanel(page);
    await expect(page.getByTestId('auto-route-laying')).toHaveCount(0);
    await page.getByTestId('auto-route-propose').click();
    await page.getByTestId('auto-route-apply').click();
    await expect(page.getByTestId('plan-stats')).toContainText(/Trasy: [1-9]/);
    await page.getByTestId('auto-route-open').click();
    await expect(entry).toHaveValue('ceilingConduit');
  });

  test('svítidlo a vypínač: jedno tlačítko je připojí a povede k nim kabel', async ({ page }) => {
    await setup(page, false);
    await pickItem(page, 'GEN-SP-1');
    await clickMm(page, 3700, 1500);
    await pickItem(page, 'GEN-SV-STROP');
    await clickMm(page, 2600, 1500);
    await selectMode(page);
    await openPanel(page);
    await page.getByTestId('auto-route-propose').click();
    await expect(page.getByTestId('auto-route-connected')).toContainText('prvky: 5.');
    await expect(page.getByTestId('auto-route-circuit')).toHaveCount(2);
    if (process.env['ZZ_SHOT']) await page.screenshot({ path: `${process.env['ZZ_SHOT']}-e.png` });
    await page.getByTestId('auto-route-apply').click();
    await openView(page, 'circuits');
    await expect(page.getByTestId('cable-row')).toHaveCount(5);
    await expect(page.getByTestId('cables-table')).not.toContainText('Kabel nemá trasu');
  });

  test('ručně vedený kabel návrh ohlásí a tlačítkem ho vrátí do koridorů', async ({ page }) => {
    await setup(page);
    await clickMm(page, 600, 200);
    const free = page.getByTestId('cable-free-power');
    await free.check();
    await openPanel(page);
    await page.getByTestId('auto-route-propose').click();
    const warning = page.getByTestId('auto-route-warnings').locator('[data-code=drawnCables]');
    await expect(warning).toContainText('mimo koridory: 1');
    if (process.env['ZZ_SHOT']) await page.screenshot({ path: `${process.env['ZZ_SHOT']}-f.png` });
    await page.getByTestId('auto-route-take-drawn').click();
    await expect(warning).toHaveCount(0);
    await expect(page.getByTestId('auto-route-take-drawn')).toHaveCount(0);
    await page.getByTestId('auto-route-apply').click();
    await openView(page, 'circuits');
    await expect(page.getByTestId('cables-table')).not.toContainText('volně');
  });

  test('bez prvků návrh nejde spustit', async ({ page }) => {
    await newProject(page);
    await openPanel(page);
    await expect(page.getByTestId('auto-route-propose')).toBeDisabled();
    await expect(page.getByTestId('auto-route-panel')).toContainText(
      'není žádný napájený prvek, účastník KNX ani datová zásuvka',
    );
  });
});

test('samostatná linie KNX propojí tlačítko a PIR z návrhu tras', async ({ page }) => {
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
  await clickMm(page, 2100, 1800);
  await selectMode(page);
  await openPanel(page);
  await page.getByTestId('auto-route-propose').click();
  await expect(page.getByTestId('auto-route-circuit')).toContainText('KNX 1.1');
  await expect(page.getByTestId('auto-route-types')).toContainText('EIB-YStY');
  await page.getByTestId('auto-route-apply').click();
  await openView(page, 'knx');
  await expect(page.getByTestId('knx-line')).toContainText('Linie 1.1');
  await expect(page.getByTestId('knx-line')).toContainText('KNX tlačítko');
  await expect(page.getByTestId('knx-line')).toContainText('KNX detektor');
});

test('hromadné smazání přeskočí zamčenou trasu a Zpět vrátí ostatní', async ({ page }) => {
  await setup(page);
  for (const y of [700, 1800]) {
    await useTool(page, 'Trasa');
    await clickMm(page, 300, y);
    await clickMm(page, 3700, y);
    await page.keyboard.press('Enter');
    await selectMode(page);
  }
  await expect(page.getByTestId('plan-stats')).toContainText('Trasy: 2');
  await ribbonTab(page, 'Zobrazení');
  await page.getByTestId('layer-off').click();
  await clickMm(page, 2400, 700);
  await page.getByLabel(/Zamknout celou trasu/).check();
  await openPanel(page);
  const reset = page.getByRole('button', { name: /Smazat všechny odemčené trasy/ });
  const before = await total(page).textContent();
  page.once('dialog', (d) => d.accept());
  await reset.click();
  await expect(reset).toBeDisabled();
  await expect(page.getByTestId('plan-stats')).toContainText(/Trasy: [1-9]/);
  await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(reset).toBeEnabled();
  await expect(total(page)).toHaveText(before!);
});

test('po posunutí prvku ohlásí neplatnou trasu a nabídne nový návrh i novou cestu zamčeného kabelu', async ({
  page,
}) => {
  await setup(page);
  await openPanel(page);
  await page.getByTestId('auto-route-propose').click();
  await page.getByTestId('auto-route-apply').click();
  await expect(page.getByTestId('plan-stats')).toContainText(/Trasy: [1-9]/);
  await ribbonTab(page, 'Elektro');
  await page.getByTestId('auto-route-open').click();
  await expect(page.getByTestId('auto-route-panel')).toHaveCount(0);
  await selectMode(page);

  const drag = async (from: [number, number], to: [number, number]) => {
    const a = await screen(page, ...from);
    const b = await screen(page, ...to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await page.mouse.up();
  };
  const panel = page.getByTestId('findings-panel');
  const stale = panel.locator('[data-code=routeUnused]');
  await page.getByTestId('findings-toggle').click();
  await expect(panel).toBeVisible();
  await expect(stale).toHaveCount(0);
  await expect(page.getByTestId('findings-reroute')).toHaveCount(0);
  await page.getByTestId('findings-close').click();

  await clickMm(page, 600, 170);
  await page.getByTestId('cable-lock-power').check();
  await drag([600, 170], [2300, 170]);
  await expect(page.getByTestId('cable-power')).toContainText('po zamčení kabelu posunuly');
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] });
  await page.getByTestId('cable-refreeze').click();
  await expect(page.getByTestId('cable-refreeze')).toHaveCount(0);
  await expect(page.getByTestId('cable-lock-power')).toBeChecked();
  await page.getByTestId('cable-lock-power').uncheck();

  await page.getByTestId('findings-toggle').click();
  await expect(stale).toContainText('už nevede žádný kabel');
  if (process.env['SHOT2']) await page.screenshot({ path: process.env['SHOT2'] });
  await page.getByTestId('findings-reroute').click();
  await expect(page.getByTestId('auto-route-panel')).toBeVisible();
  await page.getByTestId('auto-route-propose').click();
  await page.getByTestId('auto-route-apply').click();
  await expect(page.getByTestId('auto-route-apply')).toHaveCount(0);
  await page.getByTestId('findings-toggle').click();
  await expect(panel).toBeVisible();
  await expect(stale).toHaveCount(0);
});
