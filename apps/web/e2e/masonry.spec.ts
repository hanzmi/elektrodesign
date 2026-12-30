import { readFile } from 'node:fs/promises';
import { type Locator, test, expect } from '@playwright/test';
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
  pickProduct,
} from './helpers';
const pickBlock = (button: Locator, name: string) =>
  pickProduct(button, 'BLOCK-' + name.toUpperCase().replace(/[^A-Z0-9]+/g, '-'));

test('kladečský plán pracuje s oknem a uchová vlastní tvárnici', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4200, 0],
      [4200, 2500],
    ],
    false,
  );
  await useTool(page, 'Otvor');
  await setOpeningKind(page, 'window');
  await clickMm(page, 2100, 0);
  await useTool(page, 'Stěna');
  await clickMm(page, 500, 0);
  const open = page.getByTestId('wall-view-masonry');
  await page.getByTestId('wall-detail-open').click();
  await open.click();
  const d = page.getByRole('dialog', { name: 'Kladečský plán' });
  await expect(d.getByText(/Vazba rohů/)).toBeVisible();
  await expect(d.getByLabel('Minimalizovat dořezy')).toBeChecked();
  await expect(d.getByText('Překlady · 1', { exact: true })).toBeVisible();
  await d.getByLabel('Uložení na straně').fill('200');
  const catalog = d.getByTestId('masonry-product');
  await catalog.click();
  await page.getByTestId('picker-search').fill('PORFIX AKU');
  await expect(page.getByTestId('picker-item')).toHaveCount(10);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('product-picker')).toHaveCount(0);
  await expect(d).toBeVisible();
  for (const [label, depth] of [
    ['P15/1,4 PD-L 150', '150'],
    ['P20/1,8 PDK 199', '199'],
  ] as const) {
    await pickBlock(catalog, 'PORFIX AKU ' + label);
    await expect(d.getByLabel('Délka', { exact: true })).toHaveValue('248');
    await expect(d.getByLabel('Výška', { exact: true })).toHaveValue('249');
    await expect(d.getByLabel('Tloušťka', { exact: true })).toHaveValue(depth);
    await expect(d.getByRole('link', { name: /Karta výrobku PORFIX/ })).toBeVisible();
  }
  await pickBlock(catalog, 'PORFIX AKU P20/1,8 PD 125');
  await expect(d.getByLabel('Svislá spára')).toHaveValue('2');
  await expect(d.getByTestId('aku-axis').first()).toHaveAttribute('stroke', '#036c64');
  const fileAKU = page.waitForEvent('download');
  await d.getByText('Stáhnout CSV').click();
  expect(await readFile(await (await fileAKU).path(), 'utf8')).toContain('Osy odleva v plánu');
  await d.getByLabel('Zobrazit elektrokanálky').uncheck();
  await expect(d.getByTestId('aku-axis')).toHaveCount(0);
  await d.getByLabel('Zobrazit elektrokanálky').check();
  await d.getByLabel('Svislá spára').fill('0');
  await d.getByRole('button', { name: /Nastavit modul/ }).click();
  await expect(d.getByTestId('aku-axis').first()).toHaveAttribute('stroke', '#036c64');
  await pickBlock(catalog, 'PORFIX AKU P20/1,8 PDK 248');
  await expect(d.getByTestId('aku-axis')).toHaveCount(0);
  await pickBlock(catalog, 'Porfix P2-440 PDK 300');
  await expect(d.getByLabel('Délka', { exact: true })).toHaveValue('500');
  await pickBlock(catalog, 'Porotherm 24 Profi P10');
  await expect(d.getByLabel('Délka', { exact: true })).toHaveValue('372');
  await pickBlock(d.getByTestId('masonry-product'), 'Ytong Klasik 200 P3');
  await expect(d.getByLabel('Délka', { exact: true })).toHaveValue('599');
  await expect(d.getByLabel('Výška', { exact: true })).toHaveValue('249');
  await d.getByLabel('Název', { exact: true }).fill('Moje tvárnice');
  await d.getByLabel('Délka', { exact: true }).fill('625');
  await d.getByText('Poloviční vazba').click();
  await expect(d.getByLabel('Zkrácení v sudé řadě')).toHaveValue('312,5');
  await expect(d.locator('tbody tr').first()).toBeVisible();
  if (process.env['ED_SHOT']) await page.screenshot({ path: process.env['ED_SHOT'] });
  await d.getByLabel('Zakládací spára (mm)').fill('20');
  await page.getByTestId('wall-view-section').click();
  await expect(page.getByRole('dialog', { name: 'Pohled na stěnu' })).toBeVisible();
  await open.click();
  await expect(d.getByLabel('Zakládací spára (mm)')).toHaveValue('20');
  await expect(d.getByTestId('base-joint').first()).toHaveAttribute('height', '20');
  await d.getByLabel('Řada věnce').selectOption('11');
  await expect(d.locator('svg text').filter({ hasText: 'Věnec · 11. řada' })).toBeVisible();
  await d.getByRole('button', { name: /^P1 ·/ }).click();
  await d.getByLabel('Celková délka (mm)').fill('1800');
  await d.getByLabel('Výška P1 (mm)').fill('180');
  await d.getByText('Hotovo', { exact: true }).click();
  const file = page.waitForEvent('download');
  await d.getByText('Stáhnout CSV').click();
  expect((await file).suggestedFilename()).toBe('kladecsky-plan.csv');
  await page.getByTestId('wall-view-section').click();
  await page.keyboard.press('Escape');
  await d.getByText('Pokračovat v úpravách').click();
  await d.getByText('Zavřít', { exact: true }).click();
  await d.getByText('Uložit a zavřít').click();
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  async function reopen() {
    await useTool(page, 'Stěna');
    await clickMm(page, 500, 0);
    await page.getByTestId('wall-detail-open').click();
    await open.click();
    await expect(d.getByLabel('Zakládací spára (mm)')).toHaveValue('20');
    await expect(d.getByLabel('Řada věnce')).toHaveValue('11');
    await expect(d.getByLabel('Název', { exact: true })).toHaveValue('Moje tvárnice');
    await d.getByRole('button', { name: /^P1 ·/ }).click();
    await expect(d.getByLabel('Celková délka (mm)')).toHaveValue('1800');
    await expect(d.getByLabel('Výška P1 (mm)')).toHaveValue('180');
  }
  await reopen();
  await d.getByText('Zavřít', { exact: true }).click();
  await ribbonTab(page, 'Domů');
  const saved = page.waitForEvent('download');
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Uložit .edc' }).click();
  const buffer = await readFile((await (await saved).path())!);
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Vytvořit stavbu' }).click();
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 0');
  await page
    .getByTestId('open-input')
    .setInputFiles({ name: 'zdivo.edc', mimeType: 'application/zip', buffer });
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 2');
  await reopen();
  await d.getByText('Použít rozměry stěny').click();
  await expect(d.getByLabel('Výška P1 (mm)')).toHaveValue('250');
  await expect(d.getByLabel('Řada věnce')).toHaveValue('11');
  await expect(d.getByLabel('Délka', { exact: true })).toHaveValue('625');
  await expect(d.getByLabel('Uložení na straně')).toHaveValue('200');
  await expect(d.getByLabel('Minimalizovat dořezy')).not.toBeChecked();
  await d.getByText('Zavřít', { exact: true }).click();
  await d.getByText('Zahodit změny').click();
  await page.getByTestId('wall-detail-open').click();
  await open.click();
  await d.getByRole('button', { name: /^P1 ·/ }).click();
  await expect(d.getByLabel('Výška P1 (mm)')).toHaveValue('180');
  const save = d.getByText('Uložit ke stěně');
  const body = d.locator('.ui-window-body');
  await body.evaluate((el) => (el.scrollTop = el.scrollHeight));
  expect(await body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(save).toBeInViewport({ ratio: 1 });
  await save.click();
});
test('dveře 900 × 2200 mají samostatný stavební otvor 1050 × 2300', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4200, 0],
    ],
    false,
  );
  await useTool(page, 'Otvor');
  await setOpeningKind(page, 'door');
  await clickMm(page, 2100, 0);
  await selectMode(page);
  await clickMm(page, 2100, 0);
  const p = page.getByTestId('properties');
  await p.getByRole('button', { name: /Dveře 900/ }).click();
  await expect(p.getByLabel('Šířka dveří (mm)')).toHaveValue('900');
  await expect(p.getByLabel('Výška dveří (mm)')).toHaveValue('2200');
  await expect(p.getByLabel('Šířka (mm)', { exact: true })).toHaveValue('1050');
  await expect(p.getByLabel('Výška (mm)', { exact: true })).toHaveValue('2300');
  await useTool(page, 'Stěna');
  await clickMm(page, 500, 0);
  await page.getByTestId('wall-detail-open').click();
  await page.getByTestId('wall-view-masonry').click();
  await page.getByRole('button', { name: /P1 · 1\s550 × 250/ }).click();
  await expect(page.getByText(/otvor 1\s050 × 2\s300 mm · dveře 900 × 2\s200/)).toBeVisible();
});
for (const [type, label] of [
  ['loadBearing', 'nosná stěna'],
  ['partition', 'příčka'],
] as const)
  test(label + ' přes T-spoj sdílí jeden plán', async ({ page }) => {
    await newProject(page);
    await drawTwoRooms(page);
    await selectMode(page);
    for (const x of [800, 4400]) {
      await clickMm(page, x, 0);
      await page.getByTestId('properties').getByLabel('Typ stěny').selectOption(type);
    }
    const open = page.getByTestId('wall-view-masonry');
    await page.getByTestId('wall-detail-open').click();
    await open.click();
    const d = page.getByRole('dialog', { name: 'Kladečský plán' });
    await expect(d.getByTestId('masonry-run')).toContainText('úseků 2');
    await expect(d).toContainText(/Stěna v ose 6\s000/);
    await d.getByLabel('Začátek stěny').selectOption('butt');
    await d.getByLabel('Konec stěny').selectOption('bond');
    await d.getByLabel('Vyrovnat krátké dořezy na tupo').check();
    await d.getByLabel('Řada věnce').selectOption('9');
    await d.getByText('Uložit ke stěně').click();
    await clickMm(page, 800, 0);
    await page.getByTestId('wall-detail-open').click();
    await open.click();
    await expect(d.getByLabel('Začátek stěny')).toHaveValue('butt');
    await expect(d.getByLabel('Konec stěny')).toHaveValue('bond');
    await expect(d.getByLabel('Vyrovnat krátké dořezy na tupo')).toBeChecked();
    await expect(d.getByLabel('Řada věnce')).toHaveValue('9');
  });
