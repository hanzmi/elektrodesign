import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, ribbonTab, startWalls } from './helpers';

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
  const ribbon = page.locator('.ribbon-tabs');
  await ribbon.getByRole('tab', { name: 'Půdorys', exact: true }).press('Enter');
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
  await ribbonTab(page, 'Domů');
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
