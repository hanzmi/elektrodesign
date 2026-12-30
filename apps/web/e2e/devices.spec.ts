import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Page, expect, test } from '@playwright/test';
import {
  clickMm,
  ctrlClickMm,
  drawPolyline,
  newProject,
  pickItem,
  ribbonTab,
  screen,
  selectMode,
  setOpeningKind,
  showCatalog,
  useTool,
  openView,
} from './helpers';

const room = (page: Page) =>
  drawPolyline(
    page,
    [
      [0, 0],
      [4000, 0],
      [4000, 3000],
      [0, 3000],
    ],
    true,
  );

const stats = (page: Page) => page.getByTestId('plan-stats');

test.describe('prvky z katalogu (M2)', () => {
  test.beforeEach(async ({ page }) => {
    await newProject(page);
    await room(page);
  });

  test('přetažení z katalogu: nad půdorysem je vidět značka jako ve výkresu', async ({ page }) => {
    await showCatalog(page);
    const tile = page.locator('[data-testid="catalog-item"][data-code="GEN-ZAS-1"]');
    const editor = page.getByTestId('editor');
    const p = await screen(page, 2000, 120);
    const dt = await page.evaluateHandle(() => new DataTransfer());
    await tile.dispatchEvent('dragstart', { dataTransfer: dt });
    // uprostřed místnosti daleko od stěny: značka je vidět, ale červeně (sem nejde)
    const mid = await screen(page, 2000, 1500);
    await editor.dispatchEvent('dragover', { dataTransfer: dt, clientX: mid.x, clientY: mid.y });
    await expect(editor).toHaveAttribute('data-ghost', '1');
    await expect(editor).toHaveAttribute('data-ghost-invalid', 'true');
    await editor.dispatchEvent('dragover', { dataTransfer: dt, clientX: p.x, clientY: p.y });
    // náhled značky přichycené ke stěně, ještě nic nevloženo
    await expect(editor).toHaveAttribute('data-ghost', '1');
    await expect(editor).toHaveAttribute('data-ghost-invalid', 'false');
    await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 0');
    await editor.dispatchEvent('drop', { dataTransfer: dt, clientX: p.x, clientY: p.y });
    await tile.dispatchEvent('dragend', { dataTransfer: dt });
    await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 1');
    await expect(editor).toHaveAttribute('data-ghost', '0');
  });

  test('značka se při přiblížení zmenší až na skutečnou velikost prvku', async ({ page }) => {
    await pickItem(page, 'GEN-ZAS-1');
    await clickMm(page, 2000, 120);
    await expect(stats(page)).toContainText('Prvky: 1');
    await selectMode(page);
    const selected = page.getByTestId('device-connect');
    // v oddáleném pohledu zabírá značka 240 mm od líce
    await clickMm(page, 2000, 300);
    await expect(selected).toBeVisible();
    await clickMm(page, 2000, 2000);
    await expect(selected).toBeHidden();
    const at = await screen(page, 2000, 140);
    await page.mouse.move(at.x, at.y);
    const scale = async () => Number(await page.getByTestId('editor').getAttribute('data-scale'));
    while ((await scale()) < 0.6) {
      const before = await scale();
      await page.mouse.wheel(0, -200);
      await expect.poll(scale).toBeGreaterThan(before);
    }
    // stejné místo už je vedle značky, u stěny se prvek vybere dál
    await clickMm(page, 2000, 300);
    await expect(selected).toBeHidden();
    await clickMm(page, 2000, 140);
    await expect(selected).toBeVisible();
  });

  test('elektroměrový pilíř se vloží mimo dům a ve 3D stojí na zemi', async ({ page }) => {
    await pickItem(page, 'GEN-RE');
    await clickMm(page, 5200, 1500);
    await expect(page.getByRole('alert')).toContainText('Nástěnný prvek umístěte k líci stěny');
    await pickItem(page, 'GEN-RE-PILIR');
    await clickMm(page, 5200, 1500);
    await expect(stats(page)).toContainText('Prvky: 1');
    await selectMode(page);
    await clickMm(page, 5200, 1500);
    await expect(page.getByTestId('device-item')).toHaveText('Elektroměrový pilíř (volně stojící)');
    await expect(page.getByTestId('device-bound')).toHaveText('Volně');
    await expect(page.getByTestId('device-height')).toHaveCount(0);
    await expect(page.getByTestId('panel-open-view')).toBeVisible();
    await page.getByRole('button', { name: '3D', exact: true }).click();
    const pin = page.getByTestId('cabinet-pin');
    await expect(pin).toHaveCount(1);
    await expect(pin).not.toContainText('?');
  });

  test('C3/C4/C5/C9: zásuvky na líc, světlo na strop, rámeček a zpět', async ({ page }) => {
    await showCatalog(page);
    await page.getByTestId('catalog-search').fill('jednonásobná');
    await pickItem(page, 'GEN-ZAS-1');
    await expect(page.getByRole('button', { name: 'Prvek', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await clickMm(page, 1000, 300);
    await clickMm(page, 1500, 300);
    await expect(stats(page)).toContainText('Prvky: 2');
    // nástěnný prvek uprostřed místnosti se odmítne s důvodem
    await clickMm(page, 2000, 1500);
    await expect(page.getByRole('alert')).toContainText('Nástěnný prvek umístěte k líci stěny');
    await expect(stats(page)).toContainText('Prvky: 2');

    await showCatalog(page);
    await page.getByTestId('catalog-search').fill('');
    await pickItem(page, 'GEN-SV-STROP');
    await clickMm(page, 2000, 1500);
    await expect(stats(page)).toContainText('Prvky: 3');

    // výběr zásuvky: položka a výchozí výška 300 mm
    await selectMode(page);
    await clickMm(page, 1000, 200);
    await expect(page.getByTestId('device-item')).toHaveText('Zásuvka 230 V 16 A jednonásobná');
    await expect(page.getByTestId('device-height')).toHaveValue('300');
    await expect(page.getByTestId('device-bound')).toHaveText('Na líci stěny');

    // Shift + klik na druhou → rámeček
    await page.keyboard.down('Shift');
    await clickMm(page, 1500, 200);
    await page.keyboard.up('Shift');
    await expect(page.getByTestId('multi')).toContainText('Vybráno prvků: 2');
    await page.getByTestId('frame-horizontal').click();
    await expect(page.getByTestId('properties')).toContainText('Prvků v rámečku: 2');

    // jeden krok zpět rámeček rozloží, další vrátí vložení světla
    await page.keyboard.press('Control+z');
    await expect(page.getByText('Prvků v rámečku')).toHaveCount(0);
    await page.keyboard.press('Control+z');
    await expect(stats(page)).toContainText('Prvky: 2');
  });

  test('rámeček přetažením: položením vedle se sloučí, jiná řada ne, tažením ven vypadne', async ({
    page,
  }) => {
    const bound = page.getByTestId('device-bound');
    await pickItem(page, 'GEN-ZAS-1');
    await clickMm(page, 1000, 300);
    // spínač těsně vpravo od zásuvky → 2× rámeček
    await pickItem(page, 'GEN-SP-1');
    await clickMm(page, 1200, 300);
    await expect(stats(page)).toContainText('Prvky: 2');
    // a další zásuvka vpravo od vypínače (značky se v rámečku kreslí vedle sebe po 240 mm)
    await pickItem(page, 'GEN-ZAS-2');
    await clickMm(page, 1350, 300);
    // vlastní položka z jiné řady (CSV) vedle rámečku: vloží se samostatně s vysvětlením
    await page
      .getByTestId('catalog-csv-input')
      .setInputFiles(
        fileURLToPath(new URL('../../../fixtures/catalog/vlastni-polozky.csv', import.meta.url)),
      );
    await pickItem(page, 'X-ZAS-1');
    await clickMm(page, 1500, 300);
    await expect(page.getByRole('alert')).toContainText('jiné řady');
    await expect(stats(page)).toContainText('Prvky: 4');

    await selectMode(page);
    // rámeček 3×: zásuvka 1000, vypínač 1071, zásuvka 1142 mm; na výkrese po 240 mm kolem středu
    await clickMm(page, 1071, 200);
    await expect(bound).toHaveText('V rámečku');
    await page.getByRole('button', { name: 'Vybrat rámeček' }).click();
    await expect(page.getByTestId('properties')).toContainText('Prvků v rámečku: 3');
    await clickMm(page, 1500, 200);
    await expect(bound).toHaveText('Na líci stěny');

    // první zásuvku vytáhneme z rámečku dál po stěně
    const from = await screen(page, 831, 200);
    const to = await screen(page, 2500, 200);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await clickMm(page, 2500, 200);
    await expect(bound).toHaveText('Na líci stěny');
    await selectMode(page);
    await clickMm(page, 1106, 200);
    await expect(bound).toHaveText('V rámečku');
    await page.getByRole('button', { name: 'Vybrat rámeček' }).click();
    await expect(page.getByTestId('properties')).toContainText('Prvků v rámečku: 2');

    // jedno zpět vrátí zásuvku do rámečku
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+z');
    await clickMm(page, 831, 200);
    await expect(bound).toHaveText('V rámečku');
  });

  test('C6: okenní kontakt u okna; po smazání okna zůstane na stěně', async ({ page }) => {
    await useTool(page, 'Otvor');
    await setOpeningKind(page, 'window');
    await clickMm(page, 2000, 0);
    await pickItem(page, 'GEN-OKNO-KONTAKT');
    await clickMm(page, 2300, 250);
    await expect(stats(page)).toContainText('Prvky: 1');
    await selectMode(page);
    await clickMm(page, 2300, 150);
    await expect(page.getByTestId('device-bound')).toHaveText('Navázáno na okno');

    await clickMm(page, 2000, 0);
    await page.keyboard.press('Delete');
    await expect(stats(page)).toContainText('Otvory: 0');
    await clickMm(page, 2300, 150);
    await expect(page.getByTestId('device-bound')).toHaveText('Na líci stěny');
  });

  test('C7: žaluzie z kódu okna jako návrh ke kontrole', async ({ page }) => {
    await useTool(page, 'Otvor');
    await setOpeningKind(page, 'window');
    await clickMm(page, 2000, 0);
    await selectMode(page);
    await clickMm(page, 2000, 0);
    await page.getByLabel('Kód žaluzie (např. r.02)').fill('r.01');
    await page.getByLabel('Kód žaluzie (např. r.02)').press('Enter');
    await showCatalog(page);
    await page.getByTestId('propose-blinds').click();
    await expect(stats(page)).toContainText('Prvky: 1');
    await expect(page.getByTestId('review-panel')).toContainText('Prvek r.01');
    await expect(page.getByTestId('review-panel')).toContainText('Kód žaluzie r.01 u okna');
    // druhý návrh nic nezdvojí
    await showCatalog(page);
    await page.getByTestId('propose-blinds').click();
    await expect(page.getByTestId('catalog-report')).toContainText('Žádné okno');
    await expect(stats(page)).toContainText('Prvky: 1');
  });

  test('C2/C8: vlastní položky z CSV a soupis prvků do XLSX', async ({ page }) => {
    const csv = fileURLToPath(
      new URL('../../../fixtures/catalog/vlastni-polozky.csv', import.meta.url),
    );
    await showCatalog(page);
    await page.getByTestId('catalog-csv-input').setInputFiles(csv);
    await expect(page.getByTestId('catalog-report')).toContainText('Přidáno 3 položek z CSV.');
    await expect(page.getByTestId('catalog-report')).toContainText(
      'Řádek 4 (category): „letadlo“ není povolená hodnota.',
    );
    await pickItem(page, 'X-ZAS-1');
    await clickMm(page, 1000, 300);
    await pickItem(page, 'GEN-ZAS-1');
    await clickMm(page, 3000, 300);
    await expect(stats(page)).toContainText('Prvky: 2');

    const download = page.waitForEvent('download');
    await ribbonTab(page, 'Exporty');
    await page.getByTestId('export-bom').click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('soupis-prvku.xlsx');
    const bytes = readFileSync((await file.path())!);
    // ZIP (Office Open XML)
    expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');
    expect(bytes.includes(Buffer.from('xl/worksheets/sheet1.xml'))).toBe(true);
  });
});

test('nabídka elektroprvku vloží stejný typ jednou a smaže cílový prvek', async ({ page }) => {
  await newProject(page);
  await room(page);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 300);
  await selectMode(page);
  const at = await screen(page, 1000, 200);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  const menu = page.getByTestId('object-menu');
  await menu.getByRole('menuitem', { name: 'Vložit stejný typ' }).click();
  await expect(page.getByTestId('device-repeat')).toBeVisible();
  await clickMm(page, 2400, 300);
  await expect(stats(page)).toContainText('Prvky: 2');
  await expect(page.getByTestId('device-repeat')).toHaveCount(0);
  await clickMm(page, 3400, 300);
  await expect(stats(page)).toContainText('Prvky: 2');
  await clickMm(page, 2400, 200);
  const bar = page.getByTestId('device-toolbar');
  await bar.getByRole('button', { name: 'Připojit k' }).click();
  await bar.getByRole('button', { name: 'Skrýt připojení' }).click();
  await expect(page.getByTestId('connect-popover')).toHaveCount(0);
  await bar.getByRole('button', { name: 'Smazat' }).click();
  await expect(stats(page)).toContainText('Prvky: 1');
  await page.keyboard.press('Control+z');
  await expect(stats(page)).toContainText('Prvky: 2');
});

test('lišta volně umístěného prvku nezakrývá kóty od stěn a kóta jde upravit', async ({ page }) => {
  await newProject(page);
  await room(page);
  const scale = Number(await page.getByTestId('editor').getAttribute('data-scale'));
  // popisek svislé kóty vyjde 74 px nad prvek, tedy tam, kde lišta bývá
  const y = Math.round(150 + 148 / scale);
  await pickItem(page, 'GEN-LED24-CCT');
  await clickMm(page, 2000, y);
  await selectMode(page);
  await clickMm(page, 2000, y);
  const bar = (await page.getByTestId('device-toolbar').boundingBox())!;
  if (process.env['ZZ_BAR']) await page.screenshot({ path: process.env['ZZ_BAR'] });
  const at = await screen(page, 2000, y);
  expect(bar.x + bar.width).toBeLessThan(at.x);
  expect(bar.y + bar.height).toBeLessThan(at.y - 30);
  await page.mouse.click(at.x + 52, at.y - 74);
  const input = page.getByTestId('dimension-input');
  await expect(input).toBeVisible();
  await input.fill('500');
  await input.press('Enter');
  await expect(input).toHaveCount(0);
  const moved = (await page.getByTestId('device-toolbar').boundingBox())!;
  expect(Math.abs(moved.y - bar.y)).toBeGreaterThan(20);
});

test('řada zásuvek nejprve ověří směr, vloží dvě zásuvky a vrátí je jedním krokem', async ({
  page,
}) => {
  await newProject(page);
  await room(page);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 300);
  await selectMode(page);
  await clickMm(page, 1000, 200);
  await page.getByRole('button', { name: 'Řada zásuvek' }).click();
  const insert = page.getByRole('button', { name: 'Vložit řadu' });
  await page.getByLabel('Počet nových zásuvek').fill('2');
  await page.getByLabel('Rozteč os (mm)').fill('800');
  await page.getByLabel('Výška nových zásuvek').fill('450');
  await page.getByLabel('Obrátit směr').check();
  await expect(insert).toBeDisabled();
  await expect(stats(page)).toContainText('Prvky: 1');
  await page.getByLabel('Obrátit směr').uncheck();
  await expect(page.getByText(/délka řady 1600 mm/)).toBeVisible();
  await insert.click();
  await expect(stats(page)).toContainText('Prvky: 3');
  await clickMm(page, 2600, 200);
  await expect(page.getByTestId('device-height')).toHaveValue('450');
  await page.keyboard.press('Control+z');
  await expect(stats(page)).toContainText('Prvky: 1');
});

test('rovnoměrná řada respektuje oba odstupy a původní zásuvku', async ({ page }) => {
  await newProject(page);
  await room(page);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 300);
  await selectMode(page);
  await clickMm(page, 1000, 200);
  await page.getByRole('button', { name: 'Řada zásuvek' }).click();
  await page.getByLabel('Rovnoměrně po celé stěně').check();
  await page.getByLabel('Počet nových zásuvek').fill('3');
  const start = page.getByLabel('Odstup od začátku');
  await start.fill('1000');
  const insert = page.getByRole('button', { name: 'Vložit řadu' });
  await expect(insert).toBeDisabled();
  const avoid = page.getByLabel('Automaticky se vyhnout překážkám');
  await avoid.check();
  await expect(page.getByText(/Upravené polohy/)).toContainText('1200');
  await expect(insert).toBeEnabled();
  await avoid.uncheck();
  await expect(insert).toBeDisabled();
  await start.fill('600');
  await page.getByLabel('Odstup od konce').fill('800');
  await expect(page.getByText(/rozteč os 1300 mm/)).toBeVisible();
  await insert.click();
  await expect(stats(page)).toContainText('Prvky: 4');
  await page.keyboard.press('Control+z');
  await expect(stats(page)).toContainText('Prvky: 1');
});

