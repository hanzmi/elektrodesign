import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { type Page, expect, test } from '@playwright/test';
import { clickMm, newProject, ribbonTab, screen } from './helpers';

/** Velký projekt se přepočítává ve Web Workeru (#92): 2 podlaží po 101 prvcích, 200 kabelů. */
let house: Buffer;
// eslint-disable-next-line no-empty-pattern
test.beforeAll(({}, testInfo) => {
  const file = testInfo.outputPath('dum.edc');
  execFileSync(process.execPath, ['--import', 'tsx', 'tools/perf/house-file.ts', 'dum', file], {
    cwd: '../..',
  });
  house = readFileSync(file);
});

async function openHouse(page: Page) {
  await newProject(page);
  await page.getByTestId('open-input').setInputFiles({
    name: 'velky.edc',
    mimeType: 'application/zip',
    buffer: house,
  });
  await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 101');
}
const settled = (page: Page) =>
  expect(page.getByTestId('findings-toggle')).toHaveAttribute('aria-busy', 'false');

test('kontroly velkého projektu z workeru odpovídají tabulce, změně i vrácení', async ({
  page,
}) => {
  const workers: string[] = [];
  page.on('worker', (w) => workers.push(w.url()));
  await openHouse(page);
  await settled(page);
  expect(workers.some((u) => u.includes('analysis.worker'))).toBe(true);
  await page.getByTestId('findings-toggle').click();
  const reserves = page.getByTestId('findings-panel').getByText('Kabely bez zadaných rezerv');
  await expect(reserves).toContainText('(200)');
  await page.getByTestId('view-cables').click();
  await expect(page.locator('[data-testid="cables-table"] tbody tr')).toHaveCount(200);

  // smazání prvku přepočítá kontroly a krok zpět je vrátí
  await page.getByTestId('view-plan').click();
  await page.keyboard.press('Escape');
  await page.getByTestId('findings-toggle').click();
  const at = await screen(page, 4697, 631);
  await page.mouse.move(at.x, at.y);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -200);
  await clickMm(page, 4697, 631);
  await expect(page.getByTestId('device-connect')).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 100');
  await page.getByTestId('findings-toggle').click();
  await expect(reserves).toContainText('(199)');
  await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(reserves).toContainText('(200)');
});

test('návrh tras velkého projektu jde zrušit, použít a vrátit jedním krokem', async ({ page }) => {
  await openHouse(page);
  await settled(page);
  await ribbonTab(page, 'Elektro');
  await page.getByTestId('auto-route-open').click();
  await page.getByTestId('auto-route-propose').click();
  await page.getByTestId('auto-route-cancel').click();
  await expect(page.getByTestId('auto-route-computing')).toHaveCount(0);
  await expect(page.getByTestId('auto-route-propose')).toBeVisible();
  await expect(page.getByTestId('auto-route-summary')).toHaveCount(0);

  await page.getByTestId('auto-route-propose').click();
  await expect(page.getByTestId('auto-route-summary')).toBeVisible({ timeout: 30_000 });
  const stats = await page.getByTestId('plan-stats').textContent();
  await page.getByTestId('auto-route-apply').click();
  await expect(page.getByTestId('plan-stats')).not.toHaveText(stats!);
  await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(page.getByTestId('plan-stats')).toHaveText(stats!);
  await settled(page);
});

test('bez workeru se kontroly spočítají v hlavním vlákně', async ({ page }) => {
  await page.route(/analysis\.worker-/, (route) => route.abort());
  await openHouse(page);
  await settled(page);
  await expect(page.locator('.findings-count')).toHaveText(/^[1-9]\d*$/);
});

test('nedostupný soubor rozpočtu ukáže chybu a editor běží dál', async ({ page }) => {
  await page.route(/\/assets\/RoomBudget-[^/]+\.js$/, (route) => route.abort());
  await newProject(page);
  await page.getByRole('button', { name: 'Celkový soupis' }).click();
  await expect(page.getByRole('alert')).toContainText('nepodařilo načíst');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('plan-stats')).toBeVisible();
});
