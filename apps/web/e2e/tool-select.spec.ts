import { type Page, expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, screen, setOpeningKind, useTool } from './helpers';

const stats = (page: Page) => page.getByTestId('plan-stats');
const heading = (page: Page) => page.getByTestId('properties').getByRole('heading', { level: 3 });

test.describe('výběr v nástrojích', () => {
  test('bez tlačítka Výběr: nástroj vybírá své věci, kreslí až po výběru typu; Esc a opětovný klik ho vypnou', async ({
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
    await expect(page.getByTestId('wall-hint')).toContainText('Klikáním zadávejte body');

    // „Zpět na výběr“: úpravy stěn – klik na stěnu ji vybere, klik vedle nic nekreslí
    await page.getByTestId('wall-draw-exit').click();
    await expect(page.getByTestId('wall-hint')).toContainText('Úpravy stěn');
    await expect(
      page.locator('[data-testid="ribbon-gallery-item"][aria-pressed="true"]'),
    ).toHaveCount(0);
    await clickMm(page, 2000, 0);
    await expect(heading(page)).toHaveText('Stěna');
    await clickMm(page, 2000, 1000);
    await clickMm(page, 2000, 2000);
    await page.keyboard.press('Enter');
    await expect(stats(page)).toContainText('Stěny: 4');
    // volba typu stěny zapne kreslení s křížovým kurzorem; klik na stěnu teď kreslí (T-styk)
    await page.locator('[data-testid="ribbon-gallery-item"][data-current="true"]').click();
    await expect(page.getByTestId('editor')).toHaveCSS('cursor', 'crosshair');
    await clickMm(page, 1000, 3000);
    await clickMm(page, 1000, 2000);
    await page.keyboard.press('Enter');
    await expect(stats(page)).not.toContainText('Stěny: 4');
    // Esc bez rozkreslené stěny vrátí úpravy stěn, druhé Esc nástroj vypne
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('wall-draw-exit')).toHaveCount(0);
    await expect(wallTool).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(wallTool).toHaveAttribute('aria-pressed', 'false');

    // Nástroj Otvor čeká na výběr typu.
    await useTool(page, 'Otvor');
    await clickMm(page, 3000, 0);
    await expect(stats(page)).toContainText('Otvory: 0');
    await expect(page.getByTestId('properties')).toHaveCount(0);
    await setOpeningKind(page, 'door');
    await clickMm(page, 3000, 0);
    await expect(stats(page)).toContainText('Otvory: 1');
    await clickMm(page, 3000, 0);
    await expect(heading(page)).toHaveText('Otvor');
    await expect(stats(page)).toContainText('Otvory: 1');
    await clickMm(page, 0, 1500);
    await expect(stats(page)).toContainText('Otvory: 1');
    await setOpeningKind(page, 'door');
    await clickMm(page, 0, 1500);
    await expect(stats(page)).toContainText('Otvory: 2');

    // opětovný klik nástroj vypne – obecný výběr zahrnuje i stěny
    const openingTool = page.locator('[role="toolbar"]').getByRole('button', { name: 'Otvor' });
    await openingTool.click();
    await expect(openingTool).toHaveAttribute('aria-pressed', 'false');
    await clickMm(page, 3000, 0);
    await expect(heading(page)).toHaveText('Otvor');
    await clickMm(page, 2000, 0);
    await expect(heading(page)).toHaveText('Stěna');
    // Esc bez rozkreslené stěny nástroj vypne
    await useTool(page, 'Stěna');
    await page.mouse.move(10, 10);
    await page.keyboard.press('Escape');
    await expect(wallTool).toHaveAttribute('aria-pressed', 'false');
  });
});

