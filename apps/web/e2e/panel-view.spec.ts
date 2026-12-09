import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, pickItem, selectMode } from './helpers';

test.describe('pohled Rozvaděč (M5a)', () => {
  test('rozložení, přesun přístroje, zpět a návrh skříně', async ({ page }) => {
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
    await expect(page.getByTestId('panel-board')).toContainText('Rozvaděč RP');
    await page.getByTestId('panel-add-rcd').click();
    await page.getByTestId('panel-add-breaker').click();
    await page.getByTestId('panel-add-breaker').click();

    await page.getByTestId('panel-open-view').click();
    const view = page.getByTestId('panel-view');
    await expect(view).toBeVisible();
    await expect(page.getByTestId('panel-unplaced')).toContainText('FI01');
    await expect(page.getByTestId('panel-usage')).toContainText('Skříň není zadaná');

    // automatické rozložení: skříň 1 × 12, chránič a jističe za sebou
    await page.getByTestId('panel-layout').click();
    await expect(page.getByTestId('panel-unplaced')).toHaveCount(0);
    await expect(page.getByTestId('panel-usage')).toHaveText('Obsazeno 6 z 12 TE · volno 6');
    const fa02 = page.locator('[data-testid="panel-front-device"][data-label="FA02"]');
    await expect(fa02).toHaveAttribute('data-index', '5');

    // výběr a klik na volné místo = ruční přesun
    await fa02.click();
    await expect(page.getByTestId('panel-view-device')).toContainText('FA02');
    await page.locator('[data-testid="panel-slot"][data-row="0"][data-index="10"]').click();
    await expect(fa02).toHaveAttribute('data-index', '10');
    await expect(page.getByTestId('panel-view-device')).toContainText('ručně umístěno');

    // nové rozložení ruční polohu nezmění; zpět ji vrátí
    await page.getByTestId('panel-layout').click();
    await expect(fa02).toHaveAttribute('data-index', '10');
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await expect(fa02).toHaveAttribute('data-index', '5');

    // menší skříň než přístroje → nález s návrhem a jeho použití
    await page.getByTestId('enc-per-row').fill('4');
    await page.getByTestId('enc-per-row').press('Enter');
    await expect(page.getByTestId('panel-issues')).toContainText('navrhuji skříň 1 × 12 TE');
    await page.getByTestId('panel-use-suggested').click();
    await expect(page.getByTestId('panel-issues')).toHaveCount(0);
  });
});
