import { type Page, expect, test } from '@playwright/test';
import { clickMm, drawTwoRooms, newProject, pickItem, ribbonTab, selectMode } from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/layout-${name}.png` });
};
const width = async (page: Page, selector: string) =>
  Math.round((await page.locator(selector).boundingBox())!.width);
const left = '.sidebar:not(.right)';
const canvas = (page: Page) =>
  page
    .getByTestId('editor')
    .boundingBox()
    .then((b) => b!);
const view = (page: Page) =>
  page
    .getByTestId('editor')
    .evaluate((el) => ({ scale: el.dataset.scale, ox: +el.dataset.ox!, oy: +el.dataset.oy! }));
const noPageScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);

test('panely jdou sbalit, roztáhnout a vrátit, volba přežije obnovení stránky', async ({
  page,
}) => {
  await newProject(page);
  await drawTwoRooms(page);
  await selectMode(page);
  await shot(page, 'default');
  const before = await canvas(page);

  // myší
  const grip = page.getByTestId('panel-resize-left');
  const g = (await grip.boundingBox())!;
  await page.mouse.move(g.x + 3, g.y + 200);
  await page.mouse.down();
  await page.mouse.move(g.x + 63, g.y + 200, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => width(page, left)).toBe(348);
  // klávesnicí
  const right = page.getByTestId('panel-resize-right');
  await right.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(right).toHaveAttribute('aria-valuenow', '304');
  await page.keyboard.press('Enter');
  await expect(right).toHaveAttribute('aria-valuenow', '288');
  await page.keyboard.press('Home');
  await expect.poll(() => width(page, '.sidebar.right')).toBe(200);

  await page.getByTestId('panel-hide-right').click();
  await expect(page.locator('.sidebar.right')).toBeHidden();
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 7');
  await expect.poll(() => width(page, left)).toBe(348);
  await expect(page.getByTestId('panel-show-right')).toHaveAttribute('aria-expanded', 'false');
  await shot(page, 'collapsed');

  await page.getByTestId('panel-hide-left').click();
  expect((await canvas(page)).width).toBeGreaterThan(before.width + 400);
  await ribbonTab(page, 'Zobrazení');
  await page.getByRole('button', { name: 'Výchozí rozložení panelů' }).click();
  await page.keyboard.press('Escape');
  await expect.poll(() => width(page, left)).toBe(288);
  await expect.poll(() => width(page, '.sidebar.right')).toBe(288);
});

test('po změně panelů a podlaží se prvek vloží přesně a vybraný zůstane vidět', async ({
  page,
}) => {
  await newProject(page);
  await drawTwoRooms(page);
  await selectMode(page);
  await page.getByTestId('zoom-in').click();
  const { scale } = await view(page);
  await page.getByTestId('panel-hide-left').click();
  await page.getByTestId('panel-hide-right').click();
  expect((await view(page)).scale).toBe(scale);
  await page.getByTestId('panel-show-left').click();
  await page.getByRole('button', { name: 'Přidat podlaží' }).click();
  await page.getByTestId('floors').getByRole('button').first().click();

  await pickItem(page, 'GEN-SV-STROP');
  await clickMm(page, 1200, 1300);
  await selectMode(page);
  await clickMm(page, 1200, 1300);
  // ukazatel, vložený prvek i výběr sedí na stejném místě
  const [, x, y] = /x (-?\d+) mm, y (-?\d+) mm/.exec(
    (await page.getByTestId('plan-stats').textContent())!,
  )!;
  expect(Math.abs(+x! - 1200)).toBeLessThanOrEqual(5);
  expect(Math.abs(+y! - 1300)).toBeLessThanOrEqual(5);
  await page.getByTestId('panel-show-right').click();
  await expect(page.locator('.sidebar.right')).toContainText('Vývod pro svítidlo');

  // výběr u pravého okraje: roztažený panel ho neschová
  const box = await canvas(page);
  const at = async () => {
    const v = await view(page);
    return { x: v.ox + 1200 * +v.scale!, y: v.oy + 1300 * +v.scale! };
  };
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down({ button: 'right' });
  const now = await at();
  await page.mouse.move(box.x + 20 + (box.width - 60 - now.x), box.y + box.height / 2, {
    steps: 5,
  });
  await page.mouse.up({ button: 'right' });
  await expect.poll(async () => (await at()).x).toBeGreaterThan(box.width - 90);
  await page.getByTestId('panel-resize-right').press('End');
  await expect
    .poll(async () => (await canvas(page)).width - (await at()).x)
    .toBeGreaterThanOrEqual(40);
  expect((await view(page)).scale).toBe(scale);
});

for (const size of [390, 1024, 1280])
  test(`ovládání výkresu je dostupné na šířce ${size}`, async ({ page }) => {
    await newProject(page);
    await drawTwoRooms(page);
    await selectMode(page);
    await page.setViewportSize({ width: size, height: size === 390 ? 844 : 768 });
    // výkres se po změně okna přeskládá, klik má přijít až na ustálenou polohu
    let last = '';
    await expect
      .poll(
        async () => {
          const now = JSON.stringify([await canvas(page), await view(page)]);
          const same = now === last;
          last = now;
          return same;
        },
        { intervals: [150] },
      )
      .toBe(true);
    await clickMm(page, 3000, 0);
    await noPageScroll(page);
    const ids = ['zoom-in', 'zoom-out', 'zoom-fit', 'floor-settings-toggle'];
    if (size > 390) ids.push('nudge-step');
    for (const id of ids) await expect(page.getByTestId(id), id).toBeInViewport({ ratio: 0.95 });
    await expect(
      page
        .getByRole('spinbutton', { name: 'Mřížka (mm)' })
        .or(page.getByLabel('Mřížka (mm)'))
        .first(),
    ).toBeInViewport({ ratio: 0.95 });
    await expect(page.locator('.sidebar.right')).toBeVisible();
    await shot(page, String(size));
    if (size === 390) {
      // panely jsou pod výkresem a otevřený je jen jeden
      await page.getByTestId('panel-show-left').click();
      await expect(page.locator(left)).toBeVisible();
      await expect(page.locator('.sidebar.right')).toBeHidden();
      await shot(page, '390-left');
      await page.getByTestId('panel-show-left').click();
      await expect(page.locator(left)).toBeHidden();
      expect((await canvas(page)).height).toBeGreaterThan(400);
    } else {
      const box = await canvas(page);
      expect(box.width).toBeGreaterThanOrEqual(540);
      const [l, r] = [
        (await page.locator(left).boundingBox())!,
        (await page.locator('.sidebar.right').boundingBox())!,
      ];
      expect(l.x + l.width).toBeLessThanOrEqual(box.x + 1);
      expect(box.x + box.width).toBeLessThanOrEqual(r.x + 1);
    }
    await noPageScroll(page);
  });
