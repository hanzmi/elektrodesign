import { readFileSync } from 'node:fs';
import { type Page, expect, test } from '@playwright/test';
import { clickMm, drawTwoRooms, newProject, openView, pickItem, ribbonTab } from './helpers';

const shot = async (page: Page, name: string) => {
  const dir = process.env['SHOT'];
  if (dir) await page.screenshot({ path: `${dir}-${name}.png` });
};
const dev = (page: Page, label: string) =>
  page.locator(`[data-testid="panel-front-device"][data-label="${label}"]`);
const slot = (page: Page, row: number, index: number) =>
  page.locator(`[data-testid="panel-slot"][data-row="${row}"][data-index="${index}"]`);

async function board(page: Page, second = false) {
  await newProject(page);
  await drawTwoRooms(page);
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 1000, 50);
  if (second) await clickMm(page, 3000, 50);
  await openView(page, 'panel');
}
async function size(page: Page, rows: string, perRow: string) {
  await page.getByTestId('enc-rows').fill(rows);
  await page.getByTestId('enc-rows').press('Enter');
  await page.getByTestId('enc-per-row').fill(perRow);
  await page.getByTestId('enc-per-row').press('Enter');
}

test('jistič klikem, aktor přetažením, obsazené místo, přesun a zpět', async ({ page }) => {
  await board(page);
  await size(page, '2', '8');
  await expect(page.getByTestId('panel-capacity')).toContainText('Obsazeno 0 z 16 TE');

  // konkrétní výrobek podle objednacího čísla, klik ho osadí i s údaji
  await page.getByTestId('panel-palette-search').fill('2CDS251103R0164');
  await shot(page, 'vyrobek');
  await page.getByTestId('panel-palette-product').click();
  await expect(dev(page, 'FA01')).toHaveAttribute('data-index', '0');
  await expect(page.getByTestId('panel-place')).toHaveText('FA01: Řada 1, moduly 1–2');
  await expect(page.getByTestId('pd-product-name')).toContainText('ABB S201-C16NA');
  await page.getByTestId('panel-palette-search').fill('');

  await page.getByTestId('panel-palette-knxActuator').dragTo(slot(page, 0, 6));
  await expect(dev(page, 'AK1')).toHaveAttribute('data-index', '4');
  await page.getByTestId('panel-palette-rcd').dragTo(slot(page, 1, 2));
  await expect(dev(page, 'FI01')).toHaveAttribute('data-row', '1');

  // do řady s aktorem a jističem se chránič nevejde: rámeček je červený a důvod napsaný
  const from = (await dev(page, 'FI01').boundingBox())!;
  const to = (await slot(page, 0, 2).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height * 0.8);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height * 0.8, { steps: 6 });
  await expect(page.getByTestId('panel-move-ghost')).toHaveAttribute('data-free', 'false');
  const full = 'FI01 se sem nevejde, řada je plná: zabere 4 TE, volno 2 TE.';
  await expect(page.getByTestId('panel-place')).toHaveText(full);
  await shot(page, 'odmitnuto');
  await page.mouse.up();
  await expect(page.getByTestId('panel-place')).toHaveText(full);
  await expect(dev(page, 'FI01')).toHaveAttribute('data-row', '1');

  // nový přístroj přetažený do plné řady se nevloží
  await page.getByTestId('panel-palette-rcd').dragTo(slot(page, 0, 2));
  await expect(page.getByTestId('panel-front-device')).toHaveCount(3);
  await expect(page.getByTestId('panel-place')).toContainText('řada je plná');

  await slot(page, 1, 7).click();
  await expect(page.getByTestId('panel-place')).toContainText(
    'od modulu 8 zbývá do konce řady 1 TE',
  );
  const before = (await dev(page, 'FI01').getAttribute('data-index'))!;
  await dev(page, 'FI01').focus();
  await page.keyboard.press('ArrowRight');
  await expect(dev(page, 'FI01')).toHaveAttribute('data-index', String(Number(before) + 1));
  await page.keyboard.press('Control+z');
  await expect(dev(page, 'FI01')).toHaveAttribute('data-index', before);
});

