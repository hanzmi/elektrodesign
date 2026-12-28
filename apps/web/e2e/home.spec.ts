import { readFileSync } from 'node:fs';
import { type Page, expect, test } from '@playwright/test';
import { clickMm, drawTwoRooms, newProject, openView, pickItem, ribbonTab } from './helpers';

const text = async (page: Page, testId: string) => {
  const root = page.getByTestId(testId);
  const [d] = await Promise.all([page.waitForEvent('download'), root.click()]);
  return { name: d.suggestedFilename(), body: readFileSync(await d.path(), 'utf8') };
};
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/home-${name}.png` });
};

test('export rozvaděče z detailu a z Domů má stejný obsah a předvybraný rozvaděč', async ({
  page,
}) => {
  await newProject(page);
  await drawTwoRooms(page);
  await ribbonTab(page, 'Exporty');
  // bez rozvaděče je vidět proč, a nic se nestáhne
  await expect(page.getByTestId('home-item-panel')).toContainText(
    'Nejdřív umístěte rozvaděč do výkresu.',
  );
  await expect(page.getByTestId('export-schemas')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('home-item-rack')).toContainText('Nejdřív zapojte porty v racku.');

  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 1000, 50);
  await clickMm(page, 3000, 50);
  await openView(page, 'panel');
  await page.getByTestId('panel-palette-breaker').first().click();
  await page.getByTestId('panel-sub-schema').click();
  const detail = await text(page, 'panel-export-svg');
  const label = /rozvaděče (\S+)\.svg$/.exec(detail.name)![1]!;

  await page.getByTestId('panel-export-open').click();
  const scope = page.getByTestId('export-panel-scope');
  await expect(scope.locator('option:checked')).toHaveText(label);
  await expect(scope.locator('option')).toHaveCount(3);
  await shot(page, 'export');
  const home = await text(page, 'panel-export-svg');
  expect(home).toEqual(detail);

  // z hlavní lišty se začíná celým projektem
  await ribbonTab(page, 'Domů');
  await page.getByTestId('area-home').click();
  await ribbonTab(page, 'Exporty');
  await expect(scope).toHaveValue('');
  await expect(page.getByTestId('export-panel-parts')).toHaveCount(0);
});

test('chybný soubor projekt nezmění a řekne proč', async ({ page }) => {
  await newProject(page);
  await drawTwoRooms(page);
  await ribbonTab(page, 'Domů');
  await shot(page, 'files');
  await page.getByTestId('open-input').setInputFiles({
    name: 'rozbity.edc',
    mimeType: 'application/zip',
    buffer: Buffer.from('nejsem zip'),
  });
  await expect(page.getByTestId('home-page').getByRole('alert')).toHaveText(
    'Soubor není platný projekt .edc.',
  );
  await page.getByTestId('area-plan').click();
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 7');
});

test('jednoduchý režim má stejné Domů a pod ním se nic nesmaže', async ({ page }) => {
  await newProject(page);
  await drawTwoRooms(page);
  await ribbonTab(page, 'Nastavení');
  await expect(page.getByTestId('mcp-status')).toHaveText('Vypnuto');
  await shot(page, 'settings');
  await page.getByRole('button', { name: 'Jednoduchý režim' }).click();
  await expect(page.getByTestId('basic-tools')).toBeVisible();
  await page.keyboard.press('Control+a');
  for (const id of ['home-files', 'home-import', 'home-export', 'home-settings']) {
    await ribbonTab(page, 'Domů');
    await page.getByTestId(id).click();
    await expect(page.getByTestId('home-page')).toBeVisible();
    await expect(page.getByTestId('catalog-panel')).toHaveCount(0);
  }
  await page.keyboard.press('Delete');
  await ribbonTab(page, 'Exporty');
  const [d] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-edc').click(),
  ]);
  expect(d.suggestedFilename()).toMatch(/\.edc$/);
  await page.getByTestId('area-plan').click();
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 7');
});

for (const size of [
  { width: 390, height: 844 },
  { width: 1024, height: 768 },
])
  test(`Domů se vejde na šířku ${size.width}`, async ({ page }) => {
    await newProject(page);
    await page.setViewportSize(size);
    await page.getByTestId('area-home').click();
    for (const id of ['files', 'import', 'export', 'settings']) {
      await page.getByTestId(`home-${id}`).click();
      const over = await page
        .getByTestId('home-page')
        .evaluate((el) => [
          el.scrollWidth - el.clientWidth,
          document.body.scrollWidth - innerWidth,
        ]);
      expect(Math.max(...over), id).toBeLessThanOrEqual(0);
      await shot(page, `${id}-${size.width}`);
    }
  });
