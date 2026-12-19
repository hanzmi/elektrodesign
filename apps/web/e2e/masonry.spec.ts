import { test, expect } from '@playwright/test';
import { newProject, clickMm, drawPolyline, useTool, setOpeningKind } from './helpers';
test('kladečský plán pracuje s oknem a uchová vlastní tvárnici', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4200, 0],
      [4200, 2500],
    ],
    false,
  );
  await useTool(page, 'Otvor');
  await setOpeningKind(page, 'window');
  await clickMm(page, 2100, 0);
  await useTool(page, 'Stěna');
  await clickMm(page, 500, 0);
  const open = page.getByTestId('masonry-open');
  await open.click();
  const d = page.getByRole('dialog', { name: 'Kladečský plán' });
  await expect(d.getByText(/Vazba rohů/)).toBeVisible();
  await expect(d.getByLabel('Minimalizovat dořezy')).toBeChecked();
  await expect(d.getByText('Překlady · 1', { exact: true })).toBeVisible();
  await d.getByLabel('Uložení na straně').fill('200');
  const catalog = d.getByLabel('Rozměry z katalogu DEK');
  await catalog.selectOption({ label: 'Porfix P2-440 PDK 300' });
  await expect(d.getByLabel('Délka', { exact: true })).toHaveValue('500');
  await catalog.selectOption({ label: 'Porotherm 24 Profi P10' });
  await expect(d.getByLabel('Délka', { exact: true })).toHaveValue('372');
  await d.getByLabel('Rozměry z katalogu DEK').selectOption({ label: 'Ytong Klasik 200 P3' });
  await expect(d.getByLabel('Délka', { exact: true })).toHaveValue('599');
  await expect(d.getByLabel('Výška', { exact: true })).toHaveValue('249');
  await d.getByLabel('Název', { exact: true }).fill('Moje tvárnice');
  await d.getByLabel('Délka', { exact: true }).fill('625');
  await d.getByText('Poloviční vazba').click();
  await expect(d.getByLabel('Zkrácení v sudé řadě')).toHaveValue('312.5');
  await expect(d.locator('tbody tr').first()).toBeVisible();
  if (process.env['ED_SHOT']) await page.screenshot({ path: process.env['ED_SHOT'] });
  await d.getByLabel('Řada věnce').selectOption('11');
  await expect(d.locator('svg text').filter({ hasText: 'Věnec · 11. řada' })).toBeVisible();
  await d.getByRole('button', { name: /^P1 ·/ }).click();
  await d.getByLabel('Celková délka (mm)').fill('1800');
  await d.getByLabel('Výška P1 (mm)').fill('180');
  await d.getByText('Hotovo', { exact: true }).click();
  const file = page.waitForEvent('download');
  await d.getByText('Stáhnout CSV').click();
  expect((await file).suggestedFilename()).toBe('kladecsky-plan.csv');
  await d.getByText('Uložit ke stěně').click();
  await open.click();
  await expect(d.getByLabel('Název', { exact: true })).toHaveValue('Moje tvárnice');
  await d.getByRole('button', { name: /^P1 ·/ }).click();
  await expect(d.getByLabel('Celková délka (mm)')).toHaveValue('1800');
  await expect(d.getByLabel('Výška P1 (mm)')).toHaveValue('180');
  await d.getByText('Použít rozměry stěny').click();
  await expect(d.getByLabel('Výška P1 (mm)')).toHaveValue('250');
  await expect(d.getByLabel('Řada věnce')).toHaveValue('11');
  await expect(d.getByLabel('Délka', { exact: true })).toHaveValue('625');
  await expect(d.getByLabel('Uložení na straně')).toHaveValue('200');
  await expect(d.getByLabel('Minimalizovat dořezy')).not.toBeChecked();
});
