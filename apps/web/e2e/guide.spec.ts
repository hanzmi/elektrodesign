import { test, expect } from '@playwright/test';
import {
  ctrlClickMm,
  clickMm,
  ribbonTab,
  newProject,
  drawPolyline,
  selectMode,
  screen,
} from './helpers';
test('průvodce nabídne uzavřenou místnost a nevytváří duplicity', async ({ page }) => {
  await newProject(page);
  await page.getByTestId('guide-draw').click();
  await expect(page.getByTestId('wall-draw-exit')).toBeVisible();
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
  await expect(page.getByTestId('room-offer')).toContainText('m²');
  await page.getByTestId('guide-rooms').click();
  await expect(page.getByTestId('plan-stats')).toContainText('Místnosti: 1');
  await page.keyboard.press('Escape');
  await selectMode(page);
  await expect(page.getByTestId('guide-rooms')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('guide-rooms')).toBeVisible();
});
test('katalog najde zásuvky bez diakritiky a uchová hvězdičku', async ({ page }) => {
  await newProject(page);
  await page.getByTestId('catalog-search').fill('zasuvka 230v');
  const item = page.locator('[data-testid="catalog-item"][data-code="GEN-ZAS-1"]');
  await expect(item).toBeVisible();
  await item.locator('..').locator('.catalog-star').click();
  await page.reload();
  await page.getByTestId('catalog-filter-star').click();
  await expect(item).toBeVisible();
  await expect(page.getByTestId('catalog-item')).toHaveCount(1);
});

test('na úzké obrazovce zůstane půdorys v záběru', async ({ page }) => {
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
  await selectMode(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.body.scrollWidth)).toBe(390);
  await expect.poll(async () => (await screen(page, 4000, 3000)).x).toBeLessThan(390);
});

test('návrh místnosti respektuje výběr, trasu i společné zpět', async ({ page }) => {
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
  await page.getByTestId('guide-rooms').click();
  await page.getByTestId('room-design').click();
  const preview = page.getByTestId('room-preview');
  await expect(preview.locator('input')).toHaveCount(4);
  const stats = page.getByTestId('plan-stats');
  await expect(stats).toContainText('Prvky: 0');
  await preview.locator('input').first().uncheck();
  await page.getByTestId('room-laying').selectOption('off');
  await expect(preview.locator('polyline')).toHaveCount(0);
  await page.getByTestId('room-laying').selectOption('floorConduit');
  await expect(preview.locator('polyline')).toHaveCount(1);
  await page.getByTestId('room-apply').click();
  await expect(stats).toContainText('Prvky: 3');
  await expect(stats).toContainText(/Trasy: [1-9]/);
  await page.keyboard.press('Control+z');
  await expect(stats).toContainText('Prvky: 0');
  await expect(stats).toContainText('Trasy: 0');
});
test('ochranná zóna se zadá dvěma rohy a omezí návrh', async ({ page }) => {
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
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Ochranná zóna', exact: true }).click();
  await clickMm(page, 4000, 3000);
  await clickMm(page, 0, 0);
  const z = page.getByTestId('protected-area');
  await expect(z).toHaveCount(1);
  await z.getByLabel('Název zóny').fill('Sprcha');
  await z.getByLabel('Název zóny').press('Enter');
  await expect(z.locator('legend')).toHaveText('Sprcha · Obdélník');
  await selectMode(page);
  await page.getByTestId('guide-rooms').click();
  await page.getByTestId('room-design').click();
  await expect(page.getByTestId('room-apply')).toBeDisabled();
});

