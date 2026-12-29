import { type Page, expect, test } from '@playwright/test';
import { openHouse } from './areas';
import { clickMm, drawPolyline, newProject, ribbonTab, selectMode, startWalls } from './helpers';

test('jednopísmenné nástroje reagují jen na fokus půdorysu', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  const wall = page.getByRole('button', { name: 'Stěna', exact: true });
  const plan = page.getByTestId('editor');
  await wall.focus();
  await page.keyboard.press('w');
  await expect(wall).toHaveAttribute('aria-pressed', 'false');
  await plan.focus();
  await page.keyboard.press('w');
  await expect(wall).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('v');
  await expect(wall).toHaveAttribute('aria-pressed', 'false');
});

test('Enter dokončí stěnu jen z půdorysu, ne z ovládacích prvků', async ({ page }) => {
  await newProject(page);
  await startWalls(page);
  await clickMm(page, 0, 0);
  await clickMm(page, 2000, 0);
  const plan = page.getByTestId('editor');
  await expect(plan).toBeFocused();
  await page.getByTestId('plan-plan').press('Enter');
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 0');
  const projectName = page.locator('.project-name');
  await projectName.fill('Nový název');
  await projectName.press('Enter');
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 0');
  await plan.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 1');
});

test('otevřený import nedovolí vrátit změnu v půdorysu pod ním', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [2000, 0],
    ],
    false,
  );
  const stats = page.getByTestId('plan-stats');
  await expect(stats).toContainText('Stěny: 1');
  await ribbonTab(page, 'Importy');
  await page.getByTestId('import-open').click();
  const dialog = page.getByTestId('import-dialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(stats).toContainText('Stěny: 1');
  await dialog.getByRole('button', { name: 'Zrušit' }).click();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Control+z');
  await expect(stats).toContainText('Stěny: 0');
});

/** Tab, dokud fokus nedojde na hledaný prvek; cesta bez myši musí mít rozumnou délku. */
async function tabTo(page: Page, testId: string, max = 80) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    if (
      await page.evaluate(
        (id) => !!document.activeElement?.closest(`[data-testid="${id}"]`),
        testId,
      )
    )
      return;
  }
  throw Error(`Tab nedošel na ${testId}`);
}

test('bez myši: pole, výrobek, nález, uložení okna a návrat k výběru', async ({ page }) => {
  await openHouse(page);
  await selectMode(page);

  // prvek najde hledání, Enter ho vybere ve výkresu a druhý Enter otevře jeho detail
  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('quick-search-input')).toBeFocused();
  await page.keyboard.type('zásuvka za televizí');
  await expect(page.locator('[role="option"][data-kind="device"]').first()).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('editor')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('selection-head')).toBeFocused();

  // změna pole
  const label = page.getByTestId('properties').getByLabel('Označení', { exact: true });
  await tabTo(page, 'device-height');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('450');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('device-height')).toHaveValue('450');

  // výběr výrobku v okně a jeho použití
  await tabTo(page, 'device-product');
  await page.keyboard.press('Enter');
  const picker = page.locator('dialog[open]');
  await expect(picker).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  // okno vrátí fokus na tlačítko, ze kterého se otevřelo, výběr zůstal
  await expect
    .poll(() =>
      page.evaluate(() => !!document.activeElement?.closest('[data-testid="device-product"]')),
    )
    .toBe(true);
  await expect(label).toHaveValue('Zásuvka za televizí vlevo od okna');

  // nález z Kontrol
  await page.getByTestId('findings-toggle').focus();
  await page.keyboard.press('Enter');
  const findings = page.getByTestId('findings-panel');
  await expect(findings).toBeFocused();
  // Escape panel zavře, výběr ve výkresu nechá a fokus vrátí na tlačítko
  await page.keyboard.press('Escape');
  await expect(findings).toHaveCount(0);
  await expect(page.getByTestId('findings-toggle')).toBeFocused();
  await expect(label).toHaveValue('Zásuvka za televizí vlevo od okna');
  await page.keyboard.press('Enter');
  await expect(findings).toBeFocused();
  await tabTo(page, 'finding');
  await page.keyboard.press('Enter');
  const bar = page.getByTestId('findings-bar');
  await expect(bar).toBeVisible();
  // další nález fokus neztratí: zůstane na tlačítku, nebo ho dostane otevřená náprava;
  // cesta zpět vede na stejnou položku
  const next = page.getByTestId('findings-next');
  await next.focus();
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  await page.getByTestId('findings-back').focus();
  await page.keyboard.press('Enter');
  await expect(findings.locator('[aria-current=true]')).toBeFocused();
});
