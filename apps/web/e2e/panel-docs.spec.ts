import { readFileSync } from 'node:fs';
import { type Download, type Page, expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  newProject,
  pickItem,
  ribbonTab,
  selectMode,
  openView,
} from './helpers';

const download = async (page: Page, testId: string): Promise<Download> => {
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId(testId).click()]);
  return d;
};
const head = async (d: Download, n: number) =>
  readFileSync((await d.path())!)
    .subarray(0, n)
    .toString();

test.describe('dokumentace rozvaděče (M8c)', () => {
  test('čelní pohled, štítky, tabulka obvodů a souhrnný export', async ({ page }) => {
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
    for (const k of ['rcd', 'breaker', 'breaker']) await page.getByTestId(`panel-add-${k}`).click();
    await page.getByTestId('panel-open-view').click();
    await page.getByTestId('panel-layout').click();

    await page.getByTestId('panel-front-menu').click();
    const svg = await download(page, 'panel-front-svg');
    expect(svg.suggestedFilename()).toBe('Čelní pohled rozvaděče RP.svg');
    const text = readFileSync((await svg.path())!, 'utf8');
    expect(text).toContain('Čelní pohled rozvaděče RP');
    expect(text).toContain('FA01');
    expect(text).toMatch(/Měřítko 1:[25]/);
    expect(text).toContain('Návrh – ověřit projektantem a revizním technikem.');

    const front = await download(page, 'panel-front-pdf');
    expect(front.suggestedFilename()).toBe('Čelní pohled rozvaděče RP.pdf');
    expect(await head(front, 5)).toBe('%PDF-');
    const labels = await download(page, 'panel-labels-pdf');
    expect(labels.suggestedFilename()).toBe('Štítky rozvaděče RP.pdf');
    expect(await head(labels, 5)).toBe('%PDF-');

    await page.keyboard.press('Escape');
    await page.getByTestId('panel-sub-circuits').click();
    const xlsx = await download(page, 'circuits-export-xlsx');
    expect(xlsx.suggestedFilename()).toBe('Tabulka obvodů rozvaděče RP.xlsx');
    expect(await head(xlsx, 2)).toBe('PK');
    const table = await download(page, 'circuits-export-pdf');
    expect(await head(table, 5)).toBe('%PDF-');

    await openView(page, 'plan');
    await ribbonTab(page, 'Exporty');
    const all = await download(page, 'export-panel-docs');
    expect(all.suggestedFilename()).toBe('Dokumentace rozvaděčů.pdf');
    expect(await head(all, 5)).toBe('%PDF-');
  });
});