test('ruční posun v náhledu řady kontroluje kolize a uloží se až potvrzením', async ({ page }) => {
  await newProject(page);
  await room(page);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 300);
  await selectMode(page);
  await clickMm(page, 1000, 200);
  await page.getByRole('button', { name: 'Řada zásuvek' }).click();
  const insert = page.getByRole('button', { name: 'Vložit řadu' });
  const drag = async (x: number) => {
    const from = await screen(page, 2000, 100);
    const to = await screen(page, x, 400);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
  };
  await drag(1100);
  await expect(insert).toBeDisabled();
  await page.getByRole('button', { name: 'Obnovit vypočtené polohy' }).click();
  await drag(1550);
  await expect(stats(page)).toContainText('Prvky: 1');
  await insert.click();
  await expect(stats(page)).toContainText('Prvky: 3');
  await clickMm(page, 1550, 100);
  await expect(page.getByTestId('device-height')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(stats(page)).toContainText('Prvky: 1');
});

test('kóty řady upraví rozteč, odmítnou překrytí a dovolí zrušit změnu', async ({ page }) => {
  await newProject(page);
  await room(page);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 300);
  await selectMode(page);
  await clickMm(page, 1000, 200);
  await page.getByRole('button', { name: 'Řada zásuvek' }).click();
  const dims = page.locator('.socket-dims');
  const input = dims.getByRole('textbox');
  const labels = dims.getByRole('button');
  await expect(labels).toHaveText(['1000 mm', '1000 mm', '1000 mm']);
  await labels.nth(1).click();
  await input.fill('150');
  await input.press('Enter');
  await expect(dims.getByRole('alert')).toBeVisible();
  await input.fill('750');
  await input.press('Enter');
  await expect(labels).toHaveText(['1000 mm', '750 mm', '1250 mm']);
  await labels.nth(1).click();
  await input.fill('650');
  await dims.getByRole('button', { name: /levou/ }).click();
  await input.press('Enter');
  await expect(labels).toHaveText(['1100 mm', '650 mm', '1250 mm']);
  await labels.last().click();
  await input.fill('600');
  await input.press('Escape');
  await expect(labels.last()).toHaveText('1250 mm');
  await page.getByRole('button', { name: 'Vložit řadu' }).click();
  await clickMm(page, 2750, 100);
  await expect(page.getByTestId('device-height')).toBeVisible();
});