test('Kontroly najdou střety i bez rozvaděče a přejdou na prvek i trasu', async ({ page }) => {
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
  await page.getByTestId('guide-rooms').click();
  await page.getByTestId('room-design').click();
  await page.getByTestId('room-apply').click();
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Ochranná zóna', exact: true }).click();
  await clickMm(page, 0, 0);
  await clickMm(page, 4000, 3000);
  for (const [code, target] of [
    ['zoneDevice', 'device-item'],
    ['zoneEdge', 'route-properties'],
  ] as const) {
    await page.getByTestId('findings-toggle').click();
    const hit = page.locator('[data-code="' + code + '"]').first();
    const group = hit.locator('xpath=ancestor::details[1]/summary');
    if (await group.count()) await group.click();
    await expect(hit).toContainText('Zóna 1');
    await hit.click();
    await expect(page.getByTestId(target)).toBeVisible();
  }
  await page.keyboard.press('Control+z');
  await page.getByTestId('findings-toggle').click();
  await expect(page.locator('[data-rule="PROJECT.PROTECTION"]')).toHaveCount(0);
});

test('kruh, rozsah výšek, omezení a uzavření polygonu', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Ochranná zóna', exact: true }).click();
  const shape = page.getByTestId('zone-shape');
  await shape.selectOption('circle');
  await clickMm(page, 1500, 1500);
  await clickMm(page, 2200, 1500);
  const first = page.getByTestId('protected-area').first();
  await expect(first.getByLabel('Průměr (mm)')).toBeVisible();
  const height = first.getByLabel('Horní mez nad podlahou (mm)');
  await height.fill('1100');
  await height.press('Enter');
  await first.getByLabel('Silové kabely').uncheck();
  await shape.selectOption('polygon');
  for (const x of [
    [3000, 500],
    [3800, 500],
    [3000, 2200],
    [3000, 500],
  ] as const)
    await clickMm(page, x[0], x[1]);
  await expect(page.getByTestId('protected-area')).toHaveCount(2);
  await expect(height).toHaveValue('1100');
  await expect(first.getByLabel('Silové kabely')).not.toBeChecked();
});

test('vybavení lze otočit a převést na samostatnou ochrannou zónu', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  await page.getByTestId('equip-bath').click();
  await clickMm(page, 2000, 1500);
  const item = page.getByTestId('equipment-item');
  await item.locator('summary').click();
  await item.getByRole('button', { name: 'Otočit o 90°' }).click();
  await expect(item.locator('summary')).toContainText('750 × 1700');
  const gap = item.getByLabel('Odstup po všech stranách (mm)');
  await gap.fill('150');
  await gap.press('Enter');
  await page.getByTestId('equipment-zone').click();
  const zone = page.getByTestId('protected-area');
  await expect(zone.getByLabel('Šířka (mm)')).toHaveValue('1050');
  await expect(zone.getByLabel('Hloubka (mm)')).toHaveValue('2000');
  await page.keyboard.press('Control+z');
  await expect(zone).toHaveCount(0);
});

test('výběr vybavení v plánu otevře vlastnosti bez přidání kopie', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  await page.getByRole('button', { name: 'Pokoj', exact: true }).click();
  await expect(page.getByTestId('equip-bath')).toHaveCount(0);
  await page.getByTestId('equip-bed').click();
  await clickMm(page, 2000, 1500);
  await clickMm(page, 2000, 1500);
  await page.getByRole('button', { name: /Zpět do katalogu/ }).click();
  await expect(page.getByTestId('equipment-item')).toHaveCount(1);
});

test('úchyty mění velikost a otáčejí vybavení po jednom kroku historie', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  await page.getByTestId('equip-bed').click();
  await clickMm(page, 2000, 1500);
  await clickMm(page, 2000, 1500);
  const item = page.getByTestId('equipment-item');
  const corner = await screen(page, 2800, 2500);
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.mouse.move(corner.x + 42, corner.y + 18, { steps: 8 });
  await page.mouse.up();
  await expect(item.locator('summary')).not.toContainText('1600 × 2000');
  await page.keyboard.press('Control+z');
  await expect(item.locator('summary')).toContainText('1600 × 2000');
  const top = await screen(page, 2000, 500);
  await page.mouse.click(top.x, top.y - 32);
  await expect(item.locator('summary')).toContainText('2000 × 1600');
  await page.keyboard.press('Control+z');
  await expect(item.locator('summary')).toContainText('1600 × 2000');
});

