import { test, expect } from '@playwright/test';
import { newProject } from './helpers';

test('Ovládání kabelů patří do Zobrazení a nezakrývá výkres', async ({ page }) => {
  await newProject(page);
  for (const width of [390, 1024, 1280]) {
    await page.setViewportSize({ width, height: 820 });
    await expect
      .poll(() => page.locator('.titlebar').evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(1);
  }
  const off = page.getByTestId('layer-off');
  await expect(off).toBeHidden();
  await page.getByTestId('ribbon-view').click();
  await off.click();
  await expect(off).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('cable-color-circuit')).toBeDisabled();
  await page.getByTestId('layer-all').click();
  await expect(page.getByTestId('cable-color-circuit')).toBeEnabled();
  await page.getByRole('tab', { name: 'Domů' }).click();
  await expect(off).toBeHidden();
});