test('kóta posune vybraný vypínač vůči zásuvce a Ctrl+Z vrátí jeho polohu', async ({ page }) => {
  await newProject(page);
  await room(page);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 300);
  await pickItem(page, 'GEN-SP-1');
  await clickMm(page, 2500, 300);
  await selectMode(page);
  await clickMm(page, 2500, 200);
  const dims = page.locator('.socket-dims');
  const input = dims.getByRole('textbox');
  const labels = dims.getByRole('button');
  await expect(labels).toHaveText(['1500 mm', '1500 mm']);
  await labels.first().click();
  await input.fill('80');
  await input.press('Enter');
  await expect(dims.getByRole('alert')).toBeVisible();
  await input.fill('1250');
  await input.press('Enter');
  await expect(labels).toHaveText(['1250 mm', '1750 mm']);
  await page.keyboard.press('Control+z');
  await expect(labels).toHaveText(['1500 mm', '1500 mm']);
  await clickMm(page, 1000, 200);
  await labels.first().click();
  await input.fill('800');
  await input.press('Enter');
  await expect(labels).toHaveText(['800 mm', '1700 mm']);
  await labels.last().click();
  await input.fill('1200');
  await dims.getByRole('button', { name: /pravou/ }).click();
  await input.press('Enter');
  await expect(labels).toHaveText(['800 mm', '1200 mm']);
  await clickMm(page, 2000, 200);
  await expect(labels).toHaveText(['1200 mm', '2000 mm']);
});