test('vybavení se při přesunu přichytí na líc stěny', async ({ page }) => {
  await newProject(page);
  await page.getByTestId('guide-draw').click();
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
  await page.keyboard.press('Escape');
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  await page.getByTestId('equip-bed').click();
  await clickMm(page, 2000, 1500);
  const center = await screen(page, 2000, 1500),
    end = await screen(page, 930, 1500);
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await page.mouse.up();
  const field = page.getByTestId('equipment-item').getByLabel('X (mm)', { exact: true });
  await expect(field).toHaveValue('100');
  await page.keyboard.press('Control+z');
  await expect(field).toHaveValue('1200');
});

test('propojenou zónu lze přenastavit a odpojit', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  await page.getByTestId('equip-bath').click();
  await clickMm(page, 2000, 1500);
  await clickMm(page, 2000, 1500);
  await page.getByLabel('Propojit zónu s vybavením').check();
  await page.getByTestId('equipment-zone').click();
  const zone = page.getByTestId('protected-area');
  const gap = zone.getByLabel('Odstup po všech stranách (mm)');
  await gap.fill('150');
  await gap.press('Enter');
  await expect(zone).toContainText('2000 × 1050 mm');
  await zone.getByRole('button', { name: 'Odpojit od vybavení' }).click();
  await expect(zone.getByLabel('Šířka (mm)')).toHaveValue('2000');
});

test('kóta posune vybavení i propojenou zónu jako jeden krok', async ({ page }) => {
  await newProject(page);
  await page.getByTestId('guide-draw').click();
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
  await page.keyboard.press('Escape');
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  await page.getByTestId('equip-bed').click();
  await clickMm(page, 2000, 1500);

  await clickMm(page, 2000, 1500);
  await page.getByLabel('Propojit zónu s vybavením').check();
  await page.getByTestId('equipment-zone').click();
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  await clickMm(page, 2000, 1500);
  await expect(page.getByRole('button', { name: /Zpět do katalogu/ })).toBeVisible();
  const top = await screen(page, 2000, 300);
  const edit = page.getByTestId('dimension-input');
  await page.mouse.click(top.x + 52, top.y);
  await expect(edit).toHaveValue('400');
  await edit.fill('900');
  await edit.press('Enter');
  await expect(page.getByText(/Zadejte nezáporný odstup/)).toBeVisible();
  await page.mouse.click(top.x + 52, top.y);
  await edit.fill('125,5');
  await edit.press('Enter');
  const y = page.getByTestId('equipment-item').getByLabel('Y (mm)', { exact: true });
  await expect(y).toHaveValue('225,5');
  await page.keyboard.press('Control+z');
  await expect(y).toHaveValue('500');
  const left = await screen(page, 650, 1500);
  await page.mouse.click(left.x, left.y - 11);
  const input = page.getByTestId('dimension-input');
  await expect(input).toHaveValue('1100');
  await input.fill('250');
  await input.press('Enter');
  const x = page.getByTestId('equipment-item').getByLabel('X (mm)', { exact: true });
  await expect(x).toHaveValue('350');
  await page.keyboard.press('Control+z');
  await expect(x).toHaveValue('1200');
  await page.keyboard.press('Control+y');
  await expect(x).toHaveValue('350');
  await page.getByRole('button', { name: 'Ochranná zóna', exact: true }).click();
  const zone = page.getByTestId('protected-area');
  await zone.getByRole('button', { name: 'Odpojit od vybavení' }).click();
  await expect(zone.getByLabel('X (mm)', { exact: true })).toHaveValue('350');
});

