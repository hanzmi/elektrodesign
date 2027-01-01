import { test, expect } from '@playwright/test';
import { setOpeningKind, newProject, drawPolyline, clickMm, selectMode, useTool } from './helpers';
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
  const dialog = page.getByRole('region', { name: '3D náhled stavby' });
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
  const dialog = page.getByRole('region', { name: '3D náhled stavby' });
  const canvas = dialog.locator('canvas');
  await expect(canvas).toBeVisible();
  const viewport = dialog.locator('.model-viewport');
  const height = async () => (await viewport.boundingBox())!.height;
  const before = await height();
  const toggle = dialog.getByTestId('model3-full');
  await toggle.click();
  await expect(toggle).toHaveText('Zmenšit');
  // o kolik, záleží na zalomení ovládání nad náhledem podle písma
  await expect.poll(height).toBeGreaterThan(before + 10);
  const win = await page.evaluate(() => [window.innerWidth, window.innerHeight]);
  const box = (await dialog.boundingBox())!;
  expect([Math.round(box.width), Math.round(box.height)]).toEqual(win);
  if (process.env.SHOT3) await page.screenshot({ path: `${process.env.SHOT3}/full3d.png` });
  await toggle.click();
  await expect(toggle).toHaveText('Celá obrazovka');
  await expect.poll(height).toBeLessThan(before + 5);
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
  const dialog = page.getByRole('region', { name: '3D náhled stavby' });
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
test('A1 – otočené patro s garáží v náhledu a řezu', async ({ page }) => {
  await newProject(page);
  await page.getByTestId('open-input').setInputFiles('../../fixtures/twin/house.edc');
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A1');
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const dialog = page.getByRole('region', { name: '3D náhled stavby' });
  await dialog.getByLabel('Celá stavba').check();
  await expect(dialog.locator('canvas').first()).toBeVisible();
  await dialog.getByTestId('space-view-section').click();
  await expect(dialog.getByTestId('section-roof').first()).toBeVisible();
});
test('A2 – vybraný otvor ve 3D a řezu po návratu', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [5000, 0],
      [5000, 3000],
      [0, 3000],
    ],
    true,
  );
  await useTool(page, 'Otvor');
  await setOpeningKind(page, 'window');
  await clickMm(page, 2500, 0);
  await selectMode(page);
  await clickMm(page, 2500, 0);
  for (let i = 0; i < 5; i++) {
    await page.getByRole('button', { name: '3D', exact: true }).click();
    const dialog = page.getByRole('region', { name: '3D náhled stavby' });
    await expect(dialog.getByTestId('focus-opening')).toBeVisible();
    const dims = dialog.getByTestId('opening-dimensions');
    await dims.locator('summary').click();
    const sill = dims.getByLabel('Parapet (mm)', { exact: true });
    if (i === 0) {
      await sill.fill('750');
      await sill.press('Tab');
      await dims.getByRole('button', { name: 'Použít rozměry' }).click();
    }
    await expect(sill).toHaveValue('750');
    await dialog.getByTestId('reverse-opening').click();
    await dialog.getByTestId('space-view-section').click();
    await expect(dialog.getByTestId('section-wall').first()).toBeVisible();
    await dialog.getByTestId('space-view-3d').click();
    await expect(dialog.getByTestId('focus-opening')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
});
test('3D v pracovní ploše při šířce 360 px', async ({ page }) => {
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
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const view = page.getByRole('region', { name: '3D náhled stavby' });
  await expect(view.locator('canvas')).toBeVisible();
  await expect(page.getByTestId('editor')).not.toBeVisible();
  if (process.env.SHOT3) await page.screenshot({ path: process.env.SHOT3 + '/mobile-model.png' });
  await view.getByRole('button', { name: /Vrstvy/ }).click();
  const layer = view.getByLabel('Průhledné stěny');
  await layer.uncheck();
  await layer.check();
  await expect(layer).toBeChecked();
  await expect(view.getByRole('button', { name: 'Zavřít' })).toBeInViewport();
  await view.getByRole('button', { name: 'Zavřít' }).click();
  await expect(page.getByTestId('editor')).toBeVisible();
});
