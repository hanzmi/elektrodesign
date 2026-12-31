import { test, expect } from '@playwright/test';
import { newProject, drawPolyline, clickMm, selectMode, useTool } from './helpers';
test('3D náhled zobrazí podlaží a umožní skrýt stěnu', async ({ page }) => {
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
  await page.getByTestId('guide-rooms').click();
  await page.getByTestId('room-design').click();
  await page.getByTestId('room-apply').click();
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '3D náhled stavby' });
  const canvas = dialog.locator('canvas');
  await expect(canvas).toBeVisible();
  const bands = dialog.getByLabel('Instalační zóny');
  await bands.check();
  await expect(dialog.getByTestId('band-legend')).toBeVisible();
  const restore = dialog.getByRole('button', { name: /Vrátit stěny/ });
  await expect(restore).toBeDisabled();
  await expect(async () => {
    const size = await canvas.boundingBox();
    await canvas.click({ position: { x: size!.width / 2, y: size!.height * 0.73 } });
    await expect(restore).toBeEnabled({ timeout: 500 });
  }).toPass({ timeout: 8000 });
  await restore.click();
  await expect(restore).toBeDisabled();
  await dialog.getByLabel('Strop').check();
  await dialog.getByLabel('Průhledné stěny').uncheck();
  await dialog.getByText('Výchozí pohled').click();
  await expect(dialog.getByLabel('Strop')).not.toBeChecked();
  await expect(bands).not.toBeChecked();
  await dialog.getByText('Zavřít').click();
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 4');
});

test('3D náhled jde otevřít na celou obrazovku a Esc ho jen zmenší', async ({ page }) => {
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
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '3D náhled stavby' });
  const canvas = dialog.locator('canvas');
  await expect(canvas).toBeVisible();
  const viewport = dialog.locator('.model-viewport');
  // podíl výšky okna: skutečná celá obrazovka může změnit i velikost okna prohlížeče
  const share = async () =>
    (await viewport.boundingBox())!.height / (await page.evaluate(() => window.innerHeight));
  const before = await share();
  const toggle = dialog.getByTestId('model3-full');
  await toggle.click();
  await expect(toggle).toHaveText('Zmenšit');
  await expect.poll(share).toBeGreaterThan(before + 0.05);
  const win = await page.evaluate(() => [window.innerWidth, window.innerHeight]);
  const box = (await dialog.boundingBox())!;
  expect([Math.round(box.width), Math.round(box.height)]).toEqual(win);
  if (process.env.SHOT3) await page.screenshot({ path: `${process.env.SHOT3}/full3d.png` });
  await toggle.click();
  await expect(toggle).toHaveText('Celá obrazovka');
  await expect.poll(share).toBeLessThan(before + 0.01);
  // bez celé obrazovky prohlížeče zůstane náhled přes okno a Esc ho zmenší
  await page.evaluate(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new Error('zakázáno'));
  });
  await toggle.click();
  await expect(toggle).toHaveText('Zmenšit');
  await page.keyboard.press('Escape');
  await expect(toggle).toHaveText('Celá obrazovka');
  await expect(dialog).toBeVisible();
});

test('řez, celá stavba, prostup potrubí se schválením a skok na místo', async ({ page }) => {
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
  await page.keyboard.press('Escape');
  // potrubí = trasa s profesí a průměrem
  await useTool(page, 'Trasa');
  await page.getByTestId('route-tool-height').fill('1500');
  await page.getByTestId('route-tool-height').press('Enter');
  await clickMm(page, 1000, 1500);
  await clickMm(page, 1000, 4000);
  await page.keyboard.press('Enter');
  await selectMode(page);
  await clickMm(page, 1000, 2000);
  await page.getByTestId('route-discipline').selectOption('water');
  await page.getByTestId('route-diameter').fill('32');
  await page.getByTestId('route-diameter').press('Enter');
  await expect(page.getByTestId('route-capacity')).toHaveCount(0);

  await page.getByRole('button', { name: '3D', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '3D náhled stavby' });
  await dialog.getByLabel('Celá stavba').check();
  await dialog.getByTestId('space-summary').click();
  const row = dialog.getByTestId('space-wall').first();
  await expect(row).toHaveAttribute('data-state', 'open');
  await row.getByTestId('space-propose').click();
  await expect(row).toHaveAttribute('data-state', 'planned');
  await expect(row.getByTestId('space-approve')).toBeDisabled();
  await dialog.getByTestId('space-by').fill('Statik');
  await row.getByTestId('space-approve').click();
  await expect(row).toContainText('Statik');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-space.png` });

  await row.getByTestId('space-section').click();
  await expect(dialog.getByTestId('section-wall').first()).toBeVisible();
  await expect(dialog.getByTestId('section-mark')).toHaveCount(1);
  await dialog.getByTestId('section-wall').first().click();
  await expect(dialog.getByTestId('section-picked')).toContainText('Zdivo');
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-section.png` });

  await row.getByTestId('space-jump').click();
  await expect(dialog).toBeHidden();
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-jump.png` });
});
