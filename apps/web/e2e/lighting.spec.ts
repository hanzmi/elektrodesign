import { readFile } from 'node:fs/promises';
import { loadEdc } from '@ed/io';
import { test, expect, type Page } from '@playwright/test';
import {
  newProject,
  ribbonTab,
  leaveHome,
  drawPolyline,
  drawTwoRooms,
  pickItem,
  useTool,
  selectMode,
  clickMm,
  setOpeningKind,
  useWideFont,
} from './helpers';
async function setup(page: Page) {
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
  await page.getByTestId('guide-rooms').click();
  await page.keyboard.press('Escape');
  const open = async () => {
    await page.getByTestId('area-wiring').click();
    await page.getByRole('button', { name: 'Osvětlení', exact: true }).click();
  };
  await open();
  const map = page.getByTestId('lux-map');
  return { open, map };
}
test('osvětlení – jas pásku mění luxy, jmenovitý výkon přežije obnovení', async ({ page }) => {
  const { open, map } = await setup(page);
  const avg = page.locator('.lux-stats b').first();
  const read = async () => parseFloat((await avg.innerText()).replace(',', '.'));
  await page.getByText('+ LED pásek', { exact: true }).click();
  await map.click({ position: { x: 60, y: 120 } });
  await map.click({ position: { x: 280, y: 120 } });
  const input = page.getByLabel('Příkon (W/m)', { exact: true });
  await input.fill('16');
  await input.press('Enter');
  await page.getByText('Změnit konec').click();
  await map.click({ position: { x: 220, y: 170 } });
  await expect(page.getByLabel('Příkon (W/m)', { exact: true })).toHaveValue('16');
  const full = await read();
  expect(full).toBeGreaterThan(0);
  await page.getByText('50%', { exact: true }).click();
  expect(Math.abs((await read()) - full / 2)).toBeLessThan(0.11);
  await page.getByText('0%', { exact: true }).click();
  expect(await read()).toBe(0);
  await page.getByText('+ Svítidlo', { exact: true }).click();
  await map.click({ position: { x: 180, y: 200 } });
  expect(await read()).toBeGreaterThan(0);
  await page.locator('.lux').getByRole('button', { name: 'Zavřít', exact: true }).click();
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await open();
  await expect(input).toHaveValue('16');
  await expect(page.locator('.lux-row')).toHaveCount(2);
});
test('dva oddělené pásky – společný jas, délka, směr, tažení a Delete', async ({ page }) => {
  const { open, map } = await setup(page);
  const sources = page.getByTestId('lux-source');
  const change = async (name: string, v: string) => {
    const field = page.getByLabel(name, { exact: true });
    await field.fill(v);
    await field.press('Enter');
  };
  for (const y of [70, 200]) {
    await page.getByText('+ LED pásek', { exact: true }).click();
    await map.click({ position: { x: 70, y } });
    await map.click({ position: { x: 240, y } });
    await change('Délka (m)', '1');
    await change('Příkon (W/m)', '12');
  }
  await change('Směr (°)', '30');
  await expect(page.getByLabel('Směr (°)')).toHaveValue('30');
  await change('Celkem (W)', '18');
  await expect(page.getByLabel('Příkon (W/m)')).toHaveValue('18');
  await page.getByLabel('Spojit pásky').selectOption({ index: 1 });
  await page.getByLabel('Propojit i kabeláží').uncheck();
  await page.getByRole('button', { name: 'Spojit světlo' }).click();
  await page.getByRole('button', { name: 'Propojit kabeláží' }).click();
  await expect(page.getByText(/Pásky jsou propojené/)).toBeVisible();
  await expect(page.locator('.lux-row')).toHaveCount(1);
  await expect(page.locator('.lux-row')).toContainText('30 W');
  await page.getByText('50%', { exact: true }).click();
  await expect(page.locator('.lux-row')).toContainText('15 W');
  await page.locator('.lux').getByRole('button', { name: 'Zavřít', exact: true }).click();
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await open();
  await expect(page.locator('.lux-row')).toHaveCount(1);
  await expect(sources).toHaveCount(2);
  const circle = sources.first().locator('circle');
  const pos = (await circle.boundingBox())!;
  await page.mouse.move(pos.x + pos.width / 2, pos.y + pos.height / 2);
  await page.mouse.down();
  await page.mouse.move(pos.x + 60, pos.y + 30, { steps: 5 });
  await page.mouse.up();
  expect((await circle.boundingBox())!.x).toBeGreaterThan(pos.x + 30);
  await page.getByLabel('Délka (m)').focus();
  await page.keyboard.press('Delete');
  await expect(sources).toHaveCount(2);
  await sources.first().locator('text').click();
  await page.keyboard.press('Delete');
  await expect(sources).toHaveCount(1);
  await page.locator('.lux').getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(sources).toHaveCount(2);
  await page.getByRole('button', { name: 'Rozdělit světlo' }).click();
  await page.getByRole('button', { name: 'Rozdělit', exact: true }).click();
  await expect(page.locator('.lux-row')).toHaveCount(2);
});
test('editace parametrů kliknutím, numerickou klávesnicí a čárkou', async ({ page }) => {
  const { map } = await setup(page);
  await page.getByText('+ LED pásek', { exact: true }).click();
  await map.click({ position: { x: 80, y: 20 } });
  await map.click({ position: { x: 80, y: 250 } });
  const input = (name: string) => page.getByLabel(name, { exact: true });
  const length = input('Délka (m)'),
    power = input('Příkon (W/m)'),
    total = input('Celkem (W)');
  expect(await page.locator('.lux aside').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  const left = (await power.boundingBox())!,
    right = (await total.boundingBox())!;
  expect(left.x + left.width).toBeLessThan(right.x);
  await length.click();
  await page.keyboard.type('2,5');
  await page.keyboard.press('Enter');
  await expect(length).toHaveValue('2,5', { timeout: 1500 });
  await power.click();
  for (const k of ['Numpad1', 'Numpad4', 'NumpadDecimal', 'Numpad4', 'NumpadEnter'])
    await page.keyboard.press(k);
  await expect(total).toHaveValue('36', { timeout: 1500 });
  await total.click();
  await page.keyboard.type('30');
  await page.keyboard.press('Tab');
  await expect(power).toHaveValue('12', { timeout: 1500 });
  await length.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('50');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('místnosti');
  await expect(length).toHaveValue('2,5');
});
test('přichycení pásku, celkové lumeny a měřitelné kóty vývodu', async ({ page }) => {
  const { map } = await setup(page);
  await page.getByText('+ LED pásek', { exact: true }).click();
  await map.click({ position: { x: 120, y: 80 } });
  await map.click({ position: { x: 126, y: 220 } });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const change = async (name: string, n: string) => {
    await field(name).fill(n);
    await field(name).press('Enter');
  };
  await expect(field('Směr (°)')).toHaveValue('90');
  await change('Délka (m)', '1.5');
  await change('Celkový tok (lm)', '2400');
  await expect(field('Tok (lm/m)')).toHaveValue('1600');
  await map.click({ position: { x: 200, y: 3 } });
  await page.getByRole('button', { name: 'Upravit kótu Od stěny' }).click();
  await expect(field('Od stěny (mm)')).toBeFocused();
  await change('Od stěny (mm)', '500');
  await change('Od rohu (mm)', '1300');
  await expect(field('Y shora (mm)')).toHaveValue('500');
  await expect(field('Od rohu (mm)')).toHaveValue('1300');
  await expect(field('Délka (m)')).toHaveValue('1,5');
  await page.getByText('Rovnoběžně', { exact: true }).click();
  await expect(field('Směr (°)')).toHaveValue(/^(0|180)$/);
  await page.getByText('Kolmo', { exact: true }).click();
  await expect(field('Směr (°)')).toHaveValue('90');
});
test('CCT – samostatný tok, příkon a jas obou bílých kanálů', async ({ page }) => {
  const { open, map } = await setup(page);
  await page.getByText('+ CCT 24 V', { exact: true }).click();
  await map.click({ position: { x: 60, y: 120 } });
  await map.click({ position: { x: 280, y: 120 } });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const change = async (name: string, n: string) => {
    await field(name).fill(n);
    await field(name).press('Enter');
  };
  await change('Délka (m)', '1');
  await change('Teplá bílá (W/m)', '6');
  await change('Studená bílá (W/m)', '8');
  await change('Teplá bílá (lm/m)', '400');
  await change('Studená bílá (lm/m)', '1200');
  const output = page.locator('.lux-row');
  const avg = async () =>
    parseFloat((await page.locator('.lux-stats b').first().innerText()).replace(',', '.'));
  await expect(output).toContainText('14 W');
  const full = await avg();
  await field('Studená bílá 1').press('Home');
  await expect(output).toContainText('6 W · 400 lm');
  expect(Math.abs((await avg()) - full / 4)).toBeLessThan(0.11);
  await field('Teplá bílá 1').press('Home');
  expect(await avg()).toBe(0);
  await field('Studená bílá 1').press('End');
  await expect(output).toContainText('8 W');
  await page.getByText('50%', { exact: true }).click();
  await expect(output).toContainText('4 W · 600 lm');
  await page.locator('.lux').getByRole('button', { name: 'Zavřít', exact: true }).click();
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await open();
  await expect(field('Teplá bílá (lm/m)')).toHaveValue('400');
  await expect(field('Studená bílá (W/m)')).toHaveValue('8');
  await expect(output).toContainText('14 W');
});

test('spojené CCT pásky – teplá a studená bílá se regulují odděleně pro celou skupinu', async ({
  page,
}) => {
  const { map } = await setup(page);
  for (const y of [70, 200]) {
    await page.getByText('+ CCT 24 V', { exact: true }).click();
    await map.click({ position: { x: 70, y } });
    await map.click({ position: { x: 240, y } });
    await page.getByLabel('Délka (m)').fill('1');
    await page.getByLabel('Délka (m)').press('Enter');
  }
  const rows = page.locator('.lux-row');
  await expect(rows).toHaveCount(2);
  // nastavení vybraného pásku převezme celá skupina
  await page.getByLabel('Teplá bílá 2', { exact: true }).press('Home');
  await expect(rows.nth(0)).toContainText('10 W');
  await expect(rows.nth(1)).toContainText('5 W');
  await page.getByLabel('Spojit pásky').selectOption({ index: 1 });
  await page.getByLabel('Propojit i kabeláží').uncheck();
  await page.getByRole('button', { name: 'Spojit světlo' }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('10 W');
  const warm = page.getByLabel('Teplá bílá 1', { exact: true });
  const cool = page.getByLabel('Studená bílá 1', { exact: true });
  await expect(warm).toHaveValue('0');
  await warm.press('End');
  await expect(rows).toContainText('20 W');
  await cool.press('Home');
  await expect(rows).toContainText('10 W');
  await page.getByText('50%', { exact: true }).click();
  await expect(rows).toContainText('5 W');
  await expect(warm).toHaveValue('100');
  if (process.env['ZZ_MIX']) await rows.screenshot({ path: process.env['ZZ_MIX'] });
  await page.getByRole('button', { name: 'Rozdělit světlo' }).click();
  await page.getByRole('button', { name: 'Rozdělit', exact: true }).click();
  await expect(rows).toHaveCount(2);
  await expect(page.getByLabel('Studená bílá 2', { exact: true })).toHaveValue('0');
});

test('mapa osvětlení ukáže otvory ve stěnách místnosti a stěna pod nimi jde dál vybrat', async ({
  page,
}) => {
  const { open, map } = await setup(page);
  await page.locator('.lux').getByRole('button', { name: 'Zavřít', exact: true }).click();
  await useTool(page, 'Otvor');
  await setOpeningKind(page, 'window');
  await clickMm(page, 2000, 0);
  await setOpeningKind(page, 'door');
  await clickMm(page, 0, 1500);
  await clickMm(page, 1200, 3000);
  await selectMode(page);
  await clickMm(page, 1200, 3000);
  await page.getByRole('button', { name: 'Otočit stranu otevírání' }).click();
  await open();
  const openings = page.getByTestId('lux-opening');
  await expect(openings).toHaveCount(3);
  await expect(page.locator('.lux-opening.glazed')).toHaveCount(1);
  // křídlo se kreslí jen u dveří otevíraných do místnosti
  await expect(page.locator('.lux-opening path')).toHaveCount(1);
  await expect(page.locator('.lux-legend span')).toHaveText([
    'Okna a prosklené dveře',
    'Dveře a průchody',
  ]);
  await page.getByText('+ LED pásek', { exact: true }).click();
  await map.click({ position: { x: 70, y: 150 } });
  await map.click({ position: { x: 240, y: 150 } });
  if (process.env['ZZ_OPEN'])
    await page.locator('.lux-stage').screenshot({ path: process.env['ZZ_OPEN'] });
  const box = (await map.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 2);
  await expect(page.locator('.lux-wall.active')).toHaveCount(1);
});

test('osvětlení řadí podle českého názvu a zachová vybranou místnost', async ({ page }) => {
  await newProject(page);
  await drawTwoRooms(page);
  await useTool(page, 'Místnost');
  await page.getByRole('button', { name: 'Najít všechny místnosti' }).click();
  await selectMode(page);
  for (const [x, name] of [
    [1000, 'Chodba'],
    [4000, 'Hala'],
  ] as const) {
    await clickMm(page, x, 1500);
    const field = page.getByLabel('Název', { exact: true });
    await field.fill(name);
    await field.press('Enter');
  }
  await clickMm(page, 1000, 1500);
  await page.getByTestId('area-wiring').click();
  await page.getByRole('button', { name: 'Osvětlení', exact: true }).click();
  const rooms = page.getByRole('combobox', { name: 'Místnost', exact: true });
  await expect(rooms.locator('option')).toHaveText([/Hala/, /Chodba/]);
  await expect(rooms.locator('option:checked')).toHaveText(/Chodba/);

  await page.getByRole('dialog').getByRole('button', { name: 'Zavřít', exact: true }).click();
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1800, 1500);
  await selectMode(page);
  await clickMm(page, 1800, 1500);
  await expect(page.getByLabel('Vedení kabelu', { exact: true })).toBeVisible();
  await page.getByTestId('area-wiring').click();
  await page.getByRole('button', { name: 'Osvětlení', exact: true }).click();
  await expect(rooms.locator('option:checked')).toHaveText(/Chodba/);
  await rooms.selectOption({ index: 0 });
  await expect(rooms.locator('option:checked')).toHaveText(/Hala/);
});

test('vlastní CCT z e-shopu lze opakovaně umístit a uložit', async ({ page }) => {
  const { open, map } = await setup(page);
  await page.route('**/api/strip', (route) =>
    route.fulfill({
      json: {
        name: 'COB Dual',
        voltage: 24,
        cct: true,
        watts: 6,
        lumens: 600,
        coolWatts: 8,
        coolLumens: 900,
        priceCzk: 150,
      },
    }),
  );
  await page.getByText('+ Typ pásku').click();
  await page.getByLabel('Odkaz na e-shop').fill('https://shop.cz/test');
  await page.getByText('Načíst z e-shopu').click();
  await expect(page.getByLabel('Název pásku')).toHaveValue('COB Dual');
  await page.getByText('Uložit a umístit').click();
  for (const y of [70, 200]) {
    if (y === 200) await page.getByText('Umístit pásek', { exact: true }).click();
    await map.click({ position: { x: 70, y } });
    await map.click({ position: { x: 240, y } });
    await expect(page.locator('.lux aside h3').first()).toContainText('COB Dual');
    await expect(page.getByText(/150 Kč\/m · tento úsek/)).toBeVisible();
  }
  await page.locator('.lux').getByRole('button', { name: 'Zavřít', exact: true }).click();
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await open();
  await expect(page.getByLabel('Vlastní LED pásky')).toContainText('COB Dual');
  await page.locator('.strip-costs summary').click();
  await expect(page.locator('.strip-costs div')).toHaveCount(1);
  await expect(page.locator('.strip-costs strong')).toContainText('Kč');
  await expect(page.locator('.lux-row')).toHaveCount(2);
});

test('použitý pásek jde vyměnit za typ z e-shopu, délka zůstane a zpět vrátí původní', async ({
  page,
}) => {
  const { map } = await setup(page);
  await page.getByText('+ LED pásek', { exact: true }).click();
  await map.click({ position: { x: 70, y: 90 } });
  await map.click({ position: { x: 240, y: 90 } });
  const length = await page.getByLabel('Délka (m)').inputValue();
  await page.route('**/api/strip', (route) =>
    route.fulfill({
      json: {
        name: 'COB Dual',
        voltage: 24,
        cct: true,
        watts: 6,
        lumens: 600,
        coolWatts: 8,
        coolLumens: 900,
        priceCzk: 150,
      },
    }),
  );
  await page.getByText('+ Typ pásku').click();
  await page.getByLabel('Odkaz na e-shop').fill('https://shop.cz/test');
  await page.getByText('Načíst z e-shopu').click();
  await expect(page.getByLabel('Název pásku')).toHaveValue('COB Dual');
  await page.getByText('Uložit pro výměnu vybraného').click();
  await expect(page.getByTestId('strip-swap-next')).toContainText('COB Dual');
  if (process.env['ZZ_SWAP']) await page.screenshot({ path: process.env['ZZ_SWAP'] });
  await page.getByTestId('strip-swap-apply').click();
  const title = page.locator('.lux aside h3').first();
  await expect(title).toContainText('COB Dual');
  await expect(page.locator('.lux-row')).toHaveCount(1);
  await expect(page.getByLabel('Délka (m)')).toHaveValue(length);
  await expect(page.getByLabel('Příkon (W/m)', { exact: true })).toHaveValue('14');
  await expect(page.getByLabel('Tok (lm/m)', { exact: true })).toHaveValue('1500');
  await page.locator('.lux').getByText('Zpět', { exact: true }).click();
  await expect(title).toContainText('Pásek od vývodu');
  await expect(page.getByLabel('Délka (m)')).toHaveValue(length);
});

test('součet obou kanálů z e-shopu se předvyplní napůl a formulář to řekne', async ({ page }) => {
  await setup(page);
  await page.route('**/api/strip', (route) =>
    route.fulfill({
      json: {
        name: 'CCT 1808',
        voltage: 24,
        cct: true,
        totalWatts: 20,
        lumens: 1000,
        coolLumens: 1100,
        priceCzk: 390,
      },
    }),
  );
  await page.getByText('+ Typ pásku').click();
  await page.getByLabel('Odkaz na e-shop').fill('https://shop.cz/test');
  await page.getByText('Načíst z e-shopu').click();
  await expect(page.locator('.strip-form [role=status]')).toContainText(
    'jen součet obou kanálů (20 W/m), rozdělil jsem ho napůl',
  );
  const watts = page.getByLabel('Příkon (W/m)');
  await expect(watts.first()).toHaveValue('10');
  await expect(watts.last()).toHaveValue('10');
  const lumens = page.getByLabel('Tok (lm/m)');
  await expect(lumens.first()).toHaveValue('1000');
  await expect(lumens.last()).toHaveValue('1100');
  await expect(page.getByLabel('Cena (Kč/m) · volitelné')).toHaveValue('390');
  if (process.env['ZZ_SHOT']) await page.screenshot({ path: process.env['ZZ_SHOT'] });
});

test('mapa osvětlení pod kurzorem neposkočí, když se objeví hodnota v bodě', async ({ page }) => {
  await useWideFont(page);
  const { map } = await setup(page);
  await page.getByText('+ LED pásek', { exact: true }).click();
  await map.click({ position: { x: 120, y: 80 } });
  await map.click({ position: { x: 126, y: 220 } });
  await page.mouse.move(5, 5);
  const before = await map.boundingBox();
  for (const [x, y] of [
    [126, 150],
    [500, 380],
  ] as const) {
    await map.hover({ position: { x, y } });
    await expect(page.locator('.lux')).toContainText('lx v bodě');
    expect(await map.boundingBox()).toEqual(before);
  }
});

test('odrazy, nepřímé světlo, křivka IES a předpoklady místnosti', async ({ page }) => {
  const { map } = await setup(page);
  const avg = page.locator('.lux-stats b').first();
  const read = async () => parseFloat((await avg.innerText()).replace(/\s/g, '').replace(',', '.'));
  await page.getByText('+ Svítidlo', { exact: true }).click();
  await map.click({ position: { x: 180, y: 160 } });
  const direct = await read();
  await page.getByTestId('lux-reflections').check();
  await expect.poll(read).toBeGreaterThan(direct);
  await page.getByTestId('lux-model').getByText('Odrazivost a propustnost').click();
  await page.getByLabel('Strop (%)').fill('0');
  await page.getByLabel('Strop (%)').press('Enter');
  const dark = await read();
  await page.getByTestId('lux-up').check();
  await expect.poll(read).toBeLessThan(dark);
  await page.getByTestId('lux-up').uncheck();

  const gamma = [0, 20, 40, 60, 90];
  const ies = [
    'IESNA:LM-63-2002',
    '[LUMINAIRE] Zkušební kužel',
    'TILT=NONE',
    `1 -1 1 ${gamma.length} 1 1 2 0 0 0`,
    '1 1 9',
    gamma.join(' '),
    '0',
    '900 800 400 50 0',
  ].join('\r\n');
  await page.getByTestId('lux-curve-input').setInputFiles({
    name: 'kuzel.ies',
    mimeType: 'text/plain',
    buffer: Buffer.from(ies),
  });
  await expect(page.getByTestId('lux-curve-info')).toContainText('Zkušební kužel');
  await page.getByTestId('lux-curve-input').setInputFiles({
    name: 'vadny.ldt',
    mimeType: 'text/plain',
    buffer: Buffer.from('nesmysl'),
  });
  await expect(page.getByTestId('lux-curve').getByRole('alert')).toContainText('není IES');
  await expect(page.getByTestId('lux-daylight')).toBeDisabled();
});

test('denní světlo oknem je v procentech a u okna je ho víc', async ({ page }) => {
  const { open } = await setup(page);
  await page.locator('.lux').getByRole('button', { name: 'Zavřít', exact: true }).click();
  await useTool(page, 'Otvor');
  await setOpeningKind(page, 'window');
  await clickMm(page, 2000, 0);
  await selectMode(page);
  await open();
  await page.getByTestId('lux-daylight').check();
  const stats = page.locator('.lux-stats b');
  await expect(stats.first()).toContainText('%');
  const read = async (i: number) =>
    parseFloat((await stats.nth(i).innerText()).replace(/\s/g, '').replace(',', '.'));
  expect(await read(2)).toBeGreaterThan((await read(1)) * 3);
  expect(await read(2)).toBeLessThan(50);
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-day.png` });
});

test('světelná scéna: uložení jasu, doba svícení a použití po otevření', async ({ page }) => {
  const { open, map } = await setup(page);
  await page.getByText('+ Svítidlo', { exact: true }).click();
  await map.click({ position: { x: 180, y: 160 } });
  const level = page.getByLabel('Jas 1');
  await level.fill('40');
  await page.getByTestId('lux-scene-add').click();
  const hours = page.getByTestId('lux-scene-hours');
  await hours.fill('1000');
  await hours.press('Enter');
  await expect(page.getByTestId('lux-year')).toContainText('4 kWh');
  await page.getByTestId('lux-reflections').check();
  await expect(page.getByTestId('lux-quality')).toContainText('Rovnoměrnost U₀: 0,');
  await expect(page.getByTestId('lux-quality')).toContainText('Chybí u 1 světel');
  if (process.env['SHOT']) {
    await page.getByTestId('lux-year').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env['SHOT']}-scene.png` });
  }
  await page.locator('.lux').getByRole('button', { name: 'Zavřít', exact: true }).click();
  await open();
  await expect(level).toHaveValue('100');
  await page.getByTestId('lux-scene-apply').click();
  await expect(level).toHaveValue('40');
});

