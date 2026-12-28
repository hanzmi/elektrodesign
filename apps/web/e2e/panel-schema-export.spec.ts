import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  newProject,
  pickItem,
  ribbonTab,
  selectMode,
  openView,
} from './helpers';

test.describe('schéma rozvaděče jako výkres – export (M8a)', () => {
  test('export SVG a PDF z pohledu Schéma a všech schémat z Domů', async ({ page }) => {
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
    await selectMode(page);
    await clickMm(page, 3200, 50);
    for (const k of ['mainSwitch', 'rcd', 'breaker', 'breaker'])
      await page.getByTestId(`panel-add-${k}`).click();
    await page.getByTestId('panel-open-view').click();
    await page.getByTestId('panel-sub-schema').click();

    const [svg] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('panel-export-svg').click(),
    ]);
    expect(svg.suggestedFilename()).toBe('Jednopólové schéma rozvaděče RP.svg');
    const text = readFileSync((await svg.path())!, 'utf8');
    expect(text).toContain('<svg');
    expect(text).toContain('ROZVADĚČ – RP');
    expect(text).toContain('FA01');
    expect(text).toContain('Návrh – ověřit projektantem a revizním technikem.');

    const [pdf] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('panel-export-pdf').click(),
    ]);
    expect(pdf.suggestedFilename()).toBe('Jednopólové schéma rozvaděče RP.pdf');
    expect(
      readFileSync((await pdf.path())!)
        .subarray(0, 5)
        .toString(),
    ).toBe('%PDF-');

    // pohled Rozvaděč má vlastní ribbon; export všech schémat je na Domů u výkresu
    await openView(page, 'plan');
    await ribbonTab(page, 'Exporty');
    const [all] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-schemas').click(),
    ]);
    expect(all.suggestedFilename()).toBe('Schémata rozvaděčů.pdf');
  });
});