test('kóta posune celý rámeček a odmítne přesah krajního člena', async ({ page }) => {
  await newProject(page);
  await room(page);
  for (const [code, x] of [
    ['GEN-ZAS-1', 1000],
    ['GEN-SP-1', 1200],
    ['GEN-ZAS-2', 1350],
  ] as const) {
    await pickItem(page, code);
    await clickMm(page, x, 300);
  }
  await selectMode(page);
  await clickMm(page, 1071, 200);
  await page.getByRole('button', { name: 'Vybrat rámeček' }).click();
  const dims = page.locator('.socket-dims');
  const labels = dims.getByRole('button', { name: /Střed rámečku/ });
  await expect(labels).toHaveText(['1071 mm', '2929 mm']);
  await labels.first().click();
  const input = dims.getByRole('textbox');
  await input.fill('50');
  await input.press('Enter');
  await expect(dims.getByRole('alert')).toBeVisible();
  await input.fill('2000');
  await input.press('Enter');
  await expect(labels).toHaveText(['2000 mm', '2000 mm']);
  await expect(page.getByTestId('properties')).toContainText('Prvků v rámečku: 3');
  await page.keyboard.press('Control+z');
  await expect(labels).toHaveText(['1071 mm', '2929 mm']);
});

test('magnet ukáže stejný odstup od rohu, Shift jej vypne', async ({ page }) => {
  await newProject(page);
  await room(page);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 800, 300);
  await pickItem(page, 'GEN-SP-1');
  await clickMm(page, 2000, 300);
  await selectMode(page);
  const drag = async (shift: boolean) => {
    const from = await screen(page, 2000, 200);
    const to = await screen(page, 3200, 200);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.move(to.x - 5, to.y, { steps: 10 });
    const guide = page.locator('[data-device-snap="corner"]');
    await expect(guide).toHaveCount(shift ? 0 : 1);
    await page.mouse.up();
    if (shift) await page.keyboard.up('Shift');
    await expect(guide).toHaveCount(0);
    await clickMm(page, 3200, 200);
  };
  const last = page.locator('.socket-dims button').last();
  await drag(false);
  await expect(last).toHaveText('800 mm');
  await page.keyboard.press('Control+z');
  await drag(true);
  await expect(last).toBeVisible();
  await expect(last).not.toHaveText('800 mm');
});