test('krátká příčka omezuje odstup i mimo střed postele', async ({ page }) => {
  await newProject(page);
  await page.getByTestId('guide-draw').click();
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
  await drawPolyline(
    page,
    [
      [700, 0],
      [700, 900],
    ],
    false,
  );
  await page.keyboard.press('Escape');
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  await page.getByTestId('equip-bed').click();
  await clickMm(page, 2000, 1500);

  await clickMm(page, 2000, 1500);

  await expect(page.getByRole('button', { name: /Zpět do katalogu/ })).toBeVisible();
  const left = await screen(page, 1000, 700);
  await page.mouse.click(left.x, left.y - 11);
  const input = page.getByTestId('dimension-input');
  await expect(input).toHaveValue('400');
  await input.fill('0');
  await input.press('Enter');
  const x = page.getByTestId('equipment-item').getByLabel('X (mm)', { exact: true });
  await expect(x).toHaveValue('800');
  const right = await screen(page, 3150, 1500);
  await page.mouse.click(right.x, right.y - 11);
  await expect(input).toHaveValue('1500');
  await input.fill('1600');
  await input.press('Enter');
  await expect(page.getByText(/Zadejte nezáporný odstup/)).toBeVisible();
  await expect(x).toHaveValue('800');
});

test('přetažení na jiný kus zvýrazní kolizi a vrátí vybavení bez kroku historie', async ({
  page,
}) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  await page.getByTestId('equip-shower').click();
  await clickMm(page, 3000, 1500);
  await page.getByTestId('equip-basin').click();
  await clickMm(page, 1000, 1500);
  const from = await screen(page, 1000, 1500),
    to = await screen(page, 3000, 1500);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  const warning = page.getByTestId('equipment-collision');
  await expect(warning).toContainText('Sprcha');
  await page.mouse.up();
  await expect(warning).toHaveCount(0);
  await expect(page.getByText(/Zůstalo na původním místě/)).toBeVisible();
  await expect(
    page.getByTestId('equipment-item').getByLabel('X (mm)', { exact: true }),
  ).toHaveValue('700');
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('equipment-item')).toHaveCount(1);
  await expect(page.getByTestId('equipment-item')).toContainText('Sprcha');
});

test('přesun zarovná středy vybavení a Shift zachová volnou polohu', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  await page.getByTestId('equip-shower').click();
  await clickMm(page, 3000, 1500);
  await page.getByTestId('equip-basin').click();
  await clickMm(page, 1000, 800);
  const from = await screen(page, 1000, 800),
    to = await screen(page, 1200, 1540);
  const move = async () => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
  };
  await move();
  const input = page.getByTestId('equipment-item').getByLabel('Y (mm)', { exact: true });
  await expect(input).toHaveValue('1275');
  await page.keyboard.press('Control+z');
  await expect(input).toHaveValue('575');
  await page.keyboard.down('Shift');
  await move();
  await page.keyboard.up('Shift');
  await expect(input).toHaveValue('1315');
});

test('Ctrl+klik přesune dvojici a kopie zachová vlastní propojenou zónu', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  const tool = page.getByRole('button', { name: 'Vybavení', exact: true });
  await tool.click();
  await page.getByTestId('equip-basin').click();
  await clickMm(page, 1000, 1000);
  await ctrlClickMm(page, 2200, 1000);
  await clickMm(page, 1000, 1000);
  await page.getByLabel('Propojit zónu s vybavením').check();
  await page.getByTestId('equipment-zone').click();
  await tool.click();
  await clickMm(page, 1000, 1000);
  await page.keyboard.down('Control');
  await clickMm(page, 2200, 1000);
  await page.keyboard.up('Control');
  await expect(page.getByTestId('equipment-count')).toContainText('2');
  const a = await screen(page, 1000, 1000),
    b = await screen(page, 1000, 1800);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 10 });
  await page.mouse.up();
  await clickMm(page, 2200, 1800);
  const y = page.getByTestId('equipment-item').getByLabel('Y (mm)', { exact: true });
  await expect(y).toHaveValue('1575');
  await page.keyboard.press('Control+z');
  await expect(y).toHaveValue('775');
  await y.focus();
  await page.keyboard.press('Control+c');
  await expect(page.getByRole('button', { name: /Vložit · Ctrl/ })).toBeDisabled();
  await y.blur();
  await page.keyboard.down('Control');
  await clickMm(page, 1000, 1000);
  await page.keyboard.up('Control');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(page.getByTestId('equipment-count')).toContainText('2');
  await page.keyboard.press('Control+d');
  await page.getByRole('button', { name: 'Ochranná zóna', exact: true }).click();
  await expect(page.getByTestId('protected-area')).toHaveCount(3);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('protected-area')).toHaveCount(2);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('protected-area')).toHaveCount(1);
});