test('parapet je nad čistou podlahou, nezávisle na hloubce kabelu', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4200, 0],
    ],
    false,
  );
  await useTool(page, 'Otvor');
  await setOpeningKind(page, 'window');
  await clickMm(page, 2100, 0);
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const model = page.getByRole('dialog', { name: '3D náhled stavby' });
  await model.getByText(/Skladba podlahy a stropu/).click();
  await model.getByLabel('Tloušťka skladby (mm)').first().fill('230');
  await model.getByLabel(/Hloubka osy kabelu/).fill('80');
  await model.getByText('Uložit skladbu').click();
  await model.getByText('Zavřít').click();
  await useTool(page, 'Stěna');
  await clickMm(page, 500, 0);
  const height = page.getByTestId('properties').getByLabel('Výška (mm)', { exact: true });
  await height.fill('3250');
  await height.press('Enter');
  await page.getByTestId('wall-detail-open').click();
  await page.getByTestId('wall-view-masonry').click();
  const d = page.getByRole('dialog', { name: 'Kladečský plán' });
  await pickBlock(d.getByTestId('masonry-product'), 'Porfix P2-400 PDK 300');
  await expect(d.getByTestId('finished-floor')).toHaveAttribute('y1', '3020');
  await expect(d.getByText('13 řad', { exact: true })).toBeVisible();
  await d.getByLabel('Řada věnce').selectOption('13');
  await expect(d.getByLabel('Řada věnce').locator('option').last()).toHaveAttribute('value', '13');
  await d.getByRole('button', { name: /^P1 ·/ }).click();
  await expect(d.getByTestId('sill-level')).toContainText(
    /900 mm od čisté podlahy · 1\s130 mm od desky/,
  );
});
test('garáž má vlastní skladbu a společná stěna nabízí obě strany', async ({ page }) => {
  await newProject(page);
  await drawTwoRooms(page);
  await useTool(page, 'Místnost');
  await page.getByRole('button', { name: 'Najít všechny místnosti' }).click();
  await selectMode(page);
  await clickMm(page, 1000, 1500);
  await page.getByLabel('Název', { exact: true }).fill('Garáž');
  await page.getByLabel('Název', { exact: true }).press('Enter');
  await page.getByLabel('Vlastní skladba podlahy').check();
  const field = page.getByLabel('Tloušťka podlahy místnosti (mm)');
  await field.fill('120');
  await field.press('Enter');
  const ownCeiling = page.getByLabel('Vlastní skladba stropu');
  const ceiling = page.getByLabel('Tloušťka stropu místnosti (mm)');
  await ownCeiling.check();
  await ceiling.fill('180');
  await ceiling.press('Enter');
  await expect(field).toHaveValue('120');
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const model = page.getByRole('dialog', { name: '3D náhled stavby' });
  await model.getByText(/Skladba podlahy a stropu/).click();
  await model.getByLabel('Tloušťka skladby (mm)').first().fill('230');
  await model.getByLabel('Tloušťka skladby (mm)').last().fill('280');
  await model.getByText('Uložit skladbu').click();
  await expect(model.locator('canvas')).toBeVisible();
  await model.getByRole('checkbox', { name: 'Strop', exact: true }).check();
  await expect(model.getByText(/Garáž 180 mm/)).toBeVisible();
  await model.getByText('Zavřít').click();
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await expect(page.getByTestId('plan-stats')).toContainText('Místnosti: 2');
  await useTool(page, 'Otvor');
  await setOpeningKind(page, 'window');
  await clickMm(page, 2000, 1500);
  await selectMode(page);
  await clickMm(page, 2000, 1500);
  const selector = page.getByLabel('Podlaha pro výšku otvoru');
  await expect(selector.locator('option')).toHaveCount(3);
  await expect(page.getByTestId('properties')).toContainText('Od desky 1130 mm');
  await selector.selectOption({ label: 'Garáž · 120 mm' });
  await expect(page.getByTestId('properties')).toContainText('Od desky 1020 mm');
  await ribbonTab(page, 'Domů');
  const saved = page.waitForEvent('download');
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Uložit .edc' }).click();
  const buffer = await readFile((await (await saved).path())!);
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Vytvořit stavbu' }).click();
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 0');
  await page
    .getByTestId('open-input')
    .setInputFiles({ name: 'garaz.edc', mimeType: 'application/zip', buffer });
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 7');
  await selectMode(page);
  await clickMm(page, 1000, 1500);
  await expect(ceiling).toHaveValue('180');
  await ownCeiling.uncheck();
  await expect(page.getByText('Podle podlaží · 280 mm')).toBeVisible();
  await expect(field).toHaveValue('120');
  await useTool(page, 'Stěna');
  await clickMm(page, 2000, 300);
  await page.getByTestId('wall-detail-open').click();
  await page.getByTestId('wall-view-masonry').click();
  await page.getByRole('button', { name: /^P1 ·/ }).click();
  await expect(page.getByTestId('sill-level')).toContainText(/1\s020 mm od desky/);
});

