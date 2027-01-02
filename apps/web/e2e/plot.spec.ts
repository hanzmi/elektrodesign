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

/** Dlaždice s okrajem, na snímku je vidět natočení i spáry. */
const TILE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><path d="M0 0h256v256H0z" fill="#dfe9d5" stroke="#789"/><path d="M128 0v256" stroke="#fff" stroke-width="20"/></svg>';
test('pozemek ze souřadnic: výměra, mapa pod ním, posun domu a zpět', async ({ page }) => {
  const asked: string[] = [];
  let referer: string | undefined;
  for (const host of ['https://tile.openstreetmap.org/**', 'https://ags.cuzk.gov.cz/**'])
    await page.route(host, async (route) => {
      asked.push(route.request().url());
      if (host.includes('openstreetmap'))
        referer ??= (await route.request().allHeaders())['referer'];
      await route.fulfill({ contentType: 'image/svg+xml', body: TILE });
    });
  await openPlot(page);
  await page.getByTestId('plot-survey-open').click();
  const text = page.getByTestId('plot-survey-text');
  const status = page.getByTestId('plot-survey-status');
  await text.fill('1 743120,00 1043210,00\n2 743085,00 1043210,00\nx 12 13');
  await expect(status).toContainText('Řádkům 3 nerozumím');
  await expect(page.getByTestId('plot-survey-draw')).toBeDisabled();
  // smyšlený obdélník 35 × 30 m
  await text.fill(
    'bod Y X\n1 743120,00 1043210,00\n2 743085,00 1043210,00\n3 743085,00 1043240,00\n4 743120,00 1043240,00',
  );
  await expect(status).toContainText('Přečteno 4 bodů (S-JTSK)');
  await expect(status).toContainText(/1.050 m²/);
  await page.getByTestId('plot-survey-draw').click();
  await expect(page.getByTestId('plot-boundary')).toContainText(/1.050/);
  // bez výběru mapy se nikam nic neposílá
  expect(asked).toEqual([]);

  const base = page.getByTestId('plot-base-select');
  await base.selectOption('osm');
  await expect(page.getByTestId('plot-base').locator('img').first()).toBeAttached();
  await expect(page.getByTestId('plot-base-source')).toContainText('OpenStreetMap');
  await expect.poll(() => referer).toMatch(/^http:\/\/[^/]+\/$/);
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] });
  await base.selectOption('photo');
  await expect(page.getByTestId('plot-base-source')).toContainText('ČÚZK');
  await expect.poll(() => asked.some((u) => u.includes('ORTOFOTO_WM'))).toBe(true);

  // tažení domu: dům se na obrazovce posune, hranice zůstane
  const house = page.getByTestId('plot-house');
  const line = page.locator('[data-plot-list="boundary"]');
  await page.getByTestId('plot-tool-house').click();
  const [h, b] = [(await house.boundingBox())!, (await line.boundingBox())!];
  const middle = { x: h.x + h.width / 2, y: h.y + h.height / 2 };
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x + 40, middle.y + 15, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await house.boundingBox())!.x - h.x).toBeGreaterThan(38);
  const after = (await line.boundingBox())!;
  expect(Math.abs(after.x - b.x)).toBeLessThan(1.5);
  expect(Math.abs(after.y - b.y)).toBeLessThan(1.5);
  // souřadnice hranice se posunem domu nezměnily
  await expect(text).toHaveValue(/1 743120\.00 1043210\.00/);

  await fill(page, 'plot-azimuth', 30);
  await expect(text).toHaveValue(/1 743120\.00 1043210\.00/);
  await page.getByTestId('plot-azimuth-share').click();
  await expect(page.getByTestId('plot-azimuth-share')).toHaveCount(0);
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(page.getByTestId('plot-boundary')).toHaveCount(0);
  await expect(page.getByTestId('plot-tool-house')).toHaveCount(0);
});
