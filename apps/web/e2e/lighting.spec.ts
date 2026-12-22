import { test, expect } from '@playwright/test';
import { newProject, drawPolyline } from './helpers';
test('osvětlení – jas pásku mění luxy, jmenovitý výkon přežije obnovení', async ({ page }) => {
  await newProject(page);
  await page.getByTestId('guide-draw').click();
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
  await page.getByTestId('guide-rooms').click();
  await page.keyboard.press('Escape');
  const open = () => page.getByRole('button', { name: 'Osvětlení', exact: true }).click();
  await open();
  const map = page.getByTestId('lux-map');
  const avg = page.locator('.lux-stats b').first();
  const read = async () => parseFloat((await avg.innerText()).replace(',', '.'));
  await page.getByText('+ LED pásek', { exact: true }).click();
  await map.click({ position: { x: 60, y: 120 } });
  await map.click({ position: { x: 280, y: 120 } });
  const input = page.getByLabel('Příkon (W/m)', { exact: true });
  await input.fill('16');
  await input.press('Enter');
  await page.getByText('Změnit konec').click();
  await map.click({ position: { x: 220, y: 170 } });
  await expect(page.getByLabel('Příkon (W/m)', { exact: true })).toHaveValue('16');
  const full = await read();
  expect(full).toBeGreaterThan(0);
  await page.getByText('50%', { exact: true }).click();
  expect(Math.abs((await read()) - full / 2)).toBeLessThan(0.11);
  await page.getByText('0%', { exact: true }).click();
  expect(await read()).toBe(0);
  await page.getByText('+ Svítidlo', { exact: true }).click();
  await map.click({ position: { x: 180, y: 200 } });
  expect(await read()).toBeGreaterThan(0);
  await page.locator('.lux header button').click();
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await open();
  await expect(input).toHaveValue('16');
  await expect(page.locator('.lux-row')).toHaveCount(2);
});
