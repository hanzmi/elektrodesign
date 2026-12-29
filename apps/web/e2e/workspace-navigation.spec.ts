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

  const areas = page.getByRole('navigation', { name: 'Oblasti' });
  const plan = areas.getByTestId('area-plan');
  const wiring = areas.getByTestId('area-wiring');
  await expect(plan).toHaveAttribute('aria-current', 'page');
  await plan.focus();
  await page.keyboard.press('Tab');
  await expect(wiring).toBeFocused();
  await expect(wiring).toHaveCSS('outline-style', 'solid');
  await expect(wiring).toHaveCSS('outline-width', '2px');
  await page.keyboard.press('Space');
  await expect(wiring).toHaveAttribute('aria-current', 'page');
  await expect(plan).not.toHaveAttribute('aria-current');
  const views = page.getByRole('group', { name: 'Pohled', exact: true });
  await views.getByTestId('view-topology').click();
  await expect(views.getByTestId('view-topology')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('complementary', { name: 'Nástroje a podlaží' })).toHaveCount(0);
});

test('přepínače pohledů zůstanou dostupné na úzkém okně', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  for (const id of ['home', 'plan', 'wiring', 'water', 'heating', 'ventilation', 'budget', 'site'])
    await expect(page.getByTestId(`area-${id}`)).toBeInViewport({ ratio: 1 });
  await page.getByTestId('area-wiring').press('Enter');
  const cableView = page.getByTestId('view-cables');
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
  const plan = page.getByTestId('area-plan');
  const topology = page.getByTestId('area-wiring');
  const normalBorder = await topology.evaluate((element) => getComputedStyle(element).borderColor);
  await expect(plan).not.toHaveCSS('border-color', normalBorder);
  await topology.click();
  await expect(plan).toHaveCSS('border-color', normalBorder);
  await expect(topology).not.toHaveCSS('border-color', normalBorder);
});
