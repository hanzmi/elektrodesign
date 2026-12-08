import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Page, expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject } from './helpers';

const room = (page: Page) =>
  drawPolyline(
    page,
    [
      [0, 0],
      [4000, 0],
      [4000, 3000],
      [0, 3000],
    ],
    true,
  );

const pickItem = (page: Page, code: string) =>
  page.locator(`[data-testid="catalog-item"][data-code="${code}"]`).click();

const stats = (page: Page) => page.getByTestId('plan-stats');

test.describe('prvky z katalogu (M2)', () => {
  test.beforeEach(async ({ page }) => {
    await newProject(page);
    await room(page);
  });

  test('C3/C4/C5/C9: zásuvky na líc, světlo na strop, rámeček a zpět', async ({ page }) => {
    await page.getByTestId('catalog-search').fill('zásuvka jedno');
    await pickItem(page, 'SU-ZAS-1');
    await expect(page.getByRole('button', { name: 'Prvek', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await clickMm(page, 1000, 300);
    await clickMm(page, 1500, 300);
    await expect(stats(page)).toContainText('Prvky: 2');
    // nástěnný prvek uprostřed místnosti se odmítne s důvodem
    await clickMm(page, 2000, 1500);
    await expect(page.getByRole('alert')).toContainText('Nástěnný prvek umístěte k líci stěny');
    await expect(stats(page)).toContainText('Prvky: 2');

    await page.getByTestId('catalog-search').fill('');
    await pickItem(page, 'GEN-SV-STROP');
    await clickMm(page, 2000, 1500);
    await expect(stats(page)).toContainText('Prvky: 3');

    // výběr zásuvky: položka a výchozí výška 300 mm
    await page.getByRole('button', { name: 'Výběr' }).click();
    await clickMm(page, 1000, 200);
    await expect(page.getByTestId('device-item')).toHaveText('Zásuvka jednoduchá · Nová Unica');
    await expect(page.getByTestId('device-height')).toHaveValue('300');
    await expect(page.getByTestId('device-bound')).toHaveText('Na líci stěny');

    // Shift + klik na druhou → rámeček
    await page.keyboard.down('Shift');
    await clickMm(page, 1500, 200);
    await page.keyboard.up('Shift');
    await expect(page.getByTestId('multi')).toContainText('Vybráno prvků: 2');
    await page.getByTestId('frame-horizontal').click();
    await expect(page.getByTestId('properties')).toContainText('Prvků v rámečku: 2');

    // jeden krok zpět rámeček rozloží, další vrátí vložení světla
    await page.keyboard.press('Control+z');
    await expect(page.getByText('Prvků v rámečku')).toHaveCount(0);
    await page.keyboard.press('Control+z');
    await expect(stats(page)).toContainText('Prvky: 2');
  });

  test('C6: okenní kontakt u okna; po smazání okna zůstane na stěně', async ({ page }) => {
    await page.getByRole('button', { name: 'Otvor' }).click();
    await page.getByLabel('Druh otvoru').selectOption('window');
    await clickMm(page, 2000, 0);
    await pickItem(page, 'GEN-OKNO-KONTAKT');
    await clickMm(page, 2300, 250);
    await expect(stats(page)).toContainText('Prvky: 1');
    await page.getByRole('button', { name: 'Výběr' }).click();
    await clickMm(page, 2300, 150);
    await expect(page.getByTestId('device-bound')).toHaveText('Navázáno na okno');

    await clickMm(page, 2000, 0);
    await page.keyboard.press('Delete');
    await expect(stats(page)).toContainText('Otvory: 0');
    await clickMm(page, 2300, 150);
    await expect(page.getByTestId('device-bound')).toHaveText('Na líci stěny');
  });

  test('C7: žaluzie z kódu okna jako návrh ke kontrole', async ({ page }) => {
    await page.getByRole('button', { name: 'Otvor' }).click();
    await page.getByLabel('Druh otvoru').selectOption('window');
    await clickMm(page, 2000, 0);
    await page.getByRole('button', { name: 'Výběr' }).click();
    await clickMm(page, 2000, 0);
    await page.getByLabel('Kód žaluzie (např. r.02)').fill('r.01');
    await page.getByLabel('Kód žaluzie (např. r.02)').press('Enter');
    await page.getByTestId('propose-blinds').click();
    await expect(stats(page)).toContainText('Prvky: 1');
    await expect(page.getByTestId('review-panel')).toContainText('Prvek r.01');
    await expect(page.getByTestId('review-panel')).toContainText('Kód žaluzie r.01 u okna');
    // druhý návrh nic nezdvojí
    await page.getByTestId('propose-blinds').click();
    await expect(page.getByTestId('catalog-report')).toContainText('Žádné okno');
    await expect(stats(page)).toContainText('Prvky: 1');
  });

  test('C2/C8: vlastní položky z CSV a soupis prvků do XLSX', async ({ page }) => {
    const csv = fileURLToPath(
      new URL('../../../fixtures/catalog/vlastni-polozky.csv', import.meta.url),
    );
    await page.getByTestId('catalog-csv-input').setInputFiles(csv);
    await expect(page.getByTestId('catalog-report')).toContainText('Přidáno 3 položek z CSV.');
    await expect(page.getByTestId('catalog-report')).toContainText(
      'Řádek 4 (category): „letadlo“ není povolená hodnota.',
    );
    await pickItem(page, 'X-ZAS-1');
    await clickMm(page, 1000, 300);
    await pickItem(page, 'SU-ZAS-1');
    await clickMm(page, 3000, 300);
    await expect(stats(page)).toContainText('Prvky: 2');

    const download = page.waitForEvent('download');
    await page.getByTestId('export-bom').click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('soupis-prvku.xlsx');
    const bytes = readFileSync((await file.path())!);
    // ZIP (Office Open XML)
    expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');
    expect(bytes.includes(Buffer.from('xl/worksheets/sheet1.xml'))).toBe(true);
  });
});
