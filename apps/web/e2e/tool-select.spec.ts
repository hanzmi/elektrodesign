import { type Page, expect, test } from '@playwright/test';
import { clickMm, ctrlClickMm, drawPolyline, newProject, useTool } from './helpers';

const stats = (page: Page) => page.getByTestId('plan-stats');
const heading = (page: Page) => page.getByTestId('properties').getByRole('heading');

test.describe('výběr v nástrojích', () => {
  test('bez tlačítka Výběr: nástroj vybírá své věci, jinde kreslí; Esc a opětovný klik ho vypnou', async ({
    page,
  }) => {
    await newProject(page);
    await expect(
      page.locator('[role="toolbar"]').getByRole('button', { name: 'Výběr' }),
    ).toHaveCount(0);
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
    await expect(stats(page)).toContainText('Stěny: 4');
    const wallTool = page.locator('[role="toolbar"]').getByRole('button', { name: 'Stěna' });
    await expect(wallTool).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('tool-pick-hint')).toBeVisible();

    // nástroj Stěna: klik na stěnu ji vybere, nic nenakreslí
    await clickMm(page, 2000, 0);
    await expect(heading(page)).toHaveText('Stěna');
    await expect(stats(page)).toContainText('Stěny: 4');
    // klik do místnosti (mimo stěny) začne kreslit a výběr zruší
    await clickMm(page, 2000, 1000);
    await expect(page.getByTestId('properties')).toHaveCount(0);
    await clickMm(page, 2000, 2000);
    await page.keyboard.press('Enter');
    await expect(stats(page)).toContainText('Stěny: 5');
    // Ctrl+klik začne kreslit i na stěně (T-styk)
    await ctrlClickMm(page, 1000, 3000);
    await clickMm(page, 1000, 2000);
    await page.keyboard.press('Enter');
    await expect(stats(page)).not.toContainText('Stěny: 5');

    // nástroj Otvor: klik na stěnu vloží otvor, klik na otvor ho vybere
    await useTool(page, 'Otvor');
    await clickMm(page, 3000, 0);
    await expect(stats(page)).toContainText('Otvory: 1');
    await clickMm(page, 3000, 0);
    await expect(heading(page)).toHaveText('Otvor');
    await expect(stats(page)).toContainText('Otvory: 1');
    // stěna v nástroji Otvor vybrat nejde – klik na ni vloží další otvor
    await clickMm(page, 0, 1500);
    await expect(stats(page)).toContainText('Otvory: 2');

    // opětovný klik nástroj vypne – pak jde vybrat cokoli
    const openingTool = page.locator('[role="toolbar"]').getByRole('button', { name: 'Otvor' });
    await openingTool.click();
    await expect(openingTool).toHaveAttribute('aria-pressed', 'false');
    await clickMm(page, 2000, 0);
    await expect(heading(page)).toHaveText('Stěna');
    // Esc bez rozkreslené stěny nástroj vypne
    await useTool(page, 'Stěna');
    await page.mouse.move(10, 10);
    await page.keyboard.press('Escape');
    await expect(wallTool).toHaveAttribute('aria-pressed', 'false');
  });
});

test('katalog se mění podle nástroje: stěny, otvory, trasy, jinak prvky', async ({ page }) => {
  await newProject(page);
  const toolCat = page.getByTestId('tool-catalog');
  const items = toolCat.getByTestId('tool-catalog-item');

  await useTool(page, 'Stěna');
  await expect(page.getByTestId('catalog-panel')).toHaveCount(0);
  await expect(items).toHaveCount(4);
  await items.filter({ hasText: 'SDK' }).click();
  await expect(page.getByLabel('Typ stěny')).toHaveValue('drywall');

  await useTool(page, 'Otvor');
  await expect(items).toHaveCount(8);
  await items.filter({ hasText: 'Okno' }).click();
  await expect(page.getByLabel('Druh otvoru')).toHaveValue('window');

  await useTool(page, 'Trasa');
  await items.filter({ hasText: 'lišta' }).click();
  await expect(page.getByTestId('route-tool-laying')).toHaveValue('trunking');

  await useTool(page, 'Prvek');
  await expect(toolCat).toHaveCount(0);
  await expect(page.getByTestId('catalog-panel')).toBeVisible();
});
