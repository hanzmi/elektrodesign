import { readFileSync } from 'node:fs';
import { type Page, expect, test } from '@playwright/test';

async function openPlot(page: Page) {
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles({
    name: 'Dum.edc',
    mimeType: 'application/zip',
    buffer: readFileSync('../../fixtures/twin/house.edc'),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A1');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-plot').click();
  return page.getByTestId('plot-map');
}
/** Klik do situace v podílu její šířky a výšky. */
async function at(page: Page, x: number, y: number) {
  const map = page.getByTestId('plot-map');
  const b = (await map.boundingBox())!;
  await map.click({ position: { x: b.width * x, y: b.height * y } });
}
const fill = async (page: Page, id: string, v: number) => {
  const f = page.getByTestId(id);
  await f.fill(String(v));
  await f.press('Enter');
};

test('pozemek: sklon trasy, plocha s výřezem domu, terén, sousední stavba a zpět', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await openPlot(page);
  await page.getByTestId('plot-tool-boundary').click();
  for (const [x, y] of [
    [0.1, 0.1],
    [0.9, 0.1],
    [0.9, 0.9],
    [0.1, 0.9],
  ] as const)
    await at(page, x, y);
  await page.getByTestId('plot-finish').click();
  await expect(page.getByTestId('plot-boundary')).toContainText('m²');

  // bez výšky se bod nezaloží
  await page.getByTestId('plot-tool-profiles').click();
  await at(page, 0.3, 0.85);
  await expect(page.getByRole('alert')).toContainText('Nejdřív zadejte výšku');
  await fill(page, 'plot-height', -500);
  await at(page, 0.3, 0.85);
  await at(page, 0.5, 0.85);
  await page.keyboard.press('Enter');
  for (const [id, v] of [
    ['plot-x-0', 0],
    ['plot-y-0', 12000],
    ['plot-x-1', 10000],
    ['plot-y-1', 12000],
    ['plot-zMm-1', 0],
  ] as const)
    await fill(page, id, v);
  await expect(page.getByTestId('plot-profiles')).toContainText('10 m · 5 %');
  await fill(page, 'plot-zMm-1', -1000);
  await expect(page.getByTestId('plot-profiles')).toContainText('10 m · -5 %');

  // body terénu kolem domu
  await page.getByTestId('plot-tool-points').click();
  for (const [x, y, z] of [
    [0.12, 0.12, -300],
    [0.88, 0.12, -300],
    [0.88, 0.88, -900],
    [0.12, 0.88, -900],
  ] as const) {
    await fill(page, 'plot-height', z);
    await at(page, x, y);
  }
  await page.getByTestId('plot-tool-areas').click();
  await page.getByTestId('plot-area-kind').selectOption('lawn');
  for (const [x, y] of [
    [0.2, 0.2],
    [0.8, 0.2],
    [0.8, 0.8],
    [0.2, 0.8],
  ] as const)
    await at(page, x, y);
  await page.getByTestId('plot-finish').click();
  await expect(page.getByTestId('plot-areas')).toContainText('Trávník 1');
  await expect(page.getByTestId('plot-areas').locator('td').nth(2)).toContainText('m²');

  await page.getByTestId('plot-tool-objects').click();
  for (const [x, y] of [
    [0.02, 0.3],
    [0.08, 0.3],
    [0.08, 0.6],
    [0.02, 0.6],
  ] as const)
    await at(page, x, y);
  await page.getByTestId('plot-finish').click();
  await expect(page.getByTestId('plot-warnings')).toContainText('zadejte patu');
  await page.screenshot({ path: '/tmp/shots/plot.png' });
  await page.getByTestId('plot-tool-select').click();
  await at(page, 0.05, 0.45);
  await expect(page.getByTestId('plot-form')).toContainText('Sousední stavba 1');
  await page.getByTestId('plot-remove').click();
  await expect(page.getByTestId('plot-form')).toHaveCount(0);
  await page.keyboard.press('Control+z');

  // okolí ve vizualizaci
  await page.getByTestId('plan-plan').click();
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await page.getByTestId('space-view-visual').click();
  await expect(page.getByTestId('visual-viewport')).toHaveAttribute('data-backend', 'webgl', {
    timeout: 20_000,
  });
  const triangles = async () =>
    JSON.parse((await page.getByTestId('visual-stats').getAttribute('data-stats'))!).triangles;
  await expect(page.getByTestId('visual-stats')).toBeAttached();
  const all = await triangles();
  await page.getByTestId('visual-viewport').screenshot({ path: '/tmp/shots/around.png' });
  await page.getByTestId('visual-around').uncheck();
  await expect.poll(triangles).toBeLessThan(all);
});

test('pozemek na úzké obrazovce nemá vodorovný posuv', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openPlot(page);
  await expect(page.getByTestId('plot-page')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.screenshot({ path: '/tmp/shots/plot-360.png' });
});