test('kladečský plán přiblíží kolečko u kurzoru a jde přes celou obrazovku', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4200, 0],
    ],
    false,
  );
  await selectMode(page);
  await useTool(page, 'Stěna');
  await clickMm(page, 500, 0);
  await page.getByTestId('wall-detail-open').click();
  const d = page.getByRole('dialog', { name: 'Kladečský plán' });
  const svg = d.getByLabel('Rozložení tvárnic');
  const box = d.getByTestId('masonry-zoom-box');
  const value = d.getByTestId('masonry-zoom-value');
  await expect(value).toHaveText('celá stěna');
  await svg.scrollIntoViewIfNeeded();
  const width = async () => (await svg.boundingBox())!.width;
  const frame = (await box.boundingBox())!;
  const whole = await width();
  expect(whole).toBeLessThanOrEqual(frame.width);

  // bod stěny pod kurzorem zůstane na místě
  const x = frame.x + frame.width * 0.6;
  const share = async () => {
    const r = (await svg.boundingBox())!;
    return (x - r.x) / r.width;
  };
  const before = await share();
  await page.mouse.move(x, (await svg.boundingBox())!.y + 40);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -300);
  await expect.poll(width).toBeGreaterThan(whole * 3);
  expect(await share()).toBeCloseTo(before, 1);
  await expect(value).toContainText('%');

  // oddálení se zastaví na celé stěně
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 400);
  await expect(value).toHaveText('celá stěna');

  await d.getByTestId('masonry-full').click();
  const size = page.viewportSize()!;
  await expect.poll(async () => (await box.boundingBox())!.width).toBeGreaterThan(size.width * 0.9);
  expect((await box.boundingBox())!.height).toBeGreaterThan(size.height * 0.6);
  await d.getByTestId('masonry-zoom-in').click();
  await expect(value).toContainText('%');
  if (process.env['ZZ_FULL']) await page.screenshot({ path: process.env['ZZ_FULL'] });
  // Esc jen zmenší plán, okno zůstane otevřené
  await page.keyboard.press('Escape');
  await expect(d.getByTestId('masonry-full')).toHaveText('Celá obrazovka');
  await expect(d).toBeVisible();
  if (process.env['ZZ_FULL']) await page.screenshot({ path: process.env['ZZ_FULL'] + '.png' });
});

