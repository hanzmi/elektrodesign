import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import {
  setOpeningKind,
  newProject,
  drawPolyline,
  pickItem,
  selectMode,
  useTool,
  clickMm,
} from './helpers';
test('řez oknem zůstane při otočení na stejném místě', async ({ page }) => {
  await newProject(page);
  await page.getByText('Začít s průvodcem').click();
  await page.getByText('Vyzkoušet ukázkový byt').click();
  await page.getByText('Vytvořit a pokračovat').click();
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 7');
  await page.getByRole('button', { name: 'Výběr', exact: true }).click();
  await clickMm(page, 850, 50);
  await page.getByTestId('wall-detail-open').click();
  await page.getByTestId('wall-view-section').click();
  const dialog = page.getByRole('dialog', { name: 'Pohled na stěnu' });
  const bands = dialog.getByLabel('Instalační zóny');
  await bands.check();
  await expect(dialog.getByTestId('band-legend')).toContainText('ed. 3');
  const strips = dialog.getByTestId('wall-bands').locator('rect');
  const before = await strips.nth(2).getAttribute('x');
  const range = dialog.getByRole('slider');
  const horizontal = dialog.getByLabel('Hloubka vodorovného vedení (mm)');
  await horizontal.fill('32');
  await horizontal.press('Enter');
  await range.press('Home');
  await expect(dialog).toContainText('Plná stěna');
  await dialog.getByRole('button', { name: 'Okno' }).click();
  await expect(range).toHaveValue('2000');
  await dialog.getByText('Otočit pohled').click();
  await expect(range).toHaveValue('2100');
  await expect(strips.nth(2)).not.toHaveAttribute('x', before!);
  await bands.uncheck();
  await expect(strips).toHaveCount(0);
  await expect(horizontal).toHaveValue('');
  await dialog.getByText('Otočit pohled').click();
  await expect(horizontal).toHaveValue('32');
  await horizontal.fill('');
  await horizontal.press('Enter');
  await expect(horizontal).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('směr vedení zásuvky se uloží a lze jej změnit přímo v pohledu', async ({ page }) => {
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
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 200);
  await selectMode(page);
  await clickMm(page, 1000, 200);
  const entry = page.getByLabel('Vedení kabelu', { exact: true });
  await entry.selectOption('ceilingConduit');
  await useTool(page, 'Stěna');
  await clickMm(page, 2500, 0);
  await page.getByTestId('wall-detail-open').click();
  const bricks = page.getByRole('dialog', { name: 'Kladečský plán' });
  await expect(bricks.getByTestId('brick-device')).toHaveCount(1);
  const markerX = await bricks.getByTestId('brick-device').getAttribute('cx');
  await expect(bricks.getByTestId('brick-planned')).toHaveAttribute('x1', markerX!);
  await bricks.getByLabel(/Přední strana/).uncheck();
  await expect(bricks.getByTestId('brick-device')).toHaveCount(0);
  await bricks.getByLabel(/Přední strana/).check();
  await page.getByTestId('wall-view-section').click();
  const dialog = page.getByRole('dialog', { name: 'Pohled na stěnu' });
  await expect(dialog.getByTestId('dim-left')).toHaveText('1000');
  await expect(dialog.getByTestId('dim-height')).toHaveText(['300', '2600']);
  await dialog.getByText('Skrýt kóty').click();
  await expect(dialog.getByTestId('wall-dimensions')).toHaveCount(0);
  await dialog.getByText('Zobrazit kóty').click();
  const marker = await dialog.locator('.elev-main circle').first().boundingBox();
  await page.mouse.click(marker!.x + marker!.width * 0.8, marker!.y + marker!.height / 2);
  const box = dialog.getByTestId('cut-box');
  await expect(box).toBeVisible();
  const download = page.waitForEvent('download');
  await dialog.getByText('Stáhnout PDF').click();
  const pdf = await download;
  const bytes = await readFile(await pdf.path());
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.suggestedFilename()).toContain('Stěna 1');
  const before = await box.getAttribute('width');
  const depth = dialog.getByRole('textbox', { name: /Hloubka krabice/ });
  await depth.fill('66');
  await depth.press('Enter');
  await expect(box).not.toHaveAttribute('width', before!);
  const detail = dialog.getByRole('img', { name: 'Detail řezu' });
  await expect(detail).toBeVisible();
  await expect(dialog).toContainText('Zbývá za krabicí · 134 mm');
  const enlarged = await detail
    .locator('use')
    .evaluate((el) => (el as SVGGraphicsElement).getScreenCTM()?.a);
  const original = await box.evaluate((el) => (el as SVGGraphicsElement).getScreenCTM()?.a);
  expect(enlarged!).toBeGreaterThan(original!);
  await dialog.getByText('Skrýt detail').click();
  await expect(detail).toBeHidden();
  await dialog.getByText('Zobrazit detail').click();
  const bounds = await box.boundingBox();
  expect(bounds!.width / bounds!.height).toBeCloseTo(66 / 73, 2);
  await expect(dialog.getByTestId('cut-wire')).toHaveAttribute('y2', '0');
  const wire = dialog.getByRole('textbox', { name: /Hloubka přívodu/ });
  const cut = dialog.getByTestId('cut-wire');
  const start = Number(await cut.getAttribute('x1'));
  await wire.fill('35');
  await wire.press('Enter');
  expect(Number(await cut.getAttribute('x1')) / start).toBeCloseTo(35 / 20);
  await wire.fill('');
  await wire.press('Enter');
  expect(Number(await cut.getAttribute('x1'))).toBeCloseTo(start);
  const line = dialog.getByTestId('planned-entry');
  await expect(line).toHaveAttribute('y2', '0');
  await dialog.getByLabel('Vedení kabelu').selectOption('floorConduit');
  await expect(line).not.toHaveAttribute('y2', '0');
  await dialog.getByText('Zavřít').click();
  await selectMode(page);
  await clickMm(page, 1000, 200);
  await expect(entry).toHaveValue('floorConduit');
});

