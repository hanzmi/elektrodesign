import { expect, test } from '@playwright/test';

test('klávesnicí lze přeskočit lišty a přepínat pojmenované pohledy', async ({ page }) => {
  await page.goto('/');
  const skip = page.getByRole('link', { name: 'Přejít na hlavní pracovní plochu' });
  await page.keyboard.press('Tab');
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await expect(page.getByRole('complementary', { name: 'Nástroje a podlaží' })).toBeVisible();

  const views = page.getByRole('group', { name: 'Pohled', exact: true });
  const plan = views.getByTestId('view-plan');
  const topology = views.getByTestId('view-topology');
  await expect(plan).toHaveAttribute('aria-pressed', 'true');
  await plan.focus();
  await page.keyboard.press('Tab');
  await expect(topology).toBeFocused();
  await expect(topology).toHaveCSS('outline-style', 'solid');
  await expect(topology).toHaveCSS('outline-width', '2px');
  await page.keyboard.press('Space');
  await expect(topology).toHaveAttribute('aria-pressed', 'true');
  await expect(plan).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('complementary', { name: 'Nástroje a podlaží' })).toHaveCount(0);
});

test('přepínače pohledů zůstanou dostupné na úzkém okně', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  const cableView = page.getByTestId('view-cables');
  await expect(page.getByTestId('view-plan')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('view-panel')).toBeInViewport({ ratio: 1 });
  await expect(cableView).toBeInViewport({ ratio: 1 });
  await cableView.focus();
  await expect(cableView).toHaveCSS('outline-width', '2px');
  const target = await cableView.boundingBox();
  expect(target?.height).toBeGreaterThanOrEqual(24);
  expect(target?.width).toBeGreaterThanOrEqual(24);
  await page.keyboard.press('Enter');
  await expect(cableView).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('help-toggle').focus();
  // Chromium může vodorovný posuv zaokrouhlit na zlomky CSS pixelu.
  await expect(page.getByTestId('help-toggle')).toBeInViewport({ ratio: 0.99 });
});

test('aktivní pohled je odlišitelný i v režimu vysokého kontrastu', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/');
  const plan = page.getByTestId('view-plan');
  const topology = page.getByTestId('view-topology');
  const normalBorder = await topology.evaluate((element) => getComputedStyle(element).borderColor);
  await expect(plan).not.toHaveCSS('border-color', normalBorder);
  await topology.click();
  await expect(plan).toHaveCSS('border-color', normalBorder);
  await expect(topology).not.toHaveCSS('border-color', normalBorder);
});
