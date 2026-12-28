import { readFileSync } from 'node:fs';
import { type Page, expect, test } from '@playwright/test';
import { writePngGray } from '../../../packages/import/src/golden/png';
import { fillRect, flatImage } from '../../../packages/import/src/raster/synthetic';
import { clickMm, newProject, openFloorSettings, ribbonTab, useTool } from './helpers';

/**
 * Import obrázku s rozpoznáním stěn (M6a). Syntetický byt 700 × 460 px (žádná cizí data):
 * obvod 30 px, příčka 12 px s dveřmi a obloukem, okno v horní stěně, nábytek a „text“.
 */
const flatPng = () => writePngGray(flatImage());

/** Byt s tenkou příčkou 4 px (x 198–202), kterou odhad jádra smaže (B3). */
function thinPartitionPng() {
  const img = flatImage();
  fillRect(img, 198, 80, 202, 380);
  return writePngGray(img);
}

/** Měřítko čarou po vnější hraně obvodu (x 50 → 650 px) se Shiftem vodorovně. */
async function scaleByOuterWall(page: Page, mm: number) {
  const dialog = page.getByTestId('import-dialog');
  const canvas = dialog.getByTestId('import-preview');
  await expect(canvas).toHaveAttribute('data-mode', 'measure');
  const box = (await canvas.boundingBox())!;
  const at = (x: number, y: number) => ({
    x: box.x + (x * box.width) / 700,
    y: box.y + (y * box.height) / 460,
  });
  const a = at(50, 30);
  const b = at(650, 31);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await dialog.getByTestId('import-measure-mm').fill(String(mm));
  await dialog.getByTestId('import-measure-apply').click();
}

async function openImage(page: Page, name: string, buffer: Buffer, mimeType = 'image/png') {
  await ribbonTab(page, 'Importy');
  await page.getByTestId('import-open').click();
  const dialog = page.getByTestId('import-dialog');
  await dialog.getByTestId('import-file').setInputFiles({ name, mimeType, buffer });
  return dialog;
}