test('překryv protilehlých krabic po změně hloubky zmizí', async ({ page }) => {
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
  for (const y of [180, -180]) {
    await pickItem(page, 'GEN-ZAS-1');
    await clickMm(page, 1000, y);
    await selectMode(page);
  }
  await useTool(page, 'Stěna');
  await clickMm(page, 2500, 0);
  await page.getByTestId('wall-detail-open').click();
  await page.getByTestId('wall-view-section').click();
  const dialog = page.getByRole('dialog', { name: 'Pohled na stěnu' });
  const depth = dialog.getByRole('textbox', { name: /Hloubka krabice/ });
  await depth.fill('170');
  await depth.press('Enter');
  const alert = dialog.getByRole('button', { name: /Překryv protilehlých krabic/ });
  await expect(alert).toContainText('15 mm');
  await alert.click();
  await expect(dialog.getByTestId('cut-box')).toHaveCount(2);
  await expect(dialog.getByTestId('dim-left')).toHaveText('1000');
  await dialog.getByText('Otočit pohled').click();
  await expect(dialog.getByTestId('dim-left')).toHaveText('3000');
  await expect(alert).toContainText('15 mm');
  await depth.fill('20');
  await depth.press('Enter');
  await expect(alert).toHaveCount(0);
  await expect(dialog).toContainText('Mezera mezi krabicemi · 10 mm');
});