test('svislá kóta rozliší horní a dolní prvek i při opačném směru stěny', async ({ page }) => {
  await newProject(page);
  await room(page);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 300, 800);
  await pickItem(page, 'GEN-SP-1');
  await clickMm(page, 300, 2100);
  await selectMode(page);
  await clickMm(page, 200, 2100);
  const dims = page.locator('.socket-dims');
  const fixed = await dims.getByRole('button').first().innerText();
  await dims.getByText('1300 mm', { exact: true }).click();
  await dims.getByRole('textbox').fill('1100');
  await dims.getByRole('button', { name: /horní/ }).click();
  await dims.getByRole('textbox').press('Enter');
  await expect(dims.getByRole('button').first()).toHaveText(fixed);
  await clickMm(page, 200, 1000);
  expect(
    Math.abs(parseFloat(await dims.getByRole('button').last().innerText()) - 1000),
  ).toBeLessThan(8);
  await expect(dims.getByText('1100 mm', { exact: true })).toBeVisible();
});

test('hromadné rozložení a společná výška zásuvek zachovají krajní prvky', async ({ page }) => {
  await newProject(page);
  await room(page);
  await pickItem(page, 'GEN-ZAS-1');
  for (const x of [600, 1300, 3400]) await clickMm(page, x, 300);
  await selectMode(page);
  await clickMm(page, 600, 200);
  await page.keyboard.down('Shift');
  await clickMm(page, 1300, 200);
  await clickMm(page, 3400, 200);
  await page.keyboard.up('Shift');
  const panel = page.getByTestId('multi');
  await panel.getByRole('button', { name: 'Rozložit rovnoměrně po stěně' }).click();
  await panel.getByLabel('Společná montážní výška').fill('650');
  await panel.getByTestId('bulk-apply').click();
  for (const x of [2000, 600, 3400]) {
    await clickMm(page, x, 200);
    await expect(page.getByTestId('device-height')).toHaveValue('650');
  }
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('device-height')).toHaveValue('300');
  await page.keyboard.press('Control+z');
  await clickMm(page, 1300, 200);
  await expect(page.getByTestId('device-height')).toHaveValue('300');
});

