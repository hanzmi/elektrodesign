import { test, expect } from '@playwright/test';
import { newProject, useTool, openFloorSettings } from './helpers';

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

test('Domů sdružuje soubory a nastavení podlaží zůstává u výkresu', async ({ page }) => {
  await newProject(page);
  for (const id of ['export-floors', 'import-open', 'labels-import-open', 'import-catalog'])
    await expect(page.getByTestId(id)).toBeVisible();
  await useTool(page, 'Stěna');
  await expect(page.getByTestId('export-floors')).toHaveCount(0);
  await expect(page.getByTestId('export-floor')).toHaveCount(0);
  await openFloorSettings(page);
  const panel = page.getByTestId('floor-settings');
  const name = panel.getByLabel('Název podlaží');
  await name.fill('Přízemí');
  await name.press('Enter');
  await expect(page.getByTestId('floors')).toContainText('Přízemí');
  await page.getByTestId('floor-settings-toggle').click();
  await expect(panel).toBeHidden();
  await expect(page.getByTestId('wall-hint')).toBeVisible();
});
