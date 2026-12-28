import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  newProject,
  pickItem,
  ribbonTab,
  selectMode,
  openConnect,
} from './helpers';

test.describe('výkres podlaží v měřítku (M8b)', () => {
  test('náhled, měřítko, export SVG a PDF podlaží a všech podlaží', async ({ page }) => {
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
    await pickItem(page, 'GEN-RZV');
    await clickMm(page, 3200, 300);
    await pickItem(page, 'GEN-ZAS-1');
    await clickMm(page, 600, 300);
    await pickItem(page, 'GEN-SP-1');
    await clickMm(page, 800, 2700);
    await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 3');
    await selectMode(page);
    // zásuvka na jistič FA01 → štítek obvodu RP/FA01.1
    await clickMm(page, 3200, 50);
    await page.getByTestId('panel-add-breaker').click();
    await clickMm(page, 600, 150);
    await openConnect(page);
    await page.getByTestId('connect-device').selectOption({ label: 'FA01 · Jistič' });
    await page.getByTestId('connect-save').click();
    await expect(page.getByTestId('link-status')).toContainText('RP/FA01.1');

    await ribbonTab(page, 'Exporty');
    await page.getByTestId('export-floors').click();
    const dialog = page.getByTestId('floor-drawing-dialog');
    await expect(dialog).toBeVisible();
    const sheet = page.getByTestId('floor-drawing-sheet');
    await expect(sheet).toHaveAttribute('viewBox', '0 0 420 297');
    await expect(sheet).toContainText('RP/FA01.1');
    await expect(sheet).toContainText('Měřítko 1:50');
    await expect(sheet).toContainText('Legenda');
    await expect(sheet).toContainText('Zásuvka jednonásobná');
    await expect(page.getByTestId('floor-drawing-overflow')).toHaveCount(0);

    // jen slaboproud: silnoproudé prvky zmizí, stavba zůstane
    await page.getByTestId('floor-trade-lv').click();
    await expect(sheet).toContainText('slaboproud');
    await expect(sheet).not.toContainText('RP/FA01.1');
    await page.getByTestId('floor-trade-all').click();
    await expect(sheet).toContainText('RP/FA01.1');

    await page.getByTestId('floor-scale-100').click();
    await expect(sheet).toContainText('Měřítko 1:100');
    await page.getByTestId('floor-format-A2').click();
    await expect(sheet).toHaveAttribute('viewBox', '0 0 594 420');

    const [svg] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('floor-export-svg').click(),
    ]);
    expect(svg.suggestedFilename()).toMatch(/^Výkres .+\.svg$/);
    const text = readFileSync((await svg.path())!, 'utf8');
    expect(text).toContain('width="594mm"');
    expect(text).toContain('RP/FA01.1');
    expect(text).toContain('Měřítko 1:100');
    expect(text).toContain('Návrh – ověřit projektantem a revizním technikem.');

    const [pdf] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('floor-export-pdf').click(),
    ]);
    expect(pdf.suggestedFilename()).toMatch(/^Výkres .+\.pdf$/);
    expect(
      readFileSync((await pdf.path())!)
        .subarray(0, 5)
        .toString(),
    ).toBe('%PDF-');

    // DXF R12 v souřadnicích modelu s vrstvami (M8d)
    const [dxf] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('floor-export-dxf').click(),
    ]);
    expect(dxf.suggestedFilename()).toMatch(/^Výkres .+\.dxf$/);
    const dxfText = readFileSync((await dxf.path())!, 'latin1');
    expect(dxfText).toContain('AC1009');
    for (const layer of ['E-STENY', 'E-PRVKY', 'E-POPISKY', 'E-RAZITKO'])
      expect(dxfText).toContain(layer);
    expect(dxfText).toContain('RP/FA01.1');
    expect(dxfText).toContain('M\\U+011B\\U+0159\\U+00EDtko 1:100');
    await dialog.getByRole('button', { name: 'Zavřít' }).click();
    await expect(dialog).toHaveCount(0);

    await ribbonTab(page, 'Exporty');
    await page.getByTestId('export-floors').click();
    const [all] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('floor-export-all').click(),
    ]);
    expect(all.suggestedFilename()).toBe('Výkresy podlaží.pdf');
  });
});