test('obdélník vybere dvě zásuvky, skupina se posune, kopíruje a smaže', async ({ page }) => {
  await newProject(page);
  await room(page);
  await pickItem(page, 'GEN-ZAS-1');
  for (const x of [600, 1400, 3200]) await clickMm(page, x, 300);
  await selectMode(page);
  const drag = async (x: number, y: number, u: number, v: number) => {
    const a = await screen(page, x, y),
      b = await screen(page, u, v);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 10 });
    await page.mouse.up();
  };
  await drag(1800, 800, 250, 0);
  await expect(page.getByTestId('multi')).toContainText('Vybráno prvků: 2');
  await drag(600, 200, 1100, 200);
  await page.keyboard.press('Control+d');
  await expect(stats(page)).toContainText('Prvky: 5');
  await page.keyboard.press('Delete');
  await expect(stats(page)).toContainText('Prvky: 3');
  await drag(2300, 800, 700, 0);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(stats(page)).toContainText('Prvky: 5');
  await page.keyboard.press('Delete');
  await expect(stats(page)).toContainText('Prvky: 3');
  await page.keyboard.press('Control+z');
  await expect(stats(page)).toContainText('Prvky: 5');
  await page.keyboard.press('Control+z');
  await expect(stats(page)).toContainText('Prvky: 3');
  await clickMm(page, 1100, 200);
  await expect(page.getByTestId('device-height')).toBeVisible();
  await clickMm(page, 1900, 200);
  await expect(page.locator('.socket-dims button').first()).toHaveText('800 mm');
});