test('vybavení se vloží jednou, opakování vyžaduje Ctrl a výběr nevkládá', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  const items = page.getByTestId('equipment-item');
  await clickMm(page, 1000, 1000);
  await expect(items).toHaveCount(0);
  await page.getByTestId('equip-basin').click();
  await clickMm(page, 1000, 1000);
  await clickMm(page, 2100, 1000);
  await clickMm(page, 3200, 1000);
  await expect(items).toHaveCount(1);
  await ctrlClickMm(page, 2100, 1000);
  await clickMm(page, 3200, 1000);
  await expect(items).toHaveCount(2);
  await clickMm(page, 1000, 1000);
  await ctrlClickMm(page, 2100, 1000);
  await expect(page.getByTestId('equipment-count')).toContainText('2');
  await clickMm(page, 3200, 1000);
  await clickMm(page, 3200, 1000);
  await expect(items).toHaveCount(2);
  await page.getByTestId('equip-shower').click();
  await clickMm(page, 3200, 1000);
  await expect(items).toHaveCount(3);
});

test('Delete smaže jen vybrané vybavení, respektuje pole a skupinu obnoví jedním Ctrl+Z', async ({
  page,
}) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  await page.getByTestId('equip-basin').click();
  await clickMm(page, 1000, 1000);
  await ctrlClickMm(page, 2100, 1000);
  await ctrlClickMm(page, 3200, 1000);
  await selectMode(page);
  await clickMm(page, 1000, 1000);
  const items = page.getByTestId('equipment-item');
  const width = items.getByLabel('Šířka (mm)');
  await width.focus();
  await width.press('Delete');
  await expect(width).toBeVisible();
  await width.press('Escape');
  await width.blur();
  await page.keyboard.press('Delete');
  await expect(items).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(items).toHaveCount(2);
  await page.keyboard.press('Control+z');
  await expect(items).toHaveCount(3);
  await clickMm(page, 1000, 1000);
  await ctrlClickMm(page, 2100, 1000);
  await expect(page.getByTestId('equipment-count')).toContainText('2');
  await page.keyboard.press('Delete');
  await expect(items).toHaveCount(1);
  await items.locator('summary').click();
  await expect(items.getByLabel('X (mm)', { exact: true })).toHaveValue('2900');
  await page.keyboard.press('Control+z');
  await expect(items).toHaveCount(3);
});

test('výběrový obdélník vybere jen celé kusy a Delete je smaže společně', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  await page.getByTestId('equip-basin').click();
  await clickMm(page, 1000, 1000);
  await ctrlClickMm(page, 2100, 1000);
  await ctrlClickMm(page, 3200, 1000);
  const box = async (x: number, y: number, u: number, v: number) => {
    const a = await screen(page, x, y),
      b = await screen(page, u, v);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await page.mouse.up();
  };
  await box(3000, 1500, 500, 500);
  await expect(page.getByTestId('equipment-count')).toContainText('2');
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('equipment-item')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('equipment-item')).toHaveCount(3);
  await box(500, 500, 2500, 1500);
  await page.keyboard.down('Control');
  await box(2800, 500, 3700, 1500);
  await page.keyboard.up('Control');
  await expect(page.getByTestId('equipment-count')).toContainText('3');
});