test('Stěna, Otvor a Trasa mají galerii v ribbonu a skryjí levý panel, jinak vlevo prvky', async ({
  page,
}) => {
  await newProject(page);
  const gallery = page.getByTestId('ribbon-gallery-item');

  const before = await screen(page, 1000, 1000);
  await useTool(page, 'Stěna');
  // s galerií v ribbonu je levý panel skrytý a výkres zůstane na obrazovce na místě
  await expect(page.getByTestId('catalog-panel')).toHaveCount(0);
  await expect(gallery).toHaveCount(4);
  const after = await screen(page, 1000, 1000);
  expect(Math.abs(after.x - before.x)).toBeLessThan(2);
  expect(Math.abs(after.y - before.y)).toBeLessThan(2);
  await gallery.filter({ hasText: 'SDK' }).click();
  await expect(gallery.filter({ hasText: 'SDK' })).toHaveAttribute('aria-pressed', 'true');
  await expect(gallery.filter({ hasText: 'Příčka' })).toHaveAttribute('aria-pressed', 'false');

  await useTool(page, 'Otvor');
  await expect(gallery).toHaveCount(8);
  await setOpeningKind(page, 'window');

  await useTool(page, 'Trasa');
  await expect(page.getByTestId('tool-catalog')).toHaveCount(0);
  await expect(gallery).toHaveCount(6);
  await gallery.filter({ hasText: 'lišta' }).click();
  await expect(gallery.filter({ hasText: 'lišta' })).toHaveAttribute('aria-pressed', 'true');

  await useTool(page, 'Prvek');
  await expect(page.getByTestId('tool-catalog')).toHaveCount(0);
  await expect(page.getByTestId('catalog-panel')).toBeVisible();
});

test('nástroj Místnost: vlevo seznam místností podlaží, klik místnost vybere a přiblíží', async ({
  page,
}) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [6000, 0],
      [6000, 4000],
      [0, 4000],
    ],
    true,
  );
  await drawPolyline(
    page,
    [
      [3000, 0],
      [3000, 4000],
    ],
    false,
  );
  await useTool(page, 'Místnost');
  await expect(page.getByTestId('tool-catalog')).toContainText('Na podlaží zatím nejsou místnosti');
  await page.getByRole('button', { name: 'Najít všechny místnosti' }).click();
  const rows = page.getByTestId('room-list-item');
  await expect(rows).toHaveCount(2);
  await expect(page.getByTestId('room-total')).toContainText('2 místností');
  const editor = page.getByTestId('editor');
  const box = (await editor.boundingBox())!;
  // klik na místnost na ni přiblíží: její střed bude uprostřed plátna
  const centerOff = async (xMm: number, yMm: number) => {
    const p = await screen(page, xMm, yMm);
    return Math.hypot(p.x - (box.x + box.width / 2), p.y - (box.y + box.height / 2));
  };
  await rows.nth(1).click();
  await expect(rows.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => centerOff(4500, 2000)).toBeLessThan(30);
  await rows.first().click();
  await expect(rows.first()).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => centerOff(1500, 2000)).toBeLessThan(30);
  await expect(page.getByTestId('properties')).toContainText('Místnost');
});

test('Jednoduchý režim vybírá podle nástroje a čeká na konkrétní položku', async ({ page }) => {
  await newProject(page);
  await page.getByText('Začít s průvodcem').click();
  await page.getByText('Vyzkoušet ukázkový byt').click();
  await page.getByText('Vytvořit a pokračovat').click();
  const tools = page.getByTestId('basic-tools');
  const choose = (name: string) => tools.getByRole('button', { name, exact: true }).click();
  await expect(tools.getByText('Upravit stěnu')).toHaveCount(0);
  await choose('Místnost');
  const rows = page.getByTestId('room-list-item');
  await expect(rows).toHaveCount(2);
  for (const row of await rows.all()) {
    expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await choose('Stěna');
  await expect(page.getByTestId('wall-draw-exit')).toHaveCount(0);
  await clickMm(page, 850, 50);
  await expect(heading(page)).toHaveText('Stěna');
  await choose('Dveře a okna');
  await expect(page.getByTestId('properties')).toHaveCount(0);
  await expect(tools.locator('[data-testid=ribbon-gallery-item][aria-pressed=true]')).toHaveCount(
    0,
  );
  await choose('Vybavení');
  await clickMm(page, 2000, 1500);
  await expect(page.getByTestId('equipment-item')).toHaveCount(0);
  await page.getByTestId('area-wiring').click();
  await clickMm(page, 850, 50);
  await expect(stats(page)).toContainText('Prvky: 0');
  await page.locator('[data-code="GEN-ZAS-1"]').first().click();
  await clickMm(page, 850, 50);
  await expect(stats(page)).toContainText('Prvky: 1');
  await page.getByTestId('area-plan').click();
  await choose('Stěna');
  await page.getByTestId('area-wiring').click();
  await clickMm(page, 2500, 50);
  await expect(stats(page)).toContainText('Prvky: 1');
});