test('zádveří: dva pásky 2,5 m po 8 W/m, dopad spojení, náhled nemění projekt, smazání a Zpět', async ({
  page,
}) => {
  const { open, map } = await setup(page);
  const lux = page.locator('dialog.lux');
  const change = async (name: string, v: string) => {
    const field = page.getByLabel(name, { exact: true });
    await field.fill(v);
    await field.press('Enter');
  };
  for (const y of [70, 200]) {
    await page.getByText('+ LED pásek', { exact: true }).click();
    await map.click({ position: { x: 60, y } });
    await map.click({ position: { x: 240, y } });
    await change('Délka (m)', '2,5');
    await change('Příkon (W/m)', '8');
  }
  await expect(lux.getByTestId('lux-summary')).toContainText('2,5 m × 8 W/m = 20 W · 2 000 lm');
  const rows = page.locator('.lux-row');
  const group = lux.getByTestId('lux-group');
  await expect(group.getByTestId('lux-segment')).toContainText('Napájecí kanál: chybí');

  // dopad je vidět předem, Zrušit nic nezmění
  await page.getByLabel('Spojit pásky').selectOption({ index: 1 });
  const impact = lux.getByTestId('lux-impact');
  await expect(impact).toContainText('počet úseků 2 · 40 W');
  await expect(impact).toContainText(/Úsek \d se zapojí za úsek \d/);
  if (process.env['SHOT']) {
    await impact.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env['SHOT']}/lux-spojeni.png` });
  }
  await impact.getByRole('button', { name: 'Zrušit' }).click();
  await expect(rows).toHaveCount(2);
  await page.getByLabel('Spojit pásky').selectOption({ index: 1 });
  await impact.getByRole('button', { name: 'Spojit světlo' }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('40 W');
  await expect(lux.locator('.lux-stats')).toContainText('40 W');
  await expect(group).toContainText('zapojeno za úsek');

  const save = async () => {
    await lux.getByRole('button', { name: 'Zavřít', exact: true }).click();
    const saved = page.waitForEvent('download');
    await ribbonTab(page, 'Domů');
    await page.getByRole('button', { name: 'Uložit .edc' }).click();
    const { project } = loadEdc(await readFile((await (await saved).path())!));
    await leaveHome(page);
    return project;
  };
  const before = await save();
  expect(Object.values(before.connections)).toHaveLength(1);
  await open();
  await page.getByText('50%', { exact: true }).click();
  await expect(rows).toContainText('20 W');
  await expect(lux.locator('.lux-stats')).toContainText('20 W');
  // mapa, výsledky, regulace i vlastnosti jsou vidět najednou
  await expect(map).toBeInViewport();
  await expect(lux.locator('.lux-stats')).toBeInViewport();
  await expect(lux.getByTestId('lux-title')).toBeInViewport();
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}/lux-nahled.png` });
  // regulace je jen náhled: uložená stavba zůstane stejná
  const after = await save();
  expect(after.devices).toEqual(before.devices);
  expect(after.connections).toEqual(before.connections);
  expect(after.cables).toEqual(before.cables);
  await open();
  await expect(rows).toContainText('40 W');

  const sources = page.getByTestId('lux-source');
  await sources.last().locator('text').click();
  await page.keyboard.press('Delete');
  await expect(sources).toHaveCount(1);
  await lux.getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(sources).toHaveCount(2);
  await expect(group).toContainText('zapojeno za úsek');
  await expect(rows).toContainText('40 W');

  // rozdělení řekne, že kabeláž zůstane
  await page.getByRole('button', { name: 'Rozdělit světlo' }).click();
  await expect(impact).toContainText('Kabeláž se nezmění');
  await page.getByRole('button', { name: 'Rozdělit', exact: true }).click();
  await expect(rows).toHaveCount(2);
});