test('osazení a přesun jen klávesnicí', async ({ page }) => {
  await board(page);
  await size(page, '2', '12');
  for (let i = 0; i < 2; i++) {
    await page.getByTestId('panel-palette-breaker').focus();
    await page.keyboard.press('Enter');
  }
  await dev(page, 'FA02').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(dev(page, 'FA02')).toHaveAttribute('data-index', '0');
  await expect(dev(page, 'FA01')).toHaveAttribute('data-index', '1');
  await expect(page.getByTestId('panel-place')).toHaveText('FA02: Řada 1, modul 1 · posune FA01');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('panel-place')).toContainText('dál posunout nejde');
  await page.keyboard.press('ArrowDown');
  await expect(dev(page, 'FA02')).toHaveAttribute('data-row', '1');

  // vybraná řada a modul, výsledek je vidět předem
  await page.getByTestId('pd-row').selectOption('1');
  await page.getByTestId('pd-index').selectOption('2');
  await expect(page.getByTestId('pd-place-preview')).toHaveText('Řada 1, modul 2 · posune FA01');
  await page.getByTestId('pd-place').focus();
  await page.keyboard.press('Enter');
  await expect(dev(page, 'FA02')).toHaveAttribute('data-index', '1');
  await expect(dev(page, 'FA01')).toHaveAttribute('data-index', '2');
});

test('přejmenování na RG, přívod z RP, souvislosti a dokumentace po načtení .edc', async ({
  page,
}) => {
  await board(page, true);
  const panels = page.getByTestId('panel-view-select');
  await panels.selectOption({ label: 'RP' });
  await size(page, '2', '12');
  await page.getByTestId('panel-palette-rcd').click();
  await page.getByTestId('panel-palette-breaker').click();
  await page.getByTestId('pd-fed-from').selectOption({ index: 1 });

  await panels.selectOption({ label: 'R2' });
  await page.getByTestId('panel-name').fill('RG');
  await page.getByTestId('panel-name').press('Enter');
  await page.getByTestId('panel-feed').selectOption({ label: 'RP · FA01' });
  await expect(page.getByTestId('panel-feed-open')).toHaveText('RP · FA01');

  // z přívodu na jistič, který rozvaděč napájí, a jeho souvislosti
  await page.getByTestId('panel-feed-open').click();
  await expect(panels.locator('option:checked')).toHaveText('RP');
  const links = page.getByTestId('pd-links');
  await expect(links.getByTestId('pd-link-above')).toHaveText('FI01');
  await expect(links.getByTestId('pd-link-panel')).toHaveText('RG');
  await expect(links.getByTestId('pd-link-circuit')).toContainText('přívod RG');
  await expect(dev(page, 'FI01')).toHaveClass(/related/);
  await shot(page, 'souvislosti');
  await links.getByTestId('pd-show-schema').click();
  await expect(page.locator('[data-testid="sld-symbol"][data-label="FA01"]').first()).toHaveClass(
    /selected/,
  );
  await expect(page.locator('[data-testid="sld-symbol"][data-label="FI01"]').first()).toHaveClass(
    /related/,
  );
  await links.getByTestId('pd-link-above').click();
  await page.getByTestId('pd-show-circuits').click();
  await expect(page.getByTestId('circuit-row').first()).toHaveClass(/related/);

  // rozvaděč zůstane vybraný i po cestě do jiného pohledu
  await page.getByTestId('panel-sub-front').click();
  await panels.selectOption({ label: 'RG' });
  await openView(page, 'cables');
  await openView(page, 'panel');
  await expect(panels.locator('option:checked')).toHaveText('RG');

  await ribbonTab(page, 'Domů');
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Uložit .edc' }).click();
  const buffer = readFileSync((await (await saved).path())!);
  await newProject(page);
  await page
    .getByTestId('open-input')
    .setInputFiles({ name: 'rozvadece.edc', mimeType: 'application/zip', buffer });
  await openView(page, 'panel');
  await panels.selectOption({ label: 'RG' });
  await expect(page.getByTestId('panel-feed-open')).toHaveText('RP · FA01');
  await shot(page, 'rozvadec');
  await page.getByTestId('panel-sub-schema').click();
  const file = page.waitForEvent('download');
  await page.getByTestId('panel-export-svg').click();
  const svg = readFileSync((await (await file).path())!, 'utf8');
  expect(svg).toContain('RG');
  expect(svg).toMatch(/RP[^<]*FA01/);
});
