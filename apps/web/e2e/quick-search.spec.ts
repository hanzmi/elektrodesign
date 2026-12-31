import { readFileSync } from 'node:fs';
import type { Device, Id, Project, Room } from '@ed/core';
import { loadEdc, saveEdc } from '@ed/io';
import { expect, test, type Page } from '@playwright/test';
import { newProject, openView, selectMode } from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-${name}.png` });
};
const base = loadEdc(
  new Uint8Array(readFileSync(new URL('../../../fixtures/m4/reference.edc', import.meta.url))),
).project;
const newId = (n: number) => `01SEARCH${String(n).padStart(18, '0')}` as Id;

/** Referenční stavba, na každém podlaží Ložnice, první prvek zamčený. */
function house(extra = 0): Project {
  const garage = Object.values(base.rooms)[0]!;
  const rooms = base.floorOrder.slice(0, 2).map((floorId, i): Room => ({
    ...garage,
    id: newId(i + 1),
    floorId,
    name: 'Ložnice',
    boundary: {
      kind: 'manual',
      polygon: [
        { x: 20000, y: 0 },
        { x: 23000, y: 0 },
        { x: 23000, y: 3000 },
        { x: 20000, y: 3000 },
      ],
    },
  }));
  const first = Object.values(base.devices).find((d) => d.catalogCode.startsWith('GEN-ZAS'));
  const more = Array.from({ length: extra }, (_, i): Device => ({
    ...first!,
    id: newId(100 + i),
    placement: {
      kind: 'free',
      x: 30000 + (i % 100) * 200,
      y: Math.floor(i / 100) * 200,
      rotationDeg: 0,
    },
  }));
  return {
    ...base,
    rooms: { ...base.rooms, ...Object.fromEntries(rooms.map((r) => [r.id, r])) },
    devices: {
      ...base.devices,
      [first!.id]: { ...first!, locked: true },
      ...Object.fromEntries(more.map((d) => [d.id, d])),
    },
  };
}
async function open(page: Page, project: Project) {
  await newProject(page);
  await page.getByTestId('open-input').setInputFiles({
    name: 'stavba.edc',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(saveEdc(project, { assets: {} })),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('M4');
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
}
const input = (page: Page) => page.getByTestId('quick-search-input');
const active = (page: Page) => page.locator('[role="option"][aria-selected="true"]');
async function search(page: Page, text: string) {
  await page.keyboard.press('Control+k');
  await input(page).fill(text);
}

test('funkce, obvod a stejnojmenné místnosti z klávesnice a zpět', async ({ page }) => {
  await open(page, house());
  // funkce bez diakritiky
  await search(page, 'osvetleni');
  await expect(active(page)).toContainText('Osvětlení');
  await shot(page, 'osvetleni');
  await page.keyboard.press('Enter');
  const lighting = page.getByRole('dialog', { name: 'Model osvětlení' });
  await expect(lighting).toBeVisible();
  // otevřené okno má přednost
  await page.keyboard.press('Control+k');
  await expect(input(page)).toHaveCount(0);
  await lighting.getByRole('button', { name: 'Zavřít', exact: true }).click();

  await search(page, 'navrhnout trasy');
  await expect(active(page)).toContainText('Navrhnout trasy');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('auto-route-open')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('auto-route-open').click();

  // dřívější název
  await search(page, 'kabelova tabulka');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('view-circuits')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('cables-table')).toBeInViewport();

  // obvod: přesný cíl a návrat do pohledu, ze kterého se hledalo
  await search(page, 'fa2');
  await expect(active(page)).toContainText('RP/FA2');
  await page.keyboard.press('Enter');
  const id = Object.values(base.panelDevices).find((d) => d.label === 'FA2')!.id;
  await expect(page.locator(`[data-entity="${id}"][data-shown]`)).toBeVisible();
  await page.getByTestId('back-to-area').click();
  await expect(page.getByTestId('view-circuits')).toHaveAttribute('aria-pressed', 'true');

  // dvě Ložnice na různých podlažích
  await search(page, 'loznice');
  const rooms = page.locator('[role="option"][data-kind="room"]');
  await expect(rooms).toHaveCount(2);
  await expect(rooms.nth(0)).toContainText('1.NP');
  await expect(rooms.nth(1)).toContainText('2.NP');
  await shot(page, 'loznice');
  await page.keyboard.press('ArrowDown');
  await expect(rooms.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('floors').locator('[aria-pressed="true"]')).toHaveText('2.NP');
  await expect(page.getByRole('heading', { name: 'Ložnice' })).toBeVisible();
  await page.getByTestId('back-to-area').click();
  await expect(page.getByTestId('view-circuits')).toHaveAttribute('aria-pressed', 'true');
});

test('bez výsledku, Escape vrátí fokus, cizí projekt a zamčený prvek', async ({ page }) => {
  await open(page, house());
  await selectMode(page);
  await expect(page.locator('.titlebar').getByTestId('quick-search')).toHaveCount(0);
  await page.getByTestId('help-toggle').click();
  const button = page.getByTestId('help-panel').getByTestId('quick-search');
  await button.click();
  await input(page).fill('xyzxyz');
  await expect(page.getByTestId('quick-search-window')).toContainText('Nic neodpovídá');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(input(page)).toHaveCount(0);
  await expect(button).toBeFocused();

  // zamčený prvek hledání jen vybere, stavbu nezmění
  const locked = Object.values(house().devices).find((d) => d.locked)!.id;
  await search(page, locked);
  await expect(page.getByTestId('found-object').first()).toHaveAttribute('data-id', locked);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('back-to-area')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zpět', exact: true }).first()).toBeDisabled();

  // jiná stavba nic z předchozí nenabídne
  const other = { ...house(), id: newId(9), name: 'Jiná', rooms: {} };
  await page.getByTestId('open-input').setInputFiles({
    name: 'jina.edc',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(saveEdc(other, { assets: {} })),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('Jiná');
  await search(page, 'loznice');
  await expect(page.locator('[data-kind="room"]')).toHaveCount(0);
});

test('oblíbené: připnout, seřadit, vydrží obnovení, nezvětší lištu a jdou odebrat', async ({
  page,
}) => {
  await newProject(page);
  const bar = page.locator('.titlebar');
  const height = (await bar.boundingBox())!.height;
  await search(page, 'stena');
  await page.getByTestId('search-pin').click();
  await input(page).fill('navrhnout trasy');
  await page.getByTestId('search-pin').click();
  await page.getByTestId('search-edit-pins').click();
  await page.getByRole('button', { name: 'Navrhnout trasy dopředu' }).click();
  await expect(page.getByTestId('pins').getByRole('listitem').first()).toContainText(
    'Navrhnout trasy',
  );
  for (const name of ['Místnost', 'Otvor', 'Vybavení', 'Nastavení elektro', 'Síť', 'KNX'])
    await page.getByRole('button', { name: `Připnout ${name}`, exact: true }).click();
  await shot(page, 'pripnout');
  // Escape nejdřív vrátí hledání, pak zavře okno
  await page.keyboard.press('Escape');
  await expect(input(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.getByTestId('favorite-wiring.routes')).toBeVisible();
  expect((await bar.boundingBox())!.height).toBe(height);
  await page.getByTestId('favorite-plan.wall').click();
  await expect(page.getByRole('button', { name: 'Stěna', exact: true }).last()).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // užší okno: zbytek je v nabídce
  await page.setViewportSize({ width: 880, height: 800 });
  await expect(page.getByTestId('favorites-more')).toBeVisible();
  await shot(page, 'uzsi');
  await page.getByTestId('favorites-more').click();
  await page.getByRole('menuitem', { name: 'KNX' }).click();
  await expect(page.getByTestId('view-knx')).toHaveAttribute('aria-pressed', 'true');

  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.getByTestId('favorites-more')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, 'telefon');
  await page.getByTestId('help-toggle').click();
  await page.getByTestId('quick-search').click();
  await page.getByTestId('search-edit-pins').click();
  await page.getByRole('button', { name: 'Odepnout Navrhnout trasy', exact: true }).click();
  await page.reload();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByTestId('favorite-plan.wall')).toBeVisible();
  await expect(page.getByTestId('favorite-wiring.routes')).toHaveCount(0);
});

test('jednoduchý režim řekne, co je jen v úplném', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ed.simple', '1'));
  await newProject(page);
  await search(page, 'kabely');
  await expect(active(page)).toContainText('Jen v úplném režimu');
  await page.keyboard.press('Enter');
  await expect(input(page)).toBeVisible();
  await input(page).fill('stena');
  await page.keyboard.press('Enter');
  await expect(input(page)).toHaveCount(0);
});

test('velký projekt: výsledky se ukážou hned', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, house(3000));
  await openView(page, 'circuits');
  await page.keyboard.press('Control+k');
  await expect(input(page)).toBeVisible();
  const ms = await input(page).evaluate(async (el: HTMLInputElement) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const from = performance.now();
    set.call(el, 'zasuvka');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
    return performance.now() - from;
  });
  console.log(`hledání ve 3000 prvcích: ${Math.round(ms)} ms`);
  await expect(page.getByTestId('quick-search-window')).toContainText('Zobrazeno prvních 40');
  expect(ms).toBeLessThan(500);
});

test('značka z montážního listu otevře část základů i spoj zemniče', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('floors')).toBeVisible();
  await page.getByTestId('open-input').setInputFiles('../../fixtures/foundation/house-a.edc');
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A');
  const find = async (mark: string, label = mark) => {
    await page.keyboard.press('Control+k');
    await page.getByTestId('quick-search-input').fill(mark);
    await expect(page.getByTestId('found-object').first()).toContainText(label);
    await page.keyboard.press('Enter');
  };
  const pressed = (id: string) => page.getByTestId(id).and(page.locator('[aria-pressed=true]'));

  await find('P1.2');
  await expect(pressed('strip-run')).toContainText('P1.2');
  await shot(page, 'mark-run');
  // z otevřené plochy rovnou na uzemnění a zpět na bednění
  await find('U2');
  await expect(page.getByTestId('earth-joint-form')).toBeVisible();
  await expect(pressed('earth-joint')).toContainText('U2');
  await expect(pressed('earth-joint')).toBeInViewport();
  await shot(page, 'mark-joint');
  await find('V1');
  await expect(pressed('earth-lead')).toContainText('V1');
  await find('B1-R2-3', 'B1');
  await expect(page.getByTestId('foundation-page')).toContainText('Ztracené bednění');
  await shot(page, 'mark-block');
});
