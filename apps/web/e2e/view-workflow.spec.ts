import { type Page, expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  newProject,
  openConnect,
  pickItem,
  ribbonTab,
  screen,
  selectMode,
  useTool,
  openView,
} from './helpers';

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
  await clickMm(page, 1800, 300);
  await selectMode(page);
}

test('Připojit k se otevře jen na vyžádání, pak sleduje výběr a návrh ho zavře', async ({
  page,
}) => {
  await setup(page);
  const popover = page.getByTestId('connect-popover');
  await clickMm(page, 600, 150);
  // stav připojení je vidět i bez okna
  await expect(page.getByTestId('link-status')).toHaveText('Nepřipojeno');
  await expect(popover).toHaveCount(0);
  // lišta prvku nezakrývá jeho značku (nepřipojený prvek popisek nemá)
  const bar = (await page.getByTestId('device-toolbar').boundingBox())!;
  expect(bar.y).toBeGreaterThan((await screen(page, 600, 100)).y + 24);

  await openConnect(page);
  await clickMm(page, 1800, 150);
  await expect(popover).toBeVisible();
  await page.getByTestId('auto-route-open').click();
  await page.getByTestId('include-routes').uncheck();
  await expect(page.getByTestId('proposal-panel')).toBeVisible();
  await expect(popover).toHaveCount(0);
});

test('ribbon a pravý panel odpovídají pohledu', async ({ page }) => {
  await setup(page);
  await useTool(page, 'Stěna');
  await clickMm(page, 2500, 0);
  await expect(page.getByTestId('properties')).toBeVisible();
  const draw = page.locator('[role="toolbar"]').getByRole('button', { name: 'Stěna' });
  for (const view of ['topology', 'knx', 'cables', 'panel', 'rack']) {
    await openView(page, view);
    await expect(page.getByTestId('properties')).toHaveCount(0);
    await expect(page.locator('.sidebar.right')).toBeHidden();
    await expect(draw).toHaveCount(0);
  }
  // po návratu je záložka výkresu i výběr zpátky
  await openView(page, 'plan');
  await expect(draw).toBeVisible();
  await expect(page.getByTestId('properties')).toBeVisible();

  // Obvody jsou jen přehled, lištu nástrojů nemají
  await openView(page, 'circuits');
  await expect(page.getByTestId('view-circuits')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.ribbon-body')).toHaveCount(0);
  await page.getByTestId('circuits-to-sizing').click();
  await expect(page.getByTestId('sizing').getByRole('heading')).toBeInViewport();
  await page.getByTestId('circuits-to-cables').click();
  await expect(page.getByTestId('cables-export')).toBeInViewport();

  await openView(page, 'topology');
  await page.getByTestId('view-draw-route').click();
  await expect(page.getByTestId('area-wiring')).toHaveAttribute('aria-current', 'page');
  await expect(
    page.locator('[role="toolbar"]').getByRole('button', { name: 'Trasa', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');

  // návrh zapojení z Topologie otevře výkres s návrhem
  await openView(page, 'topology');
  await page.getByTestId('auto-route-open').click();
  await page.getByTestId('include-routes').uncheck();
  await expect(page.getByTestId('proposal-panel')).toBeVisible();
});

test('hlášení nezůstane v jiném pohledu', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Exporty');
  await page.getByTestId('export-bom').click();
  await expect(page.getByTestId('home-page').getByRole('status')).toBeVisible();
  await openView(page, 'topology');
  await expect(page.locator('.sidebar.right')).toBeHidden();
});

test('zoom tlačítky a klávesami, Zobrazit vše vrátí celý výkres', async ({ page }) => {
  await setup(page);
  const scale = async () => Number(await page.getByTestId('editor').getAttribute('data-scale'));
  const start = await scale();
  await page.getByTestId('zoom-in').click();
  await expect.poll(scale).toBeCloseTo(start * 1.25, 5);
  // po kliknutí má fokus výkres, takže navazují klávesy
  await page.keyboard.press('-');
  await page.keyboard.press('-');
  await expect.poll(scale).toBeCloseTo(start / 1.25, 5);
  await page.setViewportSize({ width: 1600, height: 1000 });
  for (const run of [() => page.getByTestId('zoom-fit').click(), () => page.keyboard.press('f')]) {
    await page.keyboard.press('-');
    await run();
    const box = (await page.getByTestId('editor').boundingBox())!;
    await expect
      .poll(async () => {
        const a = await screen(page, 0, 0);
        const b = await screen(page, 4000, 3000);
        return (
          a.x >= box.x &&
          a.y >= box.y &&
          b.x <= box.x + box.width &&
          b.y <= box.y + box.height &&
          (b.x - a.x > box.width * 0.7 || b.y - a.y > box.height * 0.7)
        );
      })
      .toBe(true);
  }
});

test('Navrhnout zapojení je na záložce Elektro bez zapnuté Trasy', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Elektro');
  await expect(page.getByTestId('auto-route-open')).toBeVisible();
});
