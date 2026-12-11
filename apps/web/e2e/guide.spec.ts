import { test, expect } from '@playwright/test';
import { newProject, drawPolyline, selectMode, screen } from './helpers';
test('průvodce nabídne uzavřenou místnost a nevytváří duplicity', async ({ page }) => {
  await newProject(page);
  await page.getByTestId('guide-draw').click();
  await expect(page.getByTestId('wall-draw-exit')).toBeVisible();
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
  await expect(page.getByTestId('room-offer')).toContainText('m²');
  await page.getByTestId('guide-rooms').click();
  await expect(page.getByTestId('plan-stats')).toContainText('Místnosti: 1');
  await page.keyboard.press('Escape');
  await selectMode(page);
  await expect(page.getByTestId('guide-rooms')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('guide-rooms')).toBeVisible();
});
test('katalog najde zásuvky bez diakritiky a uchová hvězdičku', async ({ page }) => {
  await newProject(page);
  await page.getByTestId('catalog-search').fill('zasuvka 230v');
  const item = page.locator('[data-testid="catalog-item"][data-code="GEN-ZAS-1"]');
  await expect(item).toBeVisible();
  await item.locator('..').locator('.catalog-star').click();
  await page.reload();
  await page.getByTestId('catalog-panel').locator('select').first().selectOption('star');
  await expect(item).toBeVisible();
  await expect(page.getByTestId('catalog-item')).toHaveCount(1);
});

test('na úzké obrazovce zůstane půdorys v záběru', async ({ page }) => {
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
  await selectMode(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.body.scrollWidth)).toBe(390);
  await expect.poll(async () => (await screen(page, 4000, 3000)).x).toBeLessThan(390);
});