test('sdílená výška změní jen vybranou zásuvku a posun přenese přívod', async ({ page }) => {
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
  for (const x of [1000, 2000]) {
    await pickItem(page, 'GEN-ZAS-1');
    await clickMm(page, x, 200);
    await selectMode(page);
  }
  await useTool(page, 'Stěna');
  await clickMm(page, 3000, 0);
  await page.getByTestId('wall-detail-open').click();
  await page.getByTestId('wall-view-section').click();
  const dialog = page.getByRole('dialog', { name: 'Pohled na stěnu' });
  const edit = page.getByRole('dialog', { name: 'Upravit kótu' });
  await dialog.getByLabel('Vedení kabelu', { exact: true }).first().selectOption('floorConduit');
  await dialog.getByTestId('dim-height').filter({ hasText: '300' }).click();
  await expect(edit.getByText('Přesunout', { exact: true })).toBeDisabled();
  await edit.getByRole('combobox').selectOption({ index: 1 });
  await edit.getByRole('textbox').fill('450');
  await edit.getByRole('textbox').press('Enter');
  await expect(dialog.getByTestId('dim-height')).toHaveText(['0', '300', '450']);
  const line = dialog.getByTestId('planned-entry');
  const marker = dialog.locator('.elev-main circle').first();
  const beforeX = (await marker.boundingBox())!.x;
  const before = Number(await line.getAttribute('x1'));
  await dialog.getByTestId('dim-left').first().click();
  await edit.getByRole('textbox').fill('1250');
  await edit.getByText('Přesunout', { exact: true }).click();
  await expect(dialog.getByTestId('dim-left')).toHaveText(['1250', '2000']);
  expect(Number(await line.getAttribute('x1')) / before).toBeCloseTo(1.25);

  expect((await marker.boundingBox())!.x).toBeGreaterThan(beforeX);
  await dialog.getByText('Zavřít').click();
  await selectMode(page);
  await clickMm(page, 1250, 200);
  await expect(page.getByTestId('device-height')).toHaveValue('450');
  await clickMm(page, 1000, 200);
  await expect(page.getByTestId('device-height')).toHaveCount(0);
});

test('přívod v kladečském plánu obejde překlad i po změně jeho délky', async ({ page }) => {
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
  await useTool(page, 'Otvor');
  await setOpeningKind(page, 'door');
  await clickMm(page, 1600, 0);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 200);
  await selectMode(page);
  await clickMm(page, 1000, 200);
  await page.getByLabel('Vedení kabelu', { exact: true }).selectOption('ceilingConduit');
  await useTool(page, 'Stěna');
  await clickMm(page, 3000, 0);
  await page.getByTestId('wall-detail-open').click();
  const d = page.getByRole('dialog', { name: 'Kladečský plán' });
  const lines = d.getByTestId('brick-planned');
  const verticalEnd = async () => {
    await expect(lines).toHaveCount(3);
    const rise = lines.nth(2);
    const x = await rise.getAttribute('x1');
    expect(await rise.getAttribute('x2')).toBe(x);
    expect(Number(await rise.getAttribute('y2'))).toBeLessThan(
      Number(await rise.getAttribute('y1')),
    );
    return Number(x);
  };
  const before = await verticalEnd();
  await d.getByRole('button', { name: /^P1 ·/ }).click();
  await d.getByLabel('Celková délka (mm)').fill('1800');
  await d.getByText('Hotovo', { exact: true }).click();
  expect(await verticalEnd()).toBeLessThan(before);
  // překlad, který přívod nemá kudy obejít, označí prvek v plánu i v souhrnu
  await expect(d.getByTestId('masonry-collisions')).toHaveCount(0);
  await d.getByRole('button', { name: /^P1 ·/ }).click();
  await d.getByLabel('Celková délka (mm)').fill('4000');
  await d.getByText('Hotovo', { exact: true }).click();
  await expect(d.getByTestId('masonry-collisions')).toHaveText('Kolize kabelů 1');
  await expect(d.getByTestId('brick-collision')).toHaveCount(1);
  await expect(d.getByRole('alert').filter({ hasText: 'Kolize s překladem' })).toBeVisible();
  await d.getByTestId('brick-collision').scrollIntoViewIfNeeded();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/wall-kolize.png` });
});
