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
  useTool,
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
    await page.getByTestId('floor-trade').selectOption('lowVoltage');
    await expect(sheet).toContainText('slaboproud');
    await expect(sheet).not.toContainText('RP/FA01.1');
    await page.getByTestId('floor-trade').selectOption('all');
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

  test('voda, kanalizace a větrání ve výkresu podle obsahu', async ({ page }) => {
    await newProject(page);
    await drawPolyline(
      page,
      [
        [0, 0],
        [6000, 0],
        [6000, 4500],
        [0, 4500],
      ],
      true,
    );
    await page.keyboard.press('Escape');
    const pipe = async (
      carries: string,
      diameter: string,
      height: string,
      points: [number, number][],
    ) => {
      await useTool(page, 'Trasa');
      await page.getByTestId('route-tool-carries').selectOption(carries);
      for (const [id, value] of [
        ['route-tool-diameter', diameter],
        ['route-tool-height', height],
      ] as const) {
        await page.getByTestId(id).fill(value);
        await page.getByTestId(id).press('Enter');
      }
      for (const [x, y] of points) await clickMm(page, x, y);
      await page.keyboard.press('Enter');
    };
    await pipe('water/cold', '25', '300', [
      [800, 900],
      [4800, 900],
    ]);
    await pipe('water/hot', '20', '300', [
      [800, 1200],
      [4800, 1200],
    ]);
    await pipe('ventilation/supplyAir', '160', '2400', [
      [800, 3200],
      [4800, 3200],
    ]);
    await useTool(page, 'Zařízení TZB');
    for (const [kind, x, y] of [
      ['waterInlet', 800, 900],
      ['washbasin', 4800, 1050],
      ['ahu', 800, 3200],
      ['supplyVent', 4800, 3200],
    ] as const) {
      await page.getByTestId('unit-kind').selectOption(kind);
      await clickMm(page, x, y);
    }
    await selectMode(page);

    await ribbonTab(page, 'Exporty');
    await page.getByTestId('export-floors').click();
    const sheet = page.getByTestId('floor-drawing-sheet');
    await expect(sheet).not.toContainText('SV Ø25');
    const trade = page.getByTestId('floor-trade');
    const shot = async (name: string) => {
      if (process.env['SHOT'])
        await page.screenshot({ path: `${process.env['SHOT']}-floor-${name}.png` });
    };
    await trade.selectOption('water');
    for (const text of ['voda a kanalizace', 'SV Ø25', 'TV Ø20', 'TV – teplá voda', 'Umyvadlo'])
      await expect(sheet).toContainText(text);
    await expect(sheet).not.toContainText('P – přívod vzduchu');
    await shot('water');
    await trade.selectOption('ventilation');
    await expect(sheet).toContainText('P Ø160');
    await expect(sheet).not.toContainText('SV Ø25');
    await shot('ventilation');
    await trade.selectOption('heating');
    await expect(page.getByTestId('floor-trade-empty')).toBeVisible();
    await expect(page.getByTestId('floor-export-all')).toBeDisabled();
    await trade.selectOption('all');
    await expect(sheet).toContainText('SV Ø25');
    await expect(sheet).toContainText('P Ø160');
    await shot('all');

    const [pdf] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('floor-export-pdf').click(),
    ]);
    expect(pdf.suggestedFilename()).toContain('koordinační výkres');
    if (process.env['SHOT']) await pdf.saveAs(`${process.env['SHOT']}-floor.pdf`);
    const [dxf] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('floor-export-dxf').click(),
    ]);
    const text = readFileSync((await dxf.path())!, 'utf8');
    for (const layer of ['V-VODA', 'VZT-POTRUBI']) expect(text).toContain(layer);
  });
});
