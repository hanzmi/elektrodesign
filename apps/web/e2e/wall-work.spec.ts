import { readFile } from 'node:fs/promises';
import { loadEdc } from '@ed/io';
import { type Page, expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  drawTwoRooms,
  newProject,
  pickItem,
  ribbonTab,
  selectMode,
  setOpeningKind,
  useTool,
} from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/wall-${name}.png` });
};
const save = async (page: Page) => {
  const saved = page.waitForEvent('download');
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Uložit .edc' }).click();
  return readFile((await (await saved).path())!);
};
const pickWall = async (page: Page, x: number, y: number) => {
  await useTool(page, 'Stěna');
  await clickMm(page, x, y);
};

test('průběžná příčka: na tupo, zakládací spára, překlad a věnec přežijí soubor i s kabely', async ({
  page,
}) => {
  await newProject(page);
  // druhý úsek je nakreslený proti prvnímu
  await drawPolyline(
    page,
    [
      [0, 0],
      [2000, 0],
    ],
    false,
  );
  await drawPolyline(
    page,
    [
      [5000, 0],
      [2000, 0],
    ],
    false,
  );
  await useTool(page, 'Otvor');
  await setOpeningKind(page, 'door');
  await clickMm(page, 4000, 0);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 2500, 200);
  await selectMode(page);
  await clickMm(page, 2500, 120);
  await page.getByLabel('Vedení kabelu').first().selectOption('ceilingConduit');
  await page.keyboard.press('Escape');
  await pickWall(page, 3000, 0);
  await page.getByTestId('wall-detail-open').click();

  const d = page.getByRole('dialog', { name: 'Kladečský plán' });
  await expect(d.getByTestId('masonry-run')).toContainText('úseků 2');
  await expect(d.locator('[aria-current]').filter({ hasText: 'vybraný' })).toContainText('2 000');
  await d.getByLabel('Začátek stěny').selectOption('butt');
  await d.getByLabel('Konec stěny').selectOption('butt');
  await d.getByLabel('Zakládací spára (mm)').fill('20');
  await d.getByLabel('Výška překladu').fill('200');
  await d.getByLabel('Řada věnce').selectOption('9');
  // formulář posunutý na konec: plán i uložení jsou pořád vidět
  await d.getByLabel('Vynechat nahoře').scrollIntoViewIfNeeded();
  await expect(d.getByLabel('Rozložení tvárnic')).toBeInViewport();
  await expect(d.getByText('Uložit ke stěně')).toBeInViewport();
  await shot(page, 'zdivo');
  const state = async () => ({
    kusy: await d.locator('.brick-summary').last().innerText(),
    prvek: await d.getByTestId('brick-device').getAttribute('cx'),
    kabel: await d
      .getByTestId('brick-planned')
      .evaluateAll((l) => l.map((e) => ['x1', 'y1', 'x2', 'y2'].map((a) => e.getAttribute(a)))),
  });
  const before = await state();
  expect(before.kabel.length).toBeGreaterThan(0);
  await d.getByText('Uložit ke stěně').click();

  const buffer = await save(page);
  const { project } = loadEdc(buffer);
  // oba úseky mají společné nastavení, každý jen svůj volný konec stěny
  const walls = Object.values(project.walls).map((w) => w.masonry);
  for (const m of walls)
    expect(m).toMatchObject({ leftJoin: 'butt', baseJoint: 20, lintelHeight: 200, ringRow: 9 });
  await page.goto('/');
  await page
    .getByTestId('open-input')
    .setInputFiles({ name: 'pricka.edc', mimeType: 'application/zip', buffer });
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 2');
  await pickWall(page, 3000, 0);
  await page.getByTestId('wall-detail-open').click();
  await expect(d.getByLabel('Řada věnce')).toHaveValue('9');
  expect(await state()).toEqual(before);

  // řez drží stejnou stranu i směr jako plán: prvek je 500 mm od začátku úseku
  await page.getByTestId('wall-view-section').click();
  const cut = page.getByRole('dialog', { name: 'Pohled na stěnu' });
  await expect(cut.getByTestId('elevation-side')).toContainText('úsek 2 z 2');
  const flip = cut.getByRole('button', { name: 'Otočit pohled' });
  if ((await cut.getByTestId('dim-left').count()) === 0) await flip.click();
  const front = (await cut.getByTestId('elevation-side').innerText()).startsWith('Přední');
  await expect(cut.getByTestId('dim-left')).toHaveText(front ? '500' : '2500');
  await shot(page, 'rez');
  await cut.getByTestId('section-full').click();
  await expect(cut.getByTestId('section-full')).toHaveText('Zmenšit');
  await page.keyboard.press('Escape');
  await expect(cut.getByTestId('section-full')).toHaveText('Celá obrazovka');
  await expect(cut).toBeVisible();
});

test('od stěny ke skladbě podlaží i místnosti a do 3D a zpět', async ({ page }) => {
  await newProject(page);
  await drawTwoRooms(page);
  await page.getByTestId('guide-rooms').click();
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 200);
  await selectMode(page);
  await clickMm(page, 3500, 0);
  const card = page.getByTestId('properties');
  await expect(card.getByTestId('levels-floor')).toContainText('skladba podlahy 0 mm');
  await card.getByTestId('levels-open-floor').click();
  const floor = page.getByTestId('floor-settings');
  await floor.getByText(/Skladba podlahy a stropu/).click();
  await floor.getByLabel('Tloušťka skladby (mm)').first().fill('230');
  await floor.getByLabel(/Hloubka osy kabelu/).fill('80');
  await floor.getByText('Uložit skladbu').click();
  await expect(card.getByTestId('levels-floor')).toContainText('skladba podlahy 230 mm');
  await shot(page, 'skladby');

  // místní odchylka: tlačítko vybere místnost a připraví její skladbu
  await card.getByTestId('levels-room').getByRole('button').first().click();
  const own = page.getByLabel('Vlastní skladba podlahy');
  await expect(own).toBeFocused();
  await own.check();
  const field = page.getByLabel('Tloušťka podlahy místnosti (mm)');
  await field.fill('120');
  await field.press('Enter');
  await clickMm(page, 3500, 0);
  await expect(card.getByTestId('levels-room').first()).toContainText('podlaha 120 mm');

  // 3D zvýrazní vybranou stěnu a zavření nechá výběr být
  await card.getByTestId('wall-model3').click();
  const model = page.getByRole('region', { name: '3D náhled stavby' });
  await expect(model.getByTestId('model3-wall')).toContainText('vybraná stěna');
  await expect(model.locator('canvas')).toBeVisible();
  // dlouhá nápověda se zalomí, pracovní plocha se neposouvá do strany
  await expect
    .poll(() => model.locator('.model-content').evaluate((e) => e.scrollWidth - e.clientWidth))
    .toBe(0);
  await page.waitForTimeout(500);
  await shot(page, '3d');
  await model.getByText('Zavřít').click();
  await expect(card.getByTestId('wall-detail-open')).toBeVisible();

  // prvek: podrobnosti ve 3D a zpět na něj ve výkresu
  await clickMm(page, 1000, 120);
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const devices = model.getByLabel('Prvky', { exact: true });
  await devices.uncheck();
  const show = model.getByTestId('model3-reveal');
  await show.click();
  await expect(devices).not.toBeChecked();
  await expect(model.getByTestId('model3-to-plan')).toBeVisible();
  await show.click();
  await expect(model.getByTestId('model3-to-plan')).toHaveCount(0);
  await devices.check();
  await expect(show).toHaveCount(0);
  await model.getByTestId('model3-to-plan').click();
  await expect(model).toBeHidden();
  await expect(card).toContainText('Zásuvka');
});