test('přesun ukáže příčinu kolize před puštěním a vrátí celou skupinu', async ({ page }) => {
  await newProject(page);
  await room(page);
  await pickItem(page, 'GEN-ZAS-1');
  for (const x of [600, 1400, 3200]) await clickMm(page, x, 300);
  await selectMode(page);
  await clickMm(page, 600, 200);
  await page.keyboard.down('Shift');
  await clickMm(page, 1400, 200);
  await page.keyboard.up('Shift');
  const feedback = page.getByTestId('group-feedback');
  const move = async (x: number) => {
    const p = await screen(page, x, 200);
    await page.mouse.move(p.x, p.y, { steps: 5 });
  };
  await move(600);
  await page.mouse.down();
  await move(1100);
  await expect(feedback).toContainText('posun');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(feedback).toHaveCount(0);
  await move(600);
  await page.mouse.down();
  await move(3500);
  await expect(feedback).toContainText('opuštění stěny');
  await move(2400);
  await expect(feedback).toContainText('200 mm');
  await page.mouse.up();
  await expect(feedback).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('200 mm');
  await move(600);
  await page.mouse.down();
  await move(1100);
  await expect(feedback).toHaveAttribute('data-blocked', 'false');
  await page.mouse.up();
  await page.keyboard.press('Control+z');
  await clickMm(page, 600, 200);
  await expect(page.locator('.socket-dims button').first()).toHaveText('600 mm');
  await expect(page.locator('.socket-dims button').last()).toHaveText('800 mm');
});

test('kóta od líce stěny posune pouze vybrané stropní světlo', async ({ page }) => {
  await newProject(page);
  await room(page);
  await pickItem(page, 'GEN-SV-STROP');
  await clickMm(page, 2000, 1500);
  await selectMode(page);
  await clickMm(page, 2000, 1500);
  const edit = page.getByTestId('dimension-input');
  const gap = async (x: number) => {
    const at = await screen(page, x, 1500);
    await page.mouse.click(at.x, at.y - 11);
  };
  await gap(1050);
  await expect(edit).toHaveValue('1900');
  await edit.fill('1400');
  await edit.press('Enter');
  await gap(800);
  await expect(edit).toHaveValue('1400');
  await edit.press('Escape');
  await page.keyboard.press('Control+z');
  await gap(1050);
  await expect(edit).toHaveValue('1900');
});

test('po přetažení světla kóta posune dvojici bez změny rozteče', async ({ page }) => {
  await newProject(page);
  await room(page);
  await pickItem(page, 'GEN-SV-STROP');
  await clickMm(page, 1000, 1500);
  await clickMm(page, 3000, 1500);
  await selectMode(page);
  await clickMm(page, 1000, 1500);
  const a = await screen(page, 1000, 1500);
  const b = await screen(page, 1500, 1500);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 10 });
  await page.mouse.up();
  await page.keyboard.down('Shift');
  await clickMm(page, 3000, 1500);
  await page.keyboard.up('Shift');
  const edit = page.getByTestId('dimension-input');
  const gap = async (x: number) => {
    const at = await screen(page, x, 1500);
    await page.mouse.click(at.x, at.y - 11);
    await expect(edit).toBeVisible();
    return Number(await edit.inputValue());
  };
  const left = await gap(800);
  expect(Math.abs(left - 1400)).toBeLessThan(12);
  await edit.fill('1000');
  await edit.press('Enter');
  expect(Math.abs((await gap(3250)) - (900 + left - 1000))).toBeLessThan(1);
});

