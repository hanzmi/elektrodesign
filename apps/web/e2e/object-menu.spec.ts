import { readFileSync } from 'node:fs';
import { loadEdc } from '@ed/io';
import { type Page, expect, test } from '@playwright/test';
import {
  clickMm,
  drawTwoRooms,
  newProject,
  openView,
  pickItem,
  ribbonTab,
  screen,
  selectMode,
  useTool,
} from './helpers';

const REFERENCE = '../../fixtures/m4/reference.edc';
const shot = async (page: Page, name: string) => {
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-${name}.png` });
};
/** Skříň rozvaděče RP v referenční stavbě. */
const RP_BOX = Object.values(
  loadEdc(new Uint8Array(readFileSync(new URL('../' + REFERENCE, import.meta.url)))).project.panels,
)[0]!.deviceId;
const stats = (page: Page) => page.getByTestId('plan-stats');
const menu = (page: Page) => page.getByTestId('object-menu');
const item = (page: Page, name: string | RegExp) => menu(page).getByRole('menuitem', { name });
const plan = (page: Page) => page.getByTestId('editor');
const history = async (page: Page) => {
  await page.getByTestId('history-open').click();
  return page.getByTestId('history-window');
};
const rightClickMm = async (page: Page, x: number, y: number) => {
  const at = await screen(page, x, y);
  await page.mouse.click(at.x, at.y, { button: 'right' });
};
async function sockets(page: Page) {
  await newProject(page);
  await drawTwoRooms(page);
  await pickItem(page, 'GEN-ZAS-1');
  for (const x of [500, 1300, 3000]) await clickMm(page, x, 150);
  await selectMode(page);
  await expect(stats(page)).toContainText('Prvky: 3');
}

test('světlo: číslice v poli, zavřené okno a teprve pak smazání, historie to popíše', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles(REFERENCE);
  await expect(page.getByLabel('Název projektu')).toHaveValue('M4');
  await pickItem(page, 'GEN-LED24-CCT');
  await clickMm(page, 1500, 1500);
  await selectMode(page);
  await clickMm(page, 1500, 1500);
  await expect(stats(page)).toContainText('Prvky: 11');

  // v poli klávesy mění jen text
  const x = page.getByLabel('Délka pásku (m)');
  await x.click();
  await x.press('End');
  await x.press('Delete');
  await x.press('Backspace');
  await x.press('Control+z');
  await expect(stats(page)).toContainText('Prvky: 11');
  await x.press('Escape');

  // Delete v okně nesahá na výkres pod ním
  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('quick-search-window')).toBeVisible();
  await page.getByTestId('search-edit-pins').focus();
  await page.keyboard.press('Delete');
  await page.keyboard.press('Escape');
  await expect(stats(page)).toContainText('Prvky: 11');

  await plan(page).focus();
  await page.keyboard.press('Delete');
  await expect(stats(page)).toContainText('Prvky: 10');
  let w = await history(page);
  await expect(w.getByTestId('history-step').first()).toContainText('Smazat prvek');
  await expect(w.getByTestId('history-step').first()).toContainText('Současný stav');
  await expect(w.getByTestId('history-step').nth(1)).toContainText('Vložit prvek');
  await page.keyboard.press('Escape');

  await plan(page).focus();
  await page.keyboard.press('Control+z');
  await expect(stats(page)).toContainText('Prvky: 11');
  w = await history(page);
  await expect(w.getByTestId('history-step').first()).toContainText('vráceno');
  await shot(page, 'historie');
  await page.keyboard.press('Escape');
  await plan(page).focus();
  await page.keyboard.press('Control+y');
  await expect(stats(page)).toContainText('Prvky: 10');
});

test('pravé tlačítko nad vícenásobným výběrem smaže vše jedním krokem', async ({ page }) => {
  await sockets(page);
  await clickMm(page, 500, 150);
  await page.keyboard.down('Shift');
  await clickMm(page, 1300, 150);
  await page.keyboard.up('Shift');
  await rightClickMm(page, 1300, 150);
  await expect(menu(page)).toContainText('Vybráno 2');
  await page.waitForTimeout(300);
  await shot(page, 'nabidka');
  await item(page, 'Smazat').click();
  await expect(stats(page)).toContainText('Prvky: 1');
  const w = await history(page);
  await expect(w.getByTestId('history-step').first()).toContainText('Smazat prvek (2×)');
  // návrat o víc kroků najednou a zase dopředu
  await w.getByTestId('history-step').nth(3).getByTestId('history-go').click();
  await expect(w.getByTestId('history-step').nth(3)).toContainText('Současný stav');
  await expect(stats(page)).toContainText('Prvky: 1');
  await w.getByTestId('history-step').nth(1).getByTestId('history-go').click();
  await expect(stats(page)).toContainText('Prvky: 3');
});

test('bez myši: nabídka z klávesnice, detail a návrat fokusu', async ({ page }) => {
  await sockets(page);
  await clickMm(page, 500, 150);
  await plan(page).focus();
  await page.keyboard.press('Shift+F10');
  await expect(item(page, /^Vlastnosti/)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(plan(page)).toBeFocused();
  await expect(stats(page)).toContainText('Prvky: 3');
  // sbalený panel Enter otevře a přejde do něj
  await page.getByTestId('panel-hide-right').click();
  await plan(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('selection-head')).toBeFocused();
});

test('dvojklik otevře detail jednou, zámek chrání před smazáním odkudkoli', async ({ page }) => {
  await sockets(page);
  await page.getByTestId('panel-hide-right').click();
  const at = await screen(page, 500, 150);
  await page.mouse.dblclick(at.x, at.y);
  await expect(page.getByTestId('selection-head')).toBeFocused();
  await expect(stats(page)).toContainText('Prvky: 3');

  await page.getByRole('checkbox', { name: 'Zamknout (automatika nezmění)' }).check();
  await expect(
    page.getByTestId('properties').getByRole('button', { name: 'Smazat' }),
  ).toBeDisabled();
  await plan(page).focus();
  await page.keyboard.press('Delete');
  await expect(stats(page)).toContainText('Prvky: 3');
  await expect(page.getByRole('alert')).toContainText('zamčený');
  await rightClickMm(page, 500, 150);
  await expect(item(page, 'Smazat')).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
});

test('nabídka stěny a místnosti; Escape při trase nejdřív zahodí kresbu', async ({ page }) => {
  await sockets(page);
  await rightClickMm(page, 4000, 0);
  await expect(menu(page)).toContainText('Stěna');
  await page.keyboard.press('Escape');
  await rightClickMm(page, 4000, 1500);
  // místnosti teprve vzniknou, prázdné místo nabídku nemá
  await expect(menu(page)).toHaveCount(0);

  await useTool(page, 'Trasa');
  await clickMm(page, 300, 300);
  await clickMm(page, 1500, 300);
  await page.keyboard.press('Escape');
  await expect(stats(page)).toContainText('Trasy: 0');
  await expect(page.getByRole('button', { name: 'Trasa', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Trasa', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
});

test('rozvaděč: nabídka řádku i přístroje, vybavená skříň se před smazáním zeptá', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles(REFERENCE);
  await expect(page.getByLabel('Název projektu')).toHaveValue('M4');
  await openView(page, 'circuits');
  const row = page.locator('tr[data-entity]').first();
  await row.click({ button: 'right' });
  await expect(menu(page)).toContainText('RP/FA1');
  await item(page, /^Vlastnosti/).click();
  await expect(page.getByTestId('panel-view-device')).toBeVisible();
  await expect(page.getByTestId('selection-head')).toBeFocused();
  await page.getByTestId('back-to-area').click();
  await expect(page.getByTestId('view-circuits')).toHaveAttribute('aria-pressed', 'true');

  await openView(page, 'topology');
  await page.getByTestId('topology-device').first().focus();
  await page.keyboard.press('Shift+F10');
  await item(page, 'Ukázat ve výkresu').click();
  await expect(page.getByTestId('back-to-view')).toBeVisible();
});

test('okno s průběžným ukládáním vrací Ctrl+Z jen svoje změny', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles(REFERENCE);
  await expect(page.getByLabel('Název projektu')).toHaveValue('M4');
  await page.getByLabel('Název projektu').fill('Dům');
  await page.keyboard.press('Enter');
  await ribbonTab(page, 'Elektro');
  await page.getByRole('button', { name: 'Energie a FVE' }).click();
  const d = page.locator('dialog[open]');
  await expect(d).toBeVisible();
  await d.getByRole('button', { name: 'Zavřít', exact: true }).focus();
  await page.keyboard.press('Control+z');
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům');
  await page.keyboard.press('Escape');
  await expect(d).toHaveCount(0);
  await plan(page).focus();
  await page.keyboard.press('Control+z');
  await expect(page.getByLabel('Název projektu')).toHaveValue('M4');
});

test('dotyk: podržení otevře nabídku; přehled zkratek je v nápovědě', async ({ browser }) => {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  await sockets(page);
  const at = await screen(page, 500, 150);
  const cdp = await context.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchEnd') =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchStart' ? [{ x: at.x, y: at.y }] : [],
    });
  await touch('touchStart');
  await expect(menu(page)).toBeVisible();
  await touch('touchEnd');
  await expect(item(page, /^Vlastnosti/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);

  await page.getByTestId('help-toggle').click();
  await page.getByTestId('help-tab-keys').click();
  await expect(page.getByTestId('help-keys')).toContainText('Shift+F10');
  await shot(page, 'zkratky');
  await context.close();
});

test('smazání skříně s přístroji se zeptá a jde vrátit', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles(REFERENCE);
  await expect(page.getByLabel('Název projektu')).toHaveValue('M4');
  await page.keyboard.press('Control+k');
  await page.getByTestId('quick-search-input').fill(RP_BOX);
  const board = page.locator('[role="option"][data-kind="device"]').first();
  await board.click();
  await plan(page).focus();
  const before = await stats(page).textContent();
  page.once('dialog', (d) => {
    expect(d.message()).toContain('přístrojů: 3');
    void d.dismiss();
  });
  await page.keyboard.press('Delete');
  await expect(stats(page)).toHaveText(before!);
  page.once('dialog', (d) => void d.accept());
  await page.keyboard.press('Delete');
  await expect(stats(page)).not.toHaveText(before!);
  await page.keyboard.press('Control+z');
  await expect(stats(page)).toHaveText(before!);
});

test('posun výkresu pravým tlačítkem nic nevybere, ani když tah skončí, kde začal', async ({
  page,
}) => {
  await sockets(page);
  const { x, y } = await screen(page, 1300, 150);
  const properties = page.getByTestId('selection-head');
  const drag = async (to: { x: number; y: number }) => {
    await page.mouse.move(x, y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(x + 80, y + 40, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 4 });
    await page.mouse.up({ button: 'right' });
  };
  await drag({ x, y });
  await expect(menu(page)).toHaveCount(0);
  await expect(properties).toHaveCount(0);
  // tah z prázdného místa na zásuvku
  const socket = await screen(page, 500, 150);
  await drag({ x: socket.x, y: socket.y });
  await expect(menu(page)).toHaveCount(0);
  await expect(properties).toHaveCount(0);
  // klik bez tahu nabídku otevře dál
  await rightClickMm(page, 1300, 150);
  await expect(menu(page)).toBeVisible();
});
