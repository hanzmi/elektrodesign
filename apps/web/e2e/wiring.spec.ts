import { readFile } from 'node:fs/promises';
import { type Page, expect, test } from '@playwright/test';
import { loadEdc } from '@ed/io';
import {
  clickMm,
  drawTwoRooms,
  leaveHome,
  newProject,
  openView,
  pickItem,
  ribbonTab,
  selectMode,
  toggleProposal,
} from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env['SHOT'])
    await page.screenshot({ path: `${process.env['SHOT']}/zap-${name}.png` });
};

/** Dvě místnosti bez dveří: rozvaděč a zásuvka vpravo, druhá zásuvka vlevo. */
async function setup(page: Page) {
  await newProject(page);
  await drawTwoRooms(page);
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 5000, 200);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 3000, 200);
  await clickMm(page, 1000, 200);
  await selectMode(page);
  await toggleProposal(page);
  await page.getByTestId('proposal-apply').click();
}

const save = async (page: Page) => {
  const saved = page.waitForEvent('download');
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Uložit .edc' }).click();
  const { project } = loadEdc(await readFile((await (await saved).path())!));
  await leaveHome(page);
  return project;
};
const undo = (page: Page) => page.getByRole('button', { name: 'Zpět', exact: true });

test('návrh tras: rozsah, změna délek, zahození nic nezmění, přijetí je jeden krok zpět', async ({
  page,
}) => {
  await setup(page);
  // akce pro kreslení a návrh tras v pohledech zapojení
  for (const view of ['topology', 'knx']) {
    await openView(page, view);
    for (const step of ['auto-route-open', 'view-draw-route'])
      await expect(page.getByTestId(step)).toBeVisible();
  }
  const before = await save(page);

  await openView(page, 'topology');
  await page.getByTestId('auto-route-open').click();
  await expect(page.getByTestId('auto-route-scope')).toContainText('prvků 2');
  await page.getByTestId('auto-route-propose').click();
  await expect(page.getByTestId('auto-route-length')).toContainText(/0,0 → [\d,]+ m \(\+/);
  await page.getByTestId('auto-route-affected').click();
  await expect(page.getByTestId('auto-route-affected')).toHaveText('Dotčené kabely: 2');
  await shot(page, 'navrh');
  await page.getByTestId('auto-route-discard').click();
  await expect(page.getByTestId('auto-route-length')).toHaveCount(0);
  const { routes, routeEdges, cables, connections } = await save(page);
  expect({ routes, routeEdges, cables, connections }).toEqual({
    routes: before.routes,
    routeEdges: before.routeEdges,
    cables: before.cables,
    connections: before.connections,
  });

  if (!(await page.getByTestId('auto-route-panel').isVisible()))
    await page.getByTestId('auto-route-open').click();
  await page.getByTestId('auto-route-propose').click();
  await page.getByTestId('auto-route-apply').click();
  await expect(page.getByTestId('plan-stats')).toContainText(/Trasy: [1-9]/);
  await undo(page).click();
  await expect(page.getByTestId('plan-stats')).not.toContainText(/Trasy: [1-9]/);
});

test('překážka řekne důvod a vede na místo konfliktu', async ({ page }) => {
  await setup(page);
  await ribbonTab(page, 'Elektro');
  await page.getByTestId('auto-route-open').click();
  await page.getByTestId('auto-route-settings').click();
  await page.getByTestId('auto-route-walls').uncheck();
  await page.getByTestId('auto-route-propose').click();
  const blocked = page.getByTestId('auto-route-warnings').locator('[data-code=noPath]');
  await expect(blocked).toContainText('Prostup stěnou je v nastavení zakázaný');
  await blocked.getByTestId('auto-route-place').first().click();
  await expect(page.getByTestId('properties')).toContainText('Zásuvka');
  await expect(page.getByTestId('auto-route-panel')).toBeVisible();
  await shot(page, 'prekazka');
});

test('ze zásuvky na kabel, průběh ve výkresu, úprava a zpět na stejný filtr', async ({ page }) => {
  await setup(page);
  await ribbonTab(page, 'Elektro');
  await page.getByTestId('auto-route-open').click();
  await page.getByTestId('auto-route-propose').click();
  await page.getByTestId('auto-route-apply').click();
  await page.getByTestId('auto-route-open').click();
  await selectMode(page);
  await clickMm(page, 3000, 200);
  await page.getByTestId('related-cables').click();
  const target = page.locator('[data-testid="cable-row"][data-shown]');
  await expect(target).toHaveCount(1);

  await page.getByTestId('cables-filter-path').selectOption({ label: 'po trase' });
  await page.getByTestId('cables-filter-circuit').selectOption({ index: 1 });
  const rows = page.getByTestId('cable-row');
  const count = await rows.count();
  await target.getByTestId('cable-detail').click();
  const facts = page.getByTestId('cable-facts');
  for (const fact of ['ends', 'circuit', 'protection', 'type', 'section', 'length', 'drop'])
    await expect(facts.locator(`[data-fact=${fact}]`)).toBeVisible();
  await expect(facts.locator('[data-fact=section]')).toContainText('2,5 mm²');
  await expect(page.getByTestId('cable-parts').getByRole('listitem').first()).toContainText(' m');
  await shot(page, 'kabel');

  await target.getByTestId('cable-show').click();
  await expect(page.getByTestId('cable-properties')).toBeVisible();
  await shot(page, 've-vykresu');
  await page.getByTestId('cable-lock-power').check();
  await page.getByTestId('back-to-view').click();
  // filtr obvodu zůstal; zamčený kabel už není „po trase“, ostatní ano
  await expect(page.getByTestId('cables-filter-circuit')).not.toHaveValue('');
  await expect(page.getByTestId('cables-filter-path')).toHaveValue('named');
  await expect(rows).toHaveCount(count - 1);
  await page.getByTestId('cables-filter-path').selectOption('locked');
  await expect(rows).toHaveCount(1);
  await expect(page.getByTestId('back-to-view')).toHaveCount(0);
});

test('obvody: z tabulky na kabely, do výkresu a do rozvaděče', async ({ page }) => {
  await setup(page);
  await openView(page, 'circuits');
  const row = page.getByTestId('circuit-row').first();
  const circuit = await row.getByRole('cell').first().innerText();
  await shot(page, 'obvody');
  await row.getByTestId('circuit-cables').click();
  await expect(page.getByTestId('cables-filter-circuit')).toHaveValue(circuit);
  await expect(page.getByTestId('cables-table')).toBeInViewport();
  // kabel bez trasy je označený slovem a vede na kreslení
  await expect(page.getByTestId('cable-row').first()).toContainText('chybí trasa');

  await openView(page, 'circuits');
  await row.getByTestId('circuit-plan').click();
  await page.getByTestId('back-to-view').click();
  await expect(page.locator('[data-testid="circuit-row"][data-shown]')).toHaveCount(1);
  await row.getByTestId('circuit-panel').click();
  await expect(page.getByTestId('area-panels')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('circuit-row').first()).toHaveClass(/selected/);
});
