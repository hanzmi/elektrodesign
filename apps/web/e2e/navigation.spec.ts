import { type Page, expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  newProject,
  openFloorSettings,
  openView,
  pickItem,
  ribbonTab,
  toggleProposal,
  useTool,
} from './helpers';

test('Ovládání kabelů patří do Zobrazení a nezakrývá výkres', async ({ page }) => {
  await newProject(page);
  await expect(page.locator('header.titlebar').getByTestId('area-wiring')).toBeVisible();
  await expect(page.locator('.ribbon-head .areas')).toHaveCount(0);
  for (const width of [390, 1024, 1280]) {
    await page.setViewportSize({ width, height: 820 });
    await expect
      .poll(() =>
        page.locator('.titlebar .areas').evaluate((el) => el.scrollWidth - el.clientWidth),
      )
      .toBeLessThanOrEqual(1);
    await expect
      .poll(() => page.locator('.titlebar').evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(1);
  }
  const off = page.getByTestId('layer-off');
  await expect(off).toBeHidden();
  await ribbonTab(page, 'Zobrazení');
  await off.click();
  await expect(off).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('cable-color-circuit')).toBeDisabled();
  await page.getByTestId('layer-all').click();
  await expect(page.getByTestId('cable-color-circuit')).toBeEnabled();
  await ribbonTab(page, 'Domů');
  await expect(off).toBeHidden();
});

test('Domů sdružuje soubory a nastavení podlaží zůstává u výkresu', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Importy');
  for (const id of ['import-open', 'labels-import-open', 'import-catalog', 'open-ifc'])
    await expect(page.getByTestId(id)).toBeVisible();
  await ribbonTab(page, 'Exporty');
  for (const id of ['export-bom', 'export-schemas', 'export-panel-docs', 'export-floors'])
    await expect(page.getByTestId(id)).toBeVisible();
  await useTool(page, 'Stěna');
  await expect(page.getByTestId('export-floors')).toHaveCount(0);
  await expect(page.getByTestId('export-floor')).toHaveCount(0);
  await openFloorSettings(page);
  const panel = page.getByTestId('floor-settings');
  const name = panel.getByLabel('Název podlaží');
  await name.fill('Přízemí');
  await name.press('Enter');
  await expect(page.getByTestId('floors')).toContainText('Přízemí');
  await page.getByTestId('floor-settings-toggle').click();
  await expect(panel).toBeHidden();
  await expect(page.getByTestId('wall-hint')).toBeVisible();
});

const bars = (page: Page) =>
  page.evaluate(() => {
    const rows = [...document.querySelectorAll('.titlebar, .ribbon-head, .ribbon-body')];
    return {
      height: rows.reduce((sum, el) => sum + el.getBoundingClientRect().height, 0),
      // řada, která se nevejde, by schovala tlačítka
      over: Math.max(...rows.map((el) => el.scrollWidth - el.clientWidth)),
    };
  });

for (const [width, height] of [
  [1280, 900],
  [1920, 1080],
] as const)
  test(`lišty mají v každé oblasti nejvýš 120 px (${width} × ${height})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await newProject(page);
    const name = page.getByLabel('Název projektu');
    await name.fill('Novostavba rodinného domu se dvěma bytovými jednotkami, garáží a dílnou');
    await name.press('Enter');
    await page.locator('.findings-count').evaluate((el) => (el.textContent = '1284'));
    const check = async (where: string) => {
      const { height, over } = await bars(page);
      expect(height, where).toBeLessThanOrEqual(120);
      expect(over, where).toBeLessThanOrEqual(1);
    };
    for (const tool of ['Prvek', 'Trasa', 'Stěna', 'Otvor']) {
      await useTool(page, tool);
      await check(tool);
    }
    for (const view of ['topology', 'circuits', 'cables', 'knx', 'panel', 'rack', 'alarm']) {
      await openView(page, view);
      await check(view);
    }
    for (const view of ['Domů', 'Importy', 'Exporty']) {
      await ribbonTab(page, view);
      await check(view);
    }
  });

test('v každé oblasti jsou Domů, Kontroly, Nápověda a stejná historie', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4000, 0],
    ],
    false,
  );
  const undo = page.getByRole('button', { name: 'Zpět', exact: true });
  const redo = page.getByRole('button', { name: 'Vpřed', exact: true });
  for (const view of ['topology', 'circuits', 'cables', 'knx', 'panel', 'rack', 'alarm', 'plan']) {
    await openView(page, view);
    for (const panel of ['findings', 'help']) {
      await page.getByTestId(`${panel}-toggle`).click();
      await expect(page.getByTestId(`${panel}-panel`)).toBeVisible();
      await page.getByTestId(`${panel}-toggle`).click();
    }
    await undo.click();
    await expect(undo).toBeDisabled();
    await redo.click();
    await expect(redo).toBeDisabled();
    await ribbonTab(page, 'Domů');
    await expect(page.getByRole('button', { name: 'Uložit .edc' })).toBeVisible();
  }
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 1');
});

test('oblast si pamatuje poslední pohled a Domů ukončí rozkreslený nástroj', async ({ page }) => {
  await newProject(page);
  await openView(page, 'knx');
  await openView(page, 'plan');
  await page.getByTestId('area-wiring').click();
  await expect(page.getByTestId('view-knx')).toHaveAttribute('aria-pressed', 'true');
  await openView(page, 'plan');
  await useTool(page, 'Stěna');
  await ribbonTab(page, 'Domů');
  await page.getByTestId('area-plan').click();
  await expect(page.getByRole('button', { name: 'Stěna', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
});

test('odchod od nepoužitého návrhu se zeptá', async ({ page }) => {
  await newProject(page);
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 600, 300);
  await toggleProposal(page);
  await expect(page.getByTestId('proposal-apply')).toBeVisible();
  const ask = page.getByTestId('leave-proposal');
  await page.getByTestId('area-panels').click();
  await ask.getByRole('button', { name: 'Zůstat u návrhu' }).click();
  await expect(page.getByTestId('proposal-panel')).toBeVisible();
  await page.getByTestId('area-panels').click();
  await ask.getByRole('button', { name: 'Zahodit návrh a odejít' }).click();
  await expect(page.getByTestId('panel-view')).toBeVisible();
  await openView(page, 'plan');
  await expect(page.getByTestId('proposal-panel')).toHaveCount(0);
});