test('kabel vede kanálem ve tvárnicích a krabici jde posunout na jeho osu', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4200, 0],
    ],
    false,
  );
  await pickItem(page, 'GEN-SP-6');
  // tři polohy po 40 mm: při rozteči kanálů 125 mm aspoň jedna krabice osu kanálu mine
  for (const x of [1500, 2040, 2580]) await clickMm(page, x, 300);
  await selectMode(page);
  for (const x of [1500, 2040, 2580]) {
    await clickMm(page, x, 120);
    await page.getByLabel('Vedení kabelu').first().selectOption('ceilingConduit');
  }
  await page.keyboard.press('Escape');
  await useTool(page, 'Stěna');
  await clickMm(page, 500, 0);
  await page.getByTestId('wall-detail-open').click();
  const d = page.getByRole('dialog', { name: 'Kladečský plán' });
  await expect(d.getByTestId('channel-boxes')).toHaveCount(0);
  await pickBlock(d.getByTestId('masonry-product'), 'PORFIX AKU P20/1,8 PD 125');
  await expect(d.getByTestId('channel-boxes')).toBeVisible();
  await d.getByTestId('masonry-full').click();
  const boxes = d.getByTestId('channel-box');
  const devices = d.getByTestId('brick-device');
  await expect(boxes.first()).toBeVisible();
  if (process.env['ZZ_CH']) await page.screenshot({ path: process.env['ZZ_CH'] });
  const count = await boxes.count();
  const xs = () => devices.evaluateAll((l) => l.map((e) => e.getAttribute('cx')).join());
  const before = await xs();
  await boxes.first().getByRole('button', { name: 'Posunout krabici' }).click();
  await expect(boxes).toHaveCount(count - 1);
  expect(await xs()).not.toBe(before);
  if (process.env['ZZ_CH']) await page.screenshot({ path: process.env['ZZ_CH'] + '.png' });
});