test('zarovnání a stejné mezery respektují kolize a vracejí se po jednom kroku', async ({
  page,
}) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  await page.getByTestId('equip-basin').click();
  await clickMm(page, 800, 1000);
  await ctrlClickMm(page, 1600, 1300);
  await ctrlClickMm(page, 3400, 1100);
  await clickMm(page, 800, 1000);
  await ctrlClickMm(page, 1600, 1300);
  const spaces = page.getByRole('button', { name: 'Stejné mezery vodorovně' });
  await expect(spaces).toBeDisabled();
  await ctrlClickMm(page, 3400, 1100);
  await page.getByRole('button', { name: 'Nahoru', exact: true }).click();
  await page.getByRole('button', { name: 'Vlevo', exact: true }).click();
  await expect(page.getByText(/Pro toto uspořádání/)).toBeVisible();
  await spaces.click();
  await clickMm(page, 2100, 1000);
  const item = page.getByTestId('equipment-item');
  const x = item.getByLabel('X (mm)', { exact: true }),
    y = item.getByLabel('Y (mm)', { exact: true });
  await expect(x).toHaveValue('1800');
  await expect(y).toHaveValue('775');
  await page.keyboard.press('Control+z');
  await expect(x).toHaveValue('1300');
  await expect(y).toHaveValue('775');
  await page.keyboard.press('Control+z');
  await expect(y).toHaveValue('1075');
});

test('plovoucí panel a pravé tlačítko pracují s výběrem a zachovají posun plátna', async ({
  page,
}) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  await page.getByTestId('equip-basin').click();
  await clickMm(page, 1000, 1500);
  await ctrlClickMm(page, 2400, 1500);
  await clickMm(page, 1000, 1500);
  const bar = page.getByTestId('equipment-toolbar'),
    menu = page.getByTestId('object-menu');
  await bar.getByRole('button', { name: 'Otočit o 90°' }).click();
  await expect(page.getByTestId('equipment-item').locator('summary')).toContainText('450 × 600');
  await ctrlClickMm(page, 2400, 1500);
  const at = await screen(page, 1000, 1500);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Otočit o 90°' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(bar).toBeVisible();
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await menu.getByRole('menuitem', { name: 'Smazat' }).click();
  await expect(page.getByTestId('equipment-item')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('equipment-item')).toHaveCount(2);
  const empty = await screen(page, 3500, 2500);
  const editor = page.getByTestId('editor');
  const before = await editor.getAttribute('data-ox');
  await page.mouse.move(empty.x, empty.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(empty.x - 50, empty.y, { steps: 5 });
  await page.mouse.up({ button: 'right' });
  await expect(editor).not.toHaveAttribute('data-ox', before!);
  await expect(menu).toHaveCount(0);
});

test('kóta skupiny posune obě umyvadla a zachová rozteč', async ({ page }) => {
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
  await page.keyboard.press('Escape');
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  await page.getByTestId('equip-basin').click();
  await clickMm(page, 1000, 1500);
  await ctrlClickMm(page, 2500, 1500);
  await selectMode(page);
  await clickMm(page, 1000, 1500);
  await ctrlClickMm(page, 2500, 1500);
  await expect(page.getByTestId('equipment-count')).toContainText('2');
  const edit = page.getByTestId('dimension-input');
  const gap = async (x: number) => {
    const at = await screen(page, x, 1500);
    await page.mouse.click(at.x, at.y - 11);
  };
  await gap(400);
  await expect(edit).toHaveValue('600');
  await edit.fill('900');
  await edit.press('Enter');
  await gap(3500);
  await expect(edit).toHaveValue('800');
  await edit.press('Escape');
  await page.keyboard.press('Control+z');
  await gap(400);
  await expect(edit).toHaveValue('600');
});

test('stejné mezery mezi hranami umyvadel, Shift vypíná přichycení', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  await page.getByTestId('equip-basin').click();
  await clickMm(page, 900, 1500);
  await ctrlClickMm(page, 3300, 1500);
  await ctrlClickMm(page, 2100, 2600);
  const from = await screen(page, 2100, 2600),
    to = await screen(page, 2140, 1530);
  const drag = async () => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
  };
  const gap = page.locator('[data-spacing-mm="600"]');
  await drag();
  await expect(gap).toBeVisible();
  await page.mouse.up();
  await expect(gap).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await page.keyboard.down('Shift');
  await drag();
  await expect(gap).toHaveCount(0);
  await page.mouse.up();
  await page.keyboard.up('Shift');
});
