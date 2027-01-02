import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test('výkresy: šest listů, zdrojový prvek, poznámka, řez, revize a export', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles({
    name: 'Dum.edc',
    mimeType: 'application/zip',
    buffer: readFileSync('../../fixtures/twin/house.edc'),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A1');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-drawings').click();
  for (const n of ['A101', 'A102', 'A103', 'A201', 'A301', 'A401'])
    await expect(page.getByTestId('sheet-' + n)).toContainText('nevydáno');
  const sheet = page.getByTestId('drawing-sheet');
  await expect(sheet).toContainText('Půdorys 1. NP');
  if (process.env['SHOTS']) await page.screenshot({ path: '/tmp/shots/drawings.png' });

  // z tabulky otvorů ke zdroji, poznámka drží na prvku
  await page.getByTestId('sheet-A401').click();
  await sheet.locator('[data-hit=opening]').first().click();
  await expect(page.getByTestId('drawing-picked')).toContainText('Otvor O01');
  await page.getByTestId('note-text').fill('Zkontrolovat práh');
  await page.getByTestId('note-text').press('Enter');
  await page.getByTestId('sheet-A101').click();
  await expect(sheet).toContainText('Zkontrolovat práh');

  // vydání, potom řez nakreslený dvěma kliky změní jen dotčené listy
  await page.getByText('Revize (0)').click();
  await page.getByTestId('issue-set').click();
  await expect(page.getByTestId('sheet-A301')).toContainText('vydáno');
  await page.getByText('Řezy (0)').click();
  await page.getByTestId('section-draw').click();
  const b = (await sheet.boundingBox())!;
  for (const y of [0.15, 0.85])
    await sheet.click({ position: { x: b.width * 0.4, y: b.height * y } });
  await expect(page.getByTestId('section-row')).toHaveCount(1);
  await expect(page.getByTestId('sheet-A201')).toContainText('změněno od vydání');
  await expect(page.getByTestId('sheet-A401')).toContainText('vydáno');

  for (const format of ['dxf', 'pdf'] as const) {
    await page.getByTestId('export-format').selectOption(format);
    const download = page.waitForEvent('download');
    await page.getByTestId('export-set').click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(new RegExp(`\\.${format}$`));
    const bytes = readFileSync(await file.path());
    if (format === 'pdf') expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    else expect(bytes.toString().match(/AcDbLayout/g)).toHaveLength(7);
    await expect(page.getByTestId('export-state')).toContainText('listů: 6');
  }
  // zrušený export nic nestáhne
  let files = 0;
  page.on('download', () => files++);
  await page.getByTestId('export-set').click();
  await page.getByTestId('export-cancel').click();
  await expect(page.getByTestId('export-state')).toContainText('zrušený');

  await page.getByTestId('sheet-A401').click();
  await sheet.locator('[data-hit=opening]').first().click();
  await page.getByTestId('hit-source').click();
  await expect(page.getByTestId('plan-plan')).toHaveAttribute('aria-pressed', 'true');
  expect(files).toBe(0);
});

test('výkresy na telefonu: list jde zvětšit a stránka nepřetéká', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles({
    name: 'Dum.edc',
    mimeType: 'application/zip',
    buffer: readFileSync('../../fixtures/twin/house.edc'),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A1');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-drawings').click();
  const sheet = page.getByTestId('drawing-sheet');
  const before = (await sheet.boundingBox())!.width;
  await page.getByRole('button', { name: 'Přiblížit' }).click();
  expect((await sheet.boundingBox())!.width).toBeGreaterThan(before * 1.3);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(wide).toBeLessThanOrEqual(1);
});