test.describe('import obrázku s rozpoznáním stěn (M6a)', () => {
  test.beforeEach(async ({ page }) => {
    await newProject(page);
  });

  test('B5/B6: náhled masky, měřítko, návrh, import ke kontrole a oprava do dvou akcí', async ({
    page,
  }) => {
    const dialog = await openImage(page, 'byt.png', flatPng());
    // bez měřítka jen náhled masky v pixelech (Q6), importovat jde jen podklad po měřítku
    await expect(dialog.getByTestId('import-raster-kernel')).not.toHaveValue('');
    await expect(dialog.getByTestId('import-summary')).toHaveCount(0);

    await scaleByOuterWall(page, 6000);
    const summary = dialog.getByTestId('import-summary');
    await expect(summary).toContainText(/Stěn: \d+, otvorů: 2, místností: 2/);
    await expect(dialog.getByTestId('import-raster-busy')).toHaveCount(0);
    await expect(dialog.getByTestId('import-thicknesses')).toHaveValue('120, 300');
    await expect(dialog.getByTestId('import-apply')).toHaveText('Importovat');
    await dialog.getByTestId('import-apply').click();
    await expect(dialog).toBeHidden();

    // vše ke kontrole: stěny, okno, dveře a dvě místnosti bez čísla
    const panel = page.getByTestId('review-panel');
    const items = panel.getByTestId('review-item');
    await expect(panel).toBeVisible();
    const total = await items.count();
    expect(total).toBeGreaterThanOrEqual(11);
    await expect(page.getByTestId('plan-stats')).toContainText('Otvory: 2');

    // B5: chybný druh otvoru – akce 1 = klik na položku, akce 2 = volba druhu
    await items.filter({ hasText: 'Okno' }).locator('.review-pick').click();
    await expect(page.getByTestId('properties')).toContainText('Otvor');
    await page.getByTestId('properties').getByLabel('Druh otvoru').selectOption('door');
    await expect(items).toHaveCount(total - 1);

    // B5: chybná stěna – klik na příčku (osa x 4 000 mm) v nástroji Stěna, pak Delete
    // (stěny jdou vybrat jen v nástroji Stěna)
    await useTool(page, 'Stěna');
    await clickMm(page, 4000, 1200);
    await expect(page.getByTestId('properties')).toContainText('Stěna');
    await page.keyboard.press('Delete');
    // se stěnou zmizí i dveře v ní
    await expect(items).toHaveCount(total - 3);
    await expect(page.getByTestId('plan-stats')).toContainText('Otvory: 1');

    // import je jeden krok zpět (podklad + návrh)
    await page.getByRole('button', { name: 'Zpět' }).click();
    await page.getByRole('button', { name: 'Zpět' }).click();
    await page.getByRole('button', { name: 'Zpět' }).click();
    await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 0');
  });

  test('B3: tenká příčka se najde až po kliknutí na vzorovou stěnu', async ({ page }) => {
    const dialog = await openImage(page, 'byt-pricka.png', thinPartitionPng());
    // 600 px = 9 m → 15 mm/px: příčka 4 px ≈ 60 mm
    await scaleByOuterWall(page, 9000);
    const summary = dialog.getByTestId('import-summary');
    await expect(summary).toContainText(/místností: 2\b/);
    const kernel = dialog.getByTestId('import-raster-kernel');
    const before = await kernel.inputValue();

    await dialog.getByTestId('import-raster-sample').click();
    const canvas = dialog.getByTestId('import-preview');
    await expect(canvas).toHaveAttribute('data-mode', 'sample');
    const box = (await canvas.boundingBox())!;
    await page.mouse.click(box.x + (200 * box.width) / 700, box.y + (250 * box.height) / 460);
    await expect(kernel).not.toHaveValue(before);
    await expect(kernel).toHaveValue('3');
    await expect(summary).toContainText(/místností: 3\b/);
  });

  test('B4: ruční skica nespadne a jde vložit jako podklad', async ({ page }) => {
    const sketch = readFileSync(
      new URL('../../../fixtures/rastr/rucni-skica.jpg', import.meta.url),
    );
    const dialog = await openImage(page, 'skica.jpg', sketch, 'image/jpeg');
    await expect(dialog.getByTestId('import-raster-kernel')).not.toHaveValue('');
    const canvas = dialog.getByTestId('import-preview');
    const box = (await canvas.boundingBox())!;
    // libovolná vodorovná čára 1 m
    await page.mouse.move(box.x + 50, box.y + 50);
    await page.mouse.down();
    await page.mouse.move(box.x + 250, box.y + 50, { steps: 5 });
    await page.mouse.up();
    await dialog.getByTestId('import-measure-mm').fill('1000');
    await dialog.getByTestId('import-measure-apply').click();
    await expect(dialog.getByTestId('import-raster-busy')).toHaveCount(0);
    await dialog.getByTestId('import-apply-underlay').click();
    await expect(dialog).toBeHidden();
    await openFloorSettings(page);
    await expect(page.getByText(/Měřítko: [\d.]+ mm\/px/)).toBeVisible();
  });

  test('náhled jde přiblížit kolečkem i tlačítky; měření počítá s přiblížením', async ({
    page,
  }) => {
    const dialog = await openImage(page, 'byt.png', flatPng());
    const canvas = dialog.getByTestId('import-preview');
    const level = dialog.getByTestId('import-zoom-level');
    await expect(level).toHaveText('100 %');
    await expect(dialog.getByTestId('import-zoom-fit')).toBeDisabled();

    // změření 200 px čáry jako 1 m bez přiblížení
    const line = async () => {
      const box = (await canvas.boundingBox())!;
      const y = box.y + box.height / 2;
      await page.mouse.move(box.x + box.width / 2 - 100, y);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 100, y, { steps: 5 });
      await page.mouse.up();
    };
    await line();
    await dialog.getByTestId('import-measure-mm').fill('1000');
    await dialog.getByTestId('import-measure-apply').click();

    // tlačítka a kolečko
    await dialog.getByTestId('import-zoom-in').click();
    await expect(level).toHaveText('150 %');
    await dialog.getByTestId('import-zoom-out').click();
    await expect(level).toHaveText('100 %');
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -100);
    await page.mouse.wheel(0, -100);
    await expect(level).toHaveText('156 %');
    await dialog.getByTestId('import-zoom-fit').click();
    await dialog.getByTestId('import-zoom-in').click();
    await dialog.getByTestId('import-zoom-in').click();
    await dialog.getByTestId('import-zoom-in').click();
    await expect(level).toHaveText('338 %');

    // stejná čára na obrazovce je při 3,375× přiblížení jen 1000 / 3,375 ≈ 296 mm
    await dialog.getByTestId('import-measure').click();
    await line();
    const mm = Number(await dialog.getByTestId('import-measure-mm').inputValue());
    expect(mm).toBeGreaterThan(280);
    expect(mm).toBeLessThan(312);

    // posun pravým tlačítkem nepřiblížení nezmění
    await page.mouse.move(box.x + 200, box.y + 200);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(box.x + 100, box.y + 150, { steps: 4 });
    await page.mouse.up({ button: 'right' });
    await expect(level).toHaveText('338 %');
  });
});
