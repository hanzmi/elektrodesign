import { expect, test } from '@playwright/test';
import { openHouse } from './areas';
import { clickMm, newProject, pickItem } from './helpers';

test('jednoduchý režim navrhne zapojení i trasy bez přepnutí do úplného', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ed.simple', '1'));
  await newProject(page);
  const tools = page.getByTestId('basic-tools');
  const tool = (name: string) => tools.getByRole('button', { name, exact: true });
  await tool('Stěna').click();
  await tools.locator('[data-testid="ribbon-gallery-item"]').first().click();
  for (const [x, y] of [
    [0, 0],
    [4000, 0],
    [4000, 3000],
    [0, 3000],
    [0, 0],
  ] as const)
    await clickMm(page, x, y);
  await tool('Elektro').click();
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 600, 300);
  await clickMm(page, 1600, 300);

  await tool('Navrhnout zapojení').click();
  await page.getByTestId('proposal-apply').click();
  await tool('Navrhnout trasy').click();
  await page.getByTestId('auto-route-propose').click();
  await expect(page.getByTestId('auto-route-summary')).toBeVisible();
  await page.getByTestId('auto-route-apply').click();
  await expect(page.getByTestId('plan-stats')).toContainText(/Trasy: [1-9]/);
  await expect(tools).toBeVisible();
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-simple.png` });
});

test('lišta jednoduchého režimu se vejde na notebook', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openHouse(page, true);
  const tools = page.getByTestId('basic-tools');
  await expect(tools.getByRole('button', { name: 'Uložit soubor' })).toBeInViewport({ ratio: 1 });
  expect((await page.locator('.ribbon-body').boundingBox())!.height).toBeLessThanOrEqual(40);
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-simple1280.png` });
});