test('objednávka zdiva: sdílení dořezů, palety a kusy po řadách', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4300, 0],
    ],
    false,
  );
  await page.keyboard.press('Escape');
  await clickMm(page, 500, 0);
  await page.getByTestId('wall-detail-open').click();
  const d = page.getByRole('dialog', { name: 'Kladečský plán' });
  await expect(d.getByTestId('masonry-order')).toContainText('po uložení plánu');
  await d.getByRole('button', { name: 'Uložit ke stěně' }).click();
  await page.getByTestId('wall-detail-open').click();
  const count = async () =>
    Number((await d.getByTestId('masonry-total').innerText()).match(/Objednat (\d+)/)![1]);
  const before = await count();
  await expect(d.getByTestId('masonry-saved')).toContainText('ušetřilo');
  await d.getByTestId('masonry-shareCuts').check();
  await expect(d.getByTestId('masonry-saved')).toContainText('šetří');
  expect(await count()).toBeLessThan(before);
  await d.getByTestId('masonry-spec').click();
  await d.getByTestId('masonry-palletPcs').fill('20');
  await d.getByTestId('masonry-palletPcs').press('Enter');
  await expect(d.getByTestId('masonry-total')).toContainText('palet:');
  await d.getByTestId('masonry-rows').click();
  await expect(d.getByRole('columnheader', { name: 'Odpad (m³)' })).toBeVisible();
  if (process.env['SHOT']) {
    await d.getByTestId('masonry-total').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env['SHOT']}-masonry.png` });
  }
});

test('Stavba – výkaz věnce přepočítá bednění a ocel z uložené řady', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [5000, 0],
    ],
    false,
  );
  await page.keyboard.press('Escape');
  await clickMm(page, 500, 0);
  await page.getByTestId('wall-detail-open').click();
  const d = page.getByRole('dialog', { name: 'Kladečský plán' });
  await d.getByLabel('Řada věnce').selectOption('5');
  await d.getByRole('button', { name: 'Uložit ke stěně' }).click();
  await page.getByTestId('area-plan').click();
  await page.getByTestId('ring-open').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('ring-page')).toBeVisible();
  await page.getByTestId('ring-example').click();
  await expect(page.getByTestId('ring-totals')).toContainText('36,8 m');
  await page.getByTestId('ring-example').click();
  await expect(page.getByTestId('steel-ringBars')).toHaveValue('');
  const totals = page.getByTestId('ring-totals');
  await expect(totals).toContainText('2,5 m²');
  await page.getByTestId('ring-inputs').click();
  for (const [key, value] of Object.entries({
    ringBars: 4,
    ringFaces: 1,
    ringBlockDepthMm: 50,
    stirrupStepMm: 250,
    stirrupLengthMm: 800,
  })) {
    const input = page.getByTestId('ring-' + key);
    await input.fill(String(value));
    await input.press('Enter');
  }
  await expect(totals).toContainText('1,25 m²');
  await expect(totals).toContainText('36,8 m');
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-venec.png' });
});