test('magnet prodlouží rozteč světel a po puštění odstraní vodítka', async ({ page }) => {
  await newProject(page);
  await room(page);
  await pickItem(page, 'GEN-SV-STROP');
  for (const [x, y] of [
    [800, 1200],
    [1800, 1200],
    [2800, 2300],
  ] as const)
    await clickMm(page, x, y);
  await selectMode(page);
  const from = await screen(page, 2800, 2300),
    to = await screen(page, 2840, 1220);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  const gap = page.locator('[data-device-snap="spacing"]');
  await expect(gap).toHaveAttribute('data-spacing-mm', '1000');
  await page.mouse.up();
  await expect(gap).toHaveCount(0);
});

test('katalog: filtr KNX, rozbalení skupiny, hledání napříč skupinami', async ({ page }) => {
  await newProject(page);
  await showCatalog(page);
  const tile = (code: string) => page.locator(`[data-testid="catalog-item"][data-code="${code}"]`);
  await page.getByTestId('catalog-filter-knx').click();
  await expect(page.getByTestId('catalog-group-sockets')).toHaveCount(0);
  await expect(tile('GEN-KNX-BI4')).toHaveCount(0);
  await page.getByTestId('catalog-group-knxModules').click();
  await expect(tile('GEN-KNX-BI4')).toBeVisible();
  // rozbalení se pamatuje
  await page.reload();
  await page.getByTestId('catalog-filter-knx').click();
  await expect(tile('GEN-KNX-BI4')).toBeVisible();
  // hledání ukáže nález i ze sbalené skupiny
  await page.getByTestId('catalog-filter-all').click();
  await page.getByTestId('catalog-search').fill('nouzove');
  await expect(tile('GEN-SV-NOUZ')).toBeVisible();
});

test('Rozvaděč: přístroje jsou v levém panelu na dosah', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await newProject(page);
  await room(page);
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 1000, 300);
  await openView(page, 'panel');
  for (const kind of [
    'mainSwitch',
    'afdd',
    'dcSupply',
    'knxCoupler',
    'knxGateway',
    'terminalBlock',
  ]) {
    const item = page.getByTestId(`panel-palette-${kind}`);
    await item.scrollIntoViewIfNeeded();
    // posun na zlomek pixelu
    await expect(item).toBeInViewport({ ratio: 0.95 });
  }
});

test('typ zatížení zásuvky, výběru i hnízda jde nastavit najednou a vrátit', async ({ page }) => {
  await newProject(page);
  await room(page);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 300);
  await clickMm(page, 1500, 300);
  await selectMode(page);
  await clickMm(page, 1000, 200);
  const type = page.getByTestId('socket-load');
  await expect(type).toHaveValue('');
  await type.selectOption('unused');
  await expect(type).toHaveValue('unused');

  await page.keyboard.down('Shift');
  await clickMm(page, 1500, 200);
  await page.keyboard.up('Shift');
  await expect(type).toHaveValue('mixed');
  // kopie skupiny si typy nese s sebou
  await page.keyboard.press('Control+d');
  await expect(stats(page)).toContainText('Prvky: 4');
  await expect(type).toHaveValue('mixed');
  await page.keyboard.press('Control+z');
  await expect(stats(page)).toContainText('Prvky: 2');
  await clickMm(page, 1000, 200);
  await page.keyboard.down('Shift');
  await clickMm(page, 1500, 200);
  await page.keyboard.up('Shift');
  await page.getByTestId('frame-horizontal').click();
  await expect(page.getByTestId('properties')).toContainText('Prvků v rámečku: 2');
  await type.selectOption('hotDrinks');
  await expect(type).toHaveValue('hotDrinks');
  await expect(page.getByTestId('properties')).toContainText('v hnízdě počítá jednou');
  if (process.env['ZZ_SHOT']) await page.screenshot({ path: process.env['ZZ_SHOT'] });
  await type.blur();
  await page.keyboard.press('Control+z');
  await expect(type).toHaveValue('mixed');
});

test('Ctrl+klik vloží vybranou zásuvku i tam, kudy u stěny vede kabel', async ({ page }) => {
  await newProject(page);
  await page.getByTestId('open-input').setInputFiles('../../fixtures/m4/reference.edc');
  await expect(page.getByLabel('Název projektu')).toHaveValue('M4');
  await pickItem(page, 'GEN-ZAS-1');
  const stats = page.getByTestId('plan-stats');
  await expect(stats).toContainText('Prvky: 10');
  await ctrlClickMm(page, 2200, 110);
  await expect(stats).toContainText('Prvky: 11');
});
