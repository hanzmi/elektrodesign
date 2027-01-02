import { largeMeshProject } from '../../../fixtures/foundation/large-mesh';
import { readFileSync } from 'node:fs';
import { createSeededIdGenerator, execute, saveBars } from '@ed/core';
import { addRoutePath } from '@ed/geometry';
import { loadEdc, saveEdc } from '@ed/io';
import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, startWalls } from './helpers';

const shot = process.env['SHOT'];

test('základy: pas, ztracené bednění, deska, vrstva a výkop až do rozpočtu a řezu', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await newProject(page);
  await startWalls(page);
  await page.getByRole('button', { name: 'Obvodová', exact: true }).click();
  await drawPolyline(
    page,
    [
      [0, 0],
      [6000, 0],
      [6000, 3000],
      [0, 3000],
    ],
    true,
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const dialog = page.getByRole('region', { name: 'Základy' });
  await expect(dialog.getByTestId('base-summary')).toHaveText('Zatím nejsou zadané žádné základy.');

  await dialog.getByTestId('strip-new-name').fill('Obvodový pas');
  await dialog.getByTestId('strip-new-widthMm').fill('500');
  await dialog.getByTestId('strip-new-heightMm').fill('800');
  await dialog.getByTestId('strip-new-pick').selectOption('both');
  await dialog.getByTestId('base-import').click();
  const map = dialog.getByTestId('base-map');
  const chosen = map.locator('[data-picked=true]');
  await expect(chosen).toHaveCount(4);
  const wall = map.locator('[data-wall-id]').first();
  await wall.click();
  await expect(chosen).toHaveCount(3);
  await wall.click();
  await expect(chosen).toHaveCount(4);
  await expect(dialog.getByTestId('foundation-strip')).toHaveCount(0);
  await dialog.getByTestId('strip-add').click();
  await expect(chosen).toHaveCount(0);
  const strip = dialog.getByTestId('foundation-strip');
  // osa obvodu 18 m
  await expect(strip.getByTestId('strip-result')).toHaveText('délka 18 m · beton 7,2 m³');
  await strip.getByTestId('strip-concrete').fill('C16/20');
  const gaps = dialog.getByTestId('foundation-gaps');
  await expect(gaps).toContainText('Obvodový pas: označení betonu, výztuž');
  await strip.getByTestId('strip-concrete').press('Enter');
  await expect(gaps).toContainText('Obvodový pas: výztuž');

  await dialog.getByTestId('level-slab').click();
  await dialog.getByTestId('slab-thickness').fill('150');
  await dialog.getByTestId('slab-thickness').press('Enter');
  await expect(dialog.getByTestId('foundation-slab-result')).toContainText('m²');
  await dialog.getByTestId('slab-mesh').fill('KARI 6/150');
  await dialog.getByTestId('slab-mesh').press('Enter');
  await dialog.getByTestId('level-layers').click();
  await dialog.getByTestId('foundation-layers-new-name').fill('Štěrkový podsyp');
  await dialog.getByTestId('foundation-layers-new-thicknessMm').fill('150');
  await dialog.getByTestId('foundation-layers-add').click();
  await expect(dialog.getByTestId('layer-volume')).toContainText('Štěrkový podsyp · 2,063 m³');
  await dialog.getByTestId('level-strips').click();
  await dialog.getByTestId('foundation-ground').fill('-100');
  await dialog.getByTestId('foundation-ground').press('Enter');

  await dialog.getByTestId('base-bill').click();
  const table = dialog.getByTestId('foundation-materials');
  await expect(table).toContainText('Beton základů · C16/20');
  await expect(table).toContainText('Síť do desky · KARI 6/150');
  await expect(table).toContainText('Vrstva pod deskou · Štěrkový podsyp · 150 mm');
  await expect(table).toContainText('Výkop základů');
  if (shot) await page.screenshot({ path: `${shot}-foundation.png` });

  await dialog.getByTestId('base-edit').click();
  await dialog.getByTestId('base-pin').click();
  await map.click();
  await dialog.getByTestId('base-cut').click();
  const cut = dialog.getByTestId('building-section');
  await expect(cut.getByTestId('section-footing').first()).toBeVisible();
  await cut.getByTestId('section-axis').selectOption('y');
  await cut.getByTestId('section-baseSlab').first().click();
  await expect(dialog.getByTestId('slab-thickness')).toBeVisible();
  await expect(cut.getByTestId('section-picked')).toContainText('150 mm');
  await cut.getByTestId('section-footing').first().click();
  await expect(strip).toHaveAttribute('data-current', 'true');
  await dialog.getByTestId('base-cut').click();
  await dialog.getByTestId('base-pin').click();
  // ztracené bednění nahradí beton pasu tvarovkami s výplní
  await strip.getByRole('button', { name: 'Pas ze ztraceného bednění' }).click();
  await strip.getByTestId('block-name').fill('Tvarovka 50');
  await strip.getByTestId('block-lengthMm').fill('500');
  await strip.getByTestId('block-heightMm').fill('250');
  await strip.getByTestId('block-save').click();
  await expect(strip.getByTestId('strip-result')).toContainText('beton výplně chybí');
  await expect(strip.getByTestId('strip-result')).toContainText('tvarovky 144 ks, řad 4');
  await expect(dialog.getByTestId('foundation-issues')).toContainText('není násobkem');
  await strip.getByRole('button', { name: 'Bez ztraceného bednění' }).click();

  // odebraná stěna se hned ohlásí
  await strip.getByTestId('strip-walls').click();
  await strip.getByRole('checkbox').first().uncheck();
  await expect(dialog.getByTestId('foundation-issues')).toContainText('bez pasu: 1');
  await strip.getByRole('checkbox').first().check();
  await expect(dialog.getByTestId('foundation-issues')).toHaveCount(0);

  await dialog.getByRole('button', { name: 'Ukázat ve 3D' }).click();
  if (shot) {
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${shot}-foundation3d.png` });
  }
  await page.getByTestId('space-view-section').click();
  await expect(page.getByTestId('section-footing').first()).toBeVisible();
  await expect(page.getByTestId('section-baseSlab').first()).toBeVisible();
  if (shot) await page.screenshot({ path: `${shot}-section.png` });
});

test('řez drží místo mezi podlažími, instalační prostor nevytváří další podlaží', async ({
  page,
}) => {
  await newProject(page);
  await startWalls(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [6000, 0],
      [6000, 3000],
      [0, 3000],
    ],
    true,
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Přidat podlaží' }).click();
  const floors = page.getByTestId('floors');
  await expect(floors).toContainText('2. podlaží');
  const floorCount = await floors.getByRole('button').count();
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const view = page.getByTestId('foundation-page');
  await expect(view).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(view.locator('.base-choose')).toHaveCount(6);
  await view.getByRole('button', { name: 'Sbalit řez' }).click();
  await expect(view.getByRole('button', { name: 'Rozbalit řez' })).toBeVisible();
  await view.getByRole('button', { name: 'Rozbalit řez' }).click();
  const map = view.getByTestId('base-map');
  await view.getByRole('slider', { name: 'Viditelnost podkladu' }).press('ArrowRight');
  await expect(view.getByTestId('base-overlay')).toHaveAttribute('opacity', '0.29');
  await view.getByRole('button', { name: 'Přiblížit', exact: true }).click();
  await view.getByTestId('base-pin').click();
  await map.click({ position: { x: 140, y: 145 } });
  const marker = view.getByTestId('base-marker');
  await expect(marker).toBeVisible();
  const xy = await view.getByTestId('base-probe').locator('b').textContent();
  const transform = await map.locator(':scope > g').getAttribute('transform');
  await view.getByTestId('level-services').click();
  await expect(view.getByTestId('base-draw-waste')).toBeVisible();
  await view.getByTestId('overlay-strips').click();
  await expect(view.getByTestId('base-overlay')).toHaveCount(1);
  await view.getByTestId('overlay-strips').click();
  await expect(view.getByTestId('base-overlay')).toHaveCount(0);
  await page.keyboard.press('PageUp');
  await expect(view.getByTestId('level-layers')).toHaveAttribute('aria-pressed', 'true');
  await view.getByTestId('level-slab').click();
  await view.getByTestId('slab-thickness').press('PageDown');
  await expect(view.getByTestId('level-slab')).toHaveAttribute('aria-pressed', 'true');
  await view.getByRole('button', { name: /^1\. podlaží/ }).click();
  await expect(map.locator(':scope > g')).toHaveAttribute('transform', transform!);
  await expect(view.getByTestId('base-probe').locator('b')).toHaveText(xy!);
  await expect(marker).toBeVisible();
  await view.getByRole('button', { name: 'Otevřít půdorys' }).click();
  await expect(floors.getByRole('button')).toHaveCount(floorCount);
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 4');
});

test('nový projekt a kanalizace v zadané hloubce pod deskou', async ({ page }) => {
  await newProject(page);
  const base = page.getByTestId('foundation-page');
  const open = async () => {
    await page.getByTestId('area-plan').click();
    await page.getByTestId('open-foundation').click();
    await expect(base).toBeVisible();
  };
  await open();
  await base.getByRole('button', { name: 'Nakreslit obrys' }).click();
  await expect(page.getByTestId('wall-draw-exit')).toBeVisible();
  await drawPolyline(
    page,
    [
      [0, 0],
      [6000, 0],
      [6000, 3000],
      [0, 3000],
    ],
    true,
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await open();
  await base.getByTestId('level-slab').click();
  await base.getByTestId('slab-thickness').fill('150');
  await base.getByTestId('slab-thickness').press('Enter');
  await base.getByTestId('level-services').click();
  const pipe = base.getByTestId('base-pipe-depth');
  await pipe.fill('-300');
  await expect(base.getByTestId('base-draw-waste')).toBeDisabled();
  await pipe.fill('300');
  await base.getByTestId('base-draw-waste').click();
  await expect(page.getByTestId('route-tool-carries')).toHaveValue('waste');
  await expect(page.getByTestId('route-tool-height')).toHaveValue('-450');
  await clickMm(page, 500, 700);
  await clickMm(page, 3500, 700);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await open();
  await base.getByTestId('level-services').click();
  await expect(base.locator('.base-line')).toContainText('-450 → -450 mm');
  await page.setViewportSize({ width: 390, height: 820 });
  await base.getByRole('button', { name: 'O úroveň výš' }).click();
  await expect(base.locator('.base-mobile')).toContainText('Pod deskou');
  await base.locator('.base-mobile').getByText('Pod deskou').click();
  await base.getByTestId('level-strips').click();
  await expect(base.getByTestId('base-earth')).toBeVisible();
});

test('vlastní úseky: rozdělení se stupněm, bednění, nakreslený pas a vynechaná stěna', async ({
  page,
}) => {
  test.setTimeout(25_000);
  await newProject(page);
  await startWalls(page);
  await page.getByRole('button', { name: 'Obvodová', exact: true }).click();
  await drawPolyline(
    page,
    [
      [0, 0],
      [6000, 0],
      [6000, 3000],
      [0, 3000],
    ],
    true,
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const base = page.getByTestId('foundation-page');
  const map = base.getByTestId('base-map');
  const at = async (x: number, y: number) => {
    const [tx, ty, k] = (await map.locator(':scope > g').getAttribute('transform'))!
      .match(/-?[\d.]+(?:e-?\d+)?/g)!
      .map(Number);
    const box = (await map.boundingBox())!;
    return { x: box.x + tx! + x * k!, y: box.y + ty! + y * k! };
  };
  const click = async (x: number, y: number) => {
    const v = await at(x, y);
    await page.mouse.move(v.x, v.y);
    await page.mouse.click(v.x, v.y);
  };
  const commit = async (id: string, value: string) => {
    await base.getByTestId(id).fill(value);
    await base.getByTestId(id).press('Enter');
  };
  await base.getByTestId('strip-new-name').fill('Obvodový pas');
  await base.getByTestId('strip-new-widthMm').fill('600');
  await base.getByTestId('strip-new-heightMm').fill('500');
  await base.getByTestId('strip-new-pick').selectOption('both');
  await base.getByTestId('strip-add').click();
  const strip = base.getByTestId('foundation-strip').first();
  await expect(strip.getByTestId('strip-result')).toContainText('délka 18 m · beton 5,4 m³');
  await strip.getByTestId('strip-formwork-open').click();
  for (const side of ['levá strana', 'pravá strana'])
    await strip.getByTestId('strip-formwork').getByLabel(side).check();
  await expect(strip.getByTestId('strip-result')).toContainText('bednění 18 m²');

  // výběr ve výkresu, rozdělení 6 m na 2 + 4 m a stupeň 200 mm
  await click(2800, 0);
  const editor = strip.getByTestId('run-editor');
  await expect(editor).toBeVisible();
  await expect(base.getByTestId('base-run-axis')).toContainText('6 m × 600 mm');
  await editor.getByTestId('run-split-at').fill('2000');
  await editor.getByTestId('run-split').click();
  await expect(strip.getByTestId('strip-run')).toHaveCount(5);
  await expect(strip.getByTestId('strip-result')).toContainText('beton 5,4 m³');
  await strip.getByTestId('strip-run').filter({ hasText: '4 m' }).click();
  await commit('run-topMm', '-200');
  await expect(editor.getByTestId('run-step')).toHaveText('stupeň dna 200 mm');
  await expect(strip.getByTestId('strip-run').filter({ hasText: 'vlastní hodnoty' })).toHaveCount(
    1,
  );
  // dolní hrana dopočítá výšku
  await commit('run-bottomMm', '-900');
  await expect(editor.getByTestId('run-heightMm')).toHaveValue('700');
  if (shot) await page.screenshot({ path: `${shot}-run.png` });
  await editor.getByTestId('run-reset').click();
  await expect(strip.getByTestId('strip-run')).toHaveCount(4);
  await expect(strip.getByTestId('strip-result')).toContainText('beton 5,4 m³');

  // odebraná stěna: zvýrazní se a jde ji vědomě vynechat
  await editor.getByTestId('run-remove').click();
  await expect(base.getByTestId('base-uncovered')).toHaveCount(1);
  await base.getByTestId('foundation-skip').click();
  await expect(base.getByTestId('foundation-issues')).toHaveCount(0);
  await expect(base.getByTestId('foundation-unskip')).toBeVisible();

  // samostatný pas: klik na osu, pak svisle; Esc ukončí kreslení
  await base.getByTestId('strip-draw').click();
  await click(3000, 30);
  await click(3020, 2980);
  if (shot) await page.screenshot({ path: `${shot}-draw.png` });
  await page.keyboard.press('Escape');
  await base.getByTestId('strip-new-name').fill('Střední pas');
  await base.getByTestId('strip-new-widthMm').fill('400');
  await base.getByTestId('strip-new-heightMm').fill('500');
  await base.getByTestId('strip-add').click();
  const middle = base.getByTestId('foundation-strip').nth(1);
  // jeden konec u obvodového pasu, druhý volný
  await expect(middle.getByTestId('strip-result')).toContainText('délka 2,7 m');
  await expect(base.getByTestId('base-axes')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 820 });
  await expect(middle).toBeVisible();
});

test('deska: otvor, zesílení, přesah strany a vlastní obrys', async ({ page }) => {
  test.setTimeout(45_000);
  await newProject(page);
  await startWalls(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [6000, 0],
      [6000, 3000],
      [0, 3000],
    ],
    true,
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const base = page.getByTestId('foundation-page');
  const map = base.getByTestId('base-map');
  const click = async (x: number, y: number) => {
    const [tx, ty, k] = (await map.locator(':scope > g').getAttribute('transform'))!
      .match(/-?[\d.]+(?:e-?\d+)?/g)!
      .map(Number);
    const box = (await map.boundingBox())!;
    const v = { x: box.x + tx! + x * k!, y: box.y + ty! + y * k! };
    await page.mouse.move(v.x, v.y);
    await page.mouse.click(v.x, v.y);
  };
  const commit = async (id: string, value: string) => {
    await base.getByTestId(id).fill(value);
    await base.getByTestId(id).press('Enter');
  };
  await base.getByTestId('level-slab').click();
  await commit('slab-thickness', '200');
  const result = base.getByTestId('foundation-slab-result');
  const before = await result.textContent();
  // vlastní obrys 5 × 2 m
  await base.getByTestId('slab-draw').click();
  for (const [x, y] of [
    [500, 500],
    [5500, 500],
    [5500, 2500],
    [500, 2500],
    [500, 500],
  ] as const)
    await click(x, y);
  await expect(result).toHaveText('Plocha 10 m², beton 2 m³.');
  await expect(base.getByTestId('slab-outline')).toHaveValue('own');

  await base.getByTestId('feature-new-widthMm').fill('1000');
  await base.getByTestId('feature-new-lengthMm').fill('500');
  await base.getByTestId('feature-place').click();
  await click(1500, 1500);
  await expect(result).toHaveText('Plocha 9,5 m², beton 1,9 m³.');
  await base.getByTestId('feature-kind').selectOption('thickening');
  await base.getByTestId('feature-new-widthMm').fill('1000');
  await base.getByTestId('feature-new-lengthMm').fill('1000');
  await base.getByTestId('feature-new-depthMm').fill('100');
  await base.getByTestId('feature-place').click();
  await click(4000, 1500);
  await expect(result).toHaveText('Plocha 9,5 m², beton 2 m³.');
  // výběr ve výkresu a celková tloušťka místo přírůstku
  await click(4000, 1500);
  await commit('feature-total', '400');
  await expect(base.getByTestId('feature-depth')).toHaveValue('200');
  await expect(result).toHaveText('Plocha 9,5 m², beton 2,1 m³.');
  if (shot) await page.screenshot({ path: `${shot}-slab.png` });

  // strana vlastního obrysu o 500 mm ven
  await base.getByTestId('slab-sides').click();
  await base.getByTestId('slab-side').first().click();
  await expect(base.getByTestId('base-side')).toHaveCount(1);
  await base.getByTestId('slab-side-by').fill('500');
  await base.getByTestId('slab-side-move').click();
  await expect(result).toContainText('Plocha 12 m²');

  // otvor do štěrku: neurčený dopad se ohlásí
  await base.getByTestId('level-layers').click();
  await base.getByTestId('foundation-layers-new-name').fill('Štěrk');
  await base.getByTestId('foundation-layers-new-thicknessMm').fill('200');
  await base.getByTestId('foundation-layers-add').click();
  await expect(base.getByTestId('layer-volume')).toContainText('0,2 m³ v zesílení desky');

  // dovoz štěrku podle dodavatele: bez hustoty chybí tuny, pak i jízdy
  await base.getByTestId('layer-supply').click();
  await base.getByTestId('supply-basis').selectOption('factor');
  const supply = async (k: string, v: string) => {
    await base.getByTestId(`supply-${k}`).fill(v);
    await base.getByTestId(`supply-${k}`).press('Enter');
  };
  await supply('value', '1,2');
  await expect(base.getByTestId('supply-result')).toContainText('sypaný objem');
  await expect(base.getByTestId('supply-result')).not.toContainText(' t ');
  await supply('densityTm3', '1,6');
  await supply('truckM3', '10');
  await supply('truckT', '4');
  await expect(base.getByTestId('supply-result')).toContainText('jízdy:');

  // objednávka betonu ve výkazu
  await base.getByTestId('base-bill').click();
  await expect(base.getByTestId('orders-free')).toContainText('deska');
  await base.getByTestId('order-new').fill('Deska');
  await base.getByTestId('order-add').click();
  const order = base.getByTestId('foundation-order');
  await order.getByRole('checkbox', { name: /deska/ }).check();
  await order.getByTestId('order-reservePct').fill('5');
  await order.getByTestId('order-reservePct').press('Enter');
  await order.getByTestId('order-stepM3').fill('0,5');
  await order.getByTestId('order-stepM3').press('Enter');
  await order.getByTestId('order-truckM3').fill('2');
  await order.getByTestId('order-truckM3').press('Enter');
  await expect(order.getByTestId('order-result')).toContainText(/Objednat \d+(,5)? m³ · mixy:/);
  await order.scrollIntoViewIfNeeded();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-orders.png' });
  await base.getByTestId('level-slab').click();
  await expect(base.getByTestId('foundation-issues')).toContainText('Otvor skrz: určete');
  await base.getByTestId('foundation-issues').getByRole('button', { name: 'Ukázat' }).click();
  await base.getByTestId('feature-cutsLayers').selectOption('true');
  await expect(base.getByTestId('foundation-issues')).toHaveCount(0);

  await base.getByTestId('slab-outline').selectOption('walls');
  await base.getByTestId('feature-remove').click();
  await expect(base.getByTestId('slab-feature')).toHaveCount(1);
  expect(await result.textContent()).not.toBe(before);
  await base.getByTestId('slab-side').first().click();
  await commit('slab-side-overhang', '300');
  await expect(base.getByTestId('slab-side').first()).toContainText('přesah 300 mm');
});

test('síť: přesah v okách, návrh pokládky, nářez, ruční posun a výkaz v tabulích', async ({
  page,
}) => {
  test.setTimeout(45_000);
  await newProject(page);
  await startWalls(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [6000, 0],
      [6000, 3000],
      [0, 3000],
    ],
    true,
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const base = page.getByTestId('foundation-page');
  const commit = async (id: string, value: string) => {
    await base.getByTestId(id).fill(value);
    await base.getByTestId(id).press('Enter');
  };
  await base.getByTestId('level-slab').click();
  await commit('slab-thickness', '150');
  await commit('slab-mesh', 'KARI');
  await base.getByTestId('base-mesh').click();
  await base.getByTestId('sheet-new-name').fill('Síť A');
  await base.getByTestId('sheet-new-lengthMm').fill('3000');
  await base.getByTestId('sheet-new-widthMm').fill('2000');
  await base.getByTestId('sheet-add').click();
  await base.getByTestId('mesh-sheet').locator('summary').click();
  await commit('sheet-pitchLMm', '100');
  await commit('sheet-pitchWMm', '150');

  // z označení a počtu vrstev vznikne první vrstva, chybějící údaje se vypíšou
  await base.getByTestId('mesh-add').click();
  await expect(base.getByTestId('mesh-layer')).toHaveCount(1);
  await expect(base.getByTestId('mesh-missing')).toContainText('přesahy, krytí u okrajů');
  await commit('mesh-edgeCoverMm', '50');
  await commit('mesh-lap-l', '2');
  await expect(base.getByTestId('mesh-lap-l-mm')).toHaveText('hrany 200 mm');
  await expect(base.getByTestId('mesh-lap-w-mm')).toHaveText('hrany 300 mm');

  await base.getByTestId('mesh-propose').click();
  await expect(base.getByTestId('mesh-variant').first()).toHaveAttribute('aria-pressed', 'true');
  await expect(base.getByTestId('mesh-variant').first()).toContainText('nových tabulí');
  // návrh se jen ukazuje, uloží ho až potvrzení
  await expect(base.getByTestId('mesh-result')).toHaveCount(0);
  await expect(base.getByTestId('mesh-piece').first()).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-mesh.png' });
  await base.getByTestId('mesh-use').click();
  await expect(base.getByTestId('mesh-ok')).toBeVisible();
  await base.getByTestId('mesh-cut-plan').click();
  await base.getByTestId('mesh-cut-sheet').first().click();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-mesh-cut.png' });

  await base.getByTestId('base-bill').click();
  await expect(base.getByTestId('foundation-materials')).toContainText('Síť A 3000 × 2000 mm');
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    base.getByTestId('order-xlsx').click(),
  ]);
  expect(file.suggestedFilename()).toMatch(/^Základy – nákup.*\.xlsx$/);
  await base.getByTestId('sheets-group').selectOption('mesh');
  await base.getByTestId('sheets-paper').selectOption('A3-');
  const [sheets] = await Promise.all([
    page.waitForEvent('download'),
    base.getByTestId('sheets-pdf').click(),
  ]);
  expect(sheets.suggestedFilename()).toMatch(/^Základy – montážní listy.*\.pdf$/);
  await expect(base.getByTestId('sheets-message')).toContainText('listů');
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-order.png' });
  await base.getByTestId('base-mesh').click();

  // ruční posun díl zamkne a chybu hned ohlásí
  await base.getByTestId('mesh-piece').last().click();
  await base.getByTestId('mesh-move-u').fill('1200');
  await base.getByTestId('mesh-move').click();
  await expect(base.getByTestId('mesh-lock')).toBeChecked();
  await expect(base.getByTestId('mesh-issues')).toContainText('mm');
  await base.getByTestId('mesh-issues').getByRole('button', { name: 'Ukázat' }).first().click();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-mesh-bad.png' });
  await base.getByTestId('base-bill').click();
  await expect(base.getByTestId('mesh-bill-note')).toBeVisible();
  await expect(base.getByTestId('foundation-materials')).toContainText('m²');
});

test('ztracené bednění nad pasem: typ, řady, cíl a kolize s deskou', async ({ page }) => {
  test.setTimeout(90_000);
  await newProject(page);
  await startWalls(page);
  await page.getByRole('button', { name: 'Obvodová', exact: true }).click();
  await drawPolyline(
    page,
    [
      [0, 0],
      [6000, 0],
      [6000, 3000],
      [0, 3000],
    ],
    true,
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const base = page.getByRole('region', { name: 'Základy' });
  await base.getByTestId('level-slab').click();
  await base.getByTestId('slab-thickness').fill('150');
  await base.getByTestId('slab-thickness').press('Enter');
  await base.getByTestId('level-strips').click();
  for (const [k, v] of Object.entries({
    name: 'Pas',
    widthMm: '600',
    heightMm: '400',
  }))
    await base.getByTestId(`strip-new-${k}`).fill(v);
  await base.getByTestId('strip-new-pick').selectOption('both');
  await base.getByTestId('strip-add').click();
  await base.getByTestId('strip-top').fill('-800');
  await base.getByTestId('strip-top').press('Enter');

  await base.getByTestId('base-blocks').click();
  for (const [k, v] of Object.entries({
    name: 'Tvárnice 30',
    lengthMm: '500',
    heightMm: '250',
    widthMm: '300',
  }))
    await base.getByTestId(`block-type-${k}`).fill(v);
  await base.getByTestId('block-type-add').click();
  await base.getByTestId('blocks-rows').fill('3');
  await base.getByTestId('blocks-add').click();
  await expect(base.getByTestId('block-run')).toHaveCount(4);
  await expect(base.getByTestId('block-run').first()).toContainText('řad 3 · -800 → -50 mm');
  // deska má spodek níž než vršek třetí řady
  await expect(base.getByTestId('block-issues')).toContainText('do desky');
  const target = base.getByTestId('block-target');
  await target.fill('-160');
  await target.press('Enter');
  await expect(base.getByTestId('block-target-rows')).toContainText('celé řady: 2, zbývá 140 mm');
  await base.getByTestId('block-use-rows').click();
  await expect(base.getByTestId('block-run').first()).toContainText('řad 2');
  await expect(base.getByTestId('block-issues')).toContainText('zbývá 140 mm');
  await expect(base.getByTestId('block-issues')).not.toContainText('do desky');
  if (shot) await page.screenshot({ path: `${shot}-blocks.png` });
  // výběr na plánu
  await base.getByTestId('block-wall').first().click();
  await expect(base.locator('[data-testid=block-run][aria-pressed=true]')).toHaveCount(3);
  // typ s bedněním smazat nejde, kopie ano
  await base.getByTestId('block-type').locator('summary').first().click();
  await base.getByTestId('block-type-copy').click();
  await expect(base.getByTestId('block-type')).toHaveCount(2);
  if (shot) await page.screenshot({ path: `${shot}-blocks-type.png` });

  // kladečský plán: bez pravidel jen celé kusy, s nimi vazba a sdílené dořezy
  await expect(base.getByTestId('lay-missing')).toContainText('zda se smí řezat');
  const rules = base.getByTestId('block-type').first();
  await rules.getByTestId('lay-cuts').selectOption('any');
  for (const [k, v] of Object.entries({ 'min-cut': '100', kerf: '3', bond: '100' })) {
    await rules.getByTestId(`lay-${k}`).fill(v);
    await rules.getByTestId(`lay-${k}`).press('Enter');
  }
  await expect(base.getByTestId('lay-missing')).toHaveCount(0);
  await expect(base.getByTestId('lay-issues-title')).toHaveCount(0);
  // výplň: bez údaje pro dořezy zůstane neúplná
  await expect(base.getByTestId('fill-total')).toContainText('Chybí spotřeba výplně');
  await rules.getByTestId('block-fill').selectOption('lPerPiece');
  await rules.getByTestId('block-piece-fill').fill('15');
  await rules.getByTestId('block-piece-fill').press('Enter');
  await rules.getByTestId('block-pallet').fill('30');
  await rules.getByTestId('block-pallet').press('Enter');
  await expect(base.getByTestId('fill-total')).toContainText(
    'Doloženo 1,020 m³, chybí údaj pro díly: 6',
  );
  await rules.getByTestId('block-fill-ratio').check();
  await expect(base.getByTestId('fill-total')).toContainText('Výplň 1,0');
  await expect(base.getByTestId('fill-pallets')).toContainText(
    'dokoupit 73 ks. Celé palety 2 a 13 ks',
  );
  await base.getByTestId('lay-next').click();
  await expect(base.getByTestId('lay-course')).toContainText('Řada 1 z 2');
  await base.getByTestId('fill-by').selectOption('walls');
  await base.getByTestId('fill-group').first().click();
  await expect(base.getByTestId('fill-group').first()).toHaveAttribute('aria-pressed', 'true');
  await base.getByTestId('fill-total').scrollIntoViewIfNeeded();
  if (shot) await page.screenshot({ path: `${shot}-blocks-fill.png` });
  await base.getByTestId('lay-next').click();
  await expect(base.getByTestId('lay-next')).toBeDisabled();
  const laid = base.getByTestId('laid-block');
  const total = await laid.count();
  expect(total).toBeGreaterThan(30);
  await laid.nth(3).click();
  await expect(base.getByTestId('laid-detail')).toContainText('Řada 2, od začátku úseku');
  await base.getByTestId('laid-detail').scrollIntoViewIfNeeded();
  if (shot) await page.screenshot({ path: `${shot}-blocks-lay.png` });
  await base.getByTestId('laid-lock-row').click();
  await laid.nth(3).click();
  await expect(base.getByTestId('laid-lock')).toHaveText('Vrátit k návrhu');
  await base.getByTestId('laid-at').fill('0');
  await base.getByTestId('laid-at').press('Enter');
  await expect(base.getByTestId('lay-issues')).toContainText('ručně položený kus přesahuje');
  await base.getByTestId('base-bill').click();
  await expect(base.getByTestId('foundation-materials')).toContainText('Tvárnice 30');
});

test('výztuž po prutech: podélné pruty, rohy, třmínky a nářez', async ({ page }) => {
  test.setTimeout(90_000);
  await newProject(page);
  await startWalls(page);
  await page.getByRole('button', { name: 'Obvodová', exact: true }).click();
  await drawPolyline(
    page,
    [
      [0, 0],
      [6000, 0],
      [6000, 3000],
      [0, 3000],
    ],
    true,
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const base = page.getByTestId('foundation-page');
  const commit = async (id: string, value: string) => {
    await base.getByTestId(id).fill(value);
    await base.getByTestId(id).press('Enter');
  };
  await base.getByTestId('strip-new-name').fill('Pas');
  await base.getByTestId('strip-new-widthMm').fill('500');
  await base.getByTestId('strip-new-heightMm').fill('800');
  await base.getByTestId('strip-new-pick').selectOption('both');
  await base.getByTestId('strip-add').click();
  await base.getByTestId('base-rebar').click();
  await expect(base.getByTestId('rebar-states')).toContainText('Pas: bez zadání');
  for (const [k, v] of Object.entries({
    name: 'B500B',
    diameterMm: '12',
    kgPerM: '0,5',
    lengthMm: '6000',
  }))
    await base.getByTestId(`steel-${k}`).fill(v);
  await base.getByTestId('steel-add').click();

  // podélné pruty: bez kotvení se hlásí chybějící detail
  await base.getByTestId('rebar-mark').fill('1');
  await base.getByTestId('rebar-add').click();
  await base.getByTestId('rebar-level-new-fromBottomMm').fill('60');
  await base.getByTestId('rebar-level-new-count').fill('4');
  await base.getByTestId('rebar-level-add').click();
  await expect(base.getByTestId('rebar-issues')).toContainText('chybí ukončení prutu');
  await commit('rebar-startAddMm', '-50');
  await commit('rebar-endAddMm', '-50');
  await expect(base.getByTestId('rebar-issues')).toHaveCount(0);
  await expect(base.getByTestId('rebar-line')).toHaveCount(4);
  await commit('rebar-cover', '50');
  await expect(base.getByTestId('rebar-section').locator('circle')).toHaveCount(4);
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-rebar-along.png' });

  // rohové L jen jednou na roh
  await base.getByTestId('rebar-mark').fill('R');
  await base.getByTestId('rebar-kind').selectOption('corner');
  await base.getByTestId('rebar-add').click();
  await expect(base.getByTestId('rebar-point')).toHaveCount(4);
  await base.getByTestId('rebar-shape').selectOption('l');
  for (const leg of ['600', '600']) {
    await base.getByTestId('rebar-leg-new-mm').fill(leg);
    await base.getByTestId('rebar-leg-add').click();
  }
  await expect(base.getByTestId('rebar-result')).toContainText('4 × 1 200 mm · 4,8 m · 2,4 kg');
  await expect(base.getByTestId('rebar-sketch')).toContainText('600');

  // třmínky v rozteči; poloha se nedomýšlí
  await base.getByTestId('rebar-mark').fill('T');
  await base.getByTestId('rebar-kind').selectOption('across');
  await base.getByTestId('rebar-add').click();
  await expect(base.getByTestId('rebar-issues')).toContainText('nejsou zadané polohy');
  await commit('rebar-firstMm', '0');
  await commit('rebar-lastMm', '0');
  await commit('rebar-spacingMm', '500');
  await commit('rebar-developed', '1400');
  await commit('rebar-start-z', '-900');
  await expect(base.getByTestId('rebar-height')).toContainText('Horní konec vůči ±0 je 500 mm');
  await commit('rebar-start-z', '');
  await expect(base.getByTestId('rebar-height')).toHaveCount(0);
  await expect(base.getByTestId('rebar-issues')).toHaveCount(0);
  await expect(base.getByTestId('rebar-result')).toContainText('36 × 1 400 mm');
  await base.getByTestId('rebar-cuts').click();
  await expect(base.getByTestId('rebar-cut')).toContainText('× 6 000 mm');
  await base.getByTestId('rebar-cut').scrollIntoViewIfNeeded();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-rebar-cut.png' });

  // klepnutí na prut v plánu vybere položku
  await base.getByTestId('rebar-item').nth(2).click();
  await expect(base.getByTestId('rebar-edit')).toHaveCount(0);
  await base
    .getByTestId('rebar-line')
    .first()
    .click({ force: true, position: { x: 60, y: 1 } });
  await expect(base.locator('[data-testid=rebar-item][aria-pressed=true]')).toHaveCount(1);
  await expect(base.getByTestId('rebar-states')).toContainText('Pas: podle prutů');
  await base.getByTestId('base-bill').click();
  await expect(base.getByTestId('foundation-materials')).toContainText('B500B ⌀12');
  // nákup po tyčích, cena a odkaz zpět na položku
  await base.getByTestId('report-kind').selectOption('rebar');
  await base.getByTestId('report-row').click();
  await expect(base.getByTestId('report-detail')).toContainText('× tyč 6 000 mm');
  await expect(base.getByTestId('report-detail')).toContainText('Nákup vychází z plánu');
  await commit('report-price', '30');
  await expect(base.getByTestId('report-total')).toContainText('Materiál 1 980,00');
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-report.png' });
  await base.getByTestId('report-source').filter({ hasText: 'Výztuž · R' }).click();
  await expect(base.getByTestId('rebar-edit')).toContainText('Položka R');
  // z rozpočtu na stejné místo a zpět
  await base.getByTestId('base-bill').click();
  await base.getByRole('button', { name: 'Otevřít rozpočet' }).click();
  const row = page.locator('tr[data-item*="B500B"]');
  await row.getByRole('button', { name: 'Najít ve výkresu' }).click();
  await row.locator('li button', { hasText: 'Výztuž · T' }).click();
  await expect(base.getByTestId('rebar-edit')).toContainText('Položka T');
});

test('zemnič podle pasů: obvod, spoje, provedení a nákup', async ({ page }) => {
  test.setTimeout(90_000);
  await newProject(page);
  await startWalls(page);
  await page.getByRole('button', { name: 'Obvodová', exact: true }).click();
  await drawPolyline(
    page,
    [
      [0, 0],
      [6000, 0],
      [6000, 3000],
      [0, 3000],
    ],
    true,
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const base = page.getByTestId('foundation-page');
  const commit = async (id: string, value: string) => {
    await base.getByTestId(id).fill(value);
    await base.getByTestId(id).press('Enter');
  };
  await base.getByTestId('strip-new-name').fill('Obvodový pas');
  await base.getByTestId('strip-new-widthMm').fill('500');
  await base.getByTestId('strip-new-heightMm').fill('800');
  await base.getByTestId('strip-new-pick').selectOption('both');
  await base.getByTestId('strip-add').click();
  await base.getByTestId('base-earth').click();

  // bez výšky a vodiče nejde nic přidat
  await expect(base.getByTestId('earth-strip-add')).toBeDisabled();
  await base.getByTestId('earth-strip-aboveMm').fill('100');
  await base.getByTestId('earth-strip-material').fill('FeZn 30 × 4');
  await base.getByTestId('earth-strip-add').click();
  await expect(base.getByTestId('earthwork-summary')).toContainText('uzavřený · spojů 0');
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-earth-loop.png' });

  // spoj vznikne až rozdělením vodiče a bez provedení je nevyřešený
  await base.getByTestId('earth-bends').click();
  await base.getByTestId('earth-split').first().click();
  await expect(base.getByTestId('earthwork-summary')).toContainText('spojů 1, nevyřešených 1');
  await base.getByTestId('earth-joint-mark').click();
  await expect(base.getByTestId('earth-joint-issues')).toContainText('Vyberte provedení');
  await base.getByTestId('earth-details').click();
  await base.getByTestId('earth-detail-name').fill('Podélný spoj');
  await base.getByTestId('earth-detail-add').click();
  await base.getByTestId('earth-detail').locator('summary').click();
  await commit('earth-clamp', 'SR 02');
  await commit('earth-clamp-count', '2');
  await base.getByTestId('earth-protection').selectOption('product');
  await commit('earth-protection-name', 'Páska');
  await commit('earth-perJoint', '0,8');
  await commit('earth-packSize', '2');
  await commit('earth-materials', 'FeZn 30 × 4');
  for (const k of ['concrete', 'soil', 'air']) await base.getByTestId(`earth-env-${k}`).check();
  await expect(base.getByTestId('earthwork-buy')).toContainText('2 ks');
  await expect(base.getByTestId('earthwork-buy')).toContainText('1 × 2 m, zbude 1,2');
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-earth-joint.png' });

  // dělení: 18 m obvodu s jedním zamčeným spojem v rohu
  await base.getByTestId('earth-stock-m').fill('10');
  await base.getByTestId('earth-stock-add').click();
  await base.getByTestId('earth-cut-propose').click();
  await expect(base.getByTestId('earth-cut-blocked')).toContainText('zadejte přesah');
  await commit('earth-lap', '200');
  await base.getByTestId('earth-cut-propose').click();
  await expect(base.getByTestId('earth-cut-variant')).toContainText('dílů 2, spojů 2, koupit 2 ks');
  await expect(base.getByTestId('earth-cut-variants')).toContainText('Prokázané minimum');
  // ukázka se zatím neukládá
  await expect(base.getByTestId('earth-joint-mark')).toHaveCount(1);
  await base.getByTestId('earth-cut-use').click();
  await expect(base.getByTestId('earth-joint-mark')).toHaveCount(2);
  await expect(base.getByTestId('earth-cut-pieces').locator('tbody tr')).toHaveCount(2);
  await expect(base.getByTestId('earthwork-buy')).toContainText('4 ks');
  await base.getByTestId('earth-cut-pieces').scrollIntoViewIfNeeded();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-earth-cut.png' });

  // vývod: kliknutí na zemnič nakreslí holou a izolovanou část
  await base.getByTestId('earth-lead-new').click();
  await expect(base.getByTestId('earth-lead-pick')).toBeDisabled();
  await base.getByTestId('earth-lead-new-purpose').selectOption('spare');
  await base.getByTestId('earth-lead-new-height').fill('500');
  await base.getByTestId('earth-lead-new-kind').selectOption('both');
  await base.getByTestId('earth-lead-new-bare').fill('FeZn 30 × 4');
  await base.getByTestId('earth-lead-new-insulated').fill('CYA 25');
  await base.getByTestId('earth-lead-new-change').fill('0');
  await base.getByTestId('earth-lead-pick').click();
  const mark = (await base.getByTestId('earth-joint-mark').first().boundingBox())!;
  const map = (await base.getByTestId('base-map').boundingBox())!;
  await page.mouse.click(map.x + map.width / 2, mark.y + mark.height / 2);
  await expect(base.getByTestId('earth-lead')).toContainText('V01 · připravená rezerva');
  await expect(base.getByTestId('earth-lead')).toContainText('500 mm nad podlahou');
  await base.getByTestId('earth-lead-mark').click();
  await expect(base.getByTestId('earth-lead-dim')).toHaveText(['250', /^32\d\d$/]);
  await commit('earth-lead-extra', '300');
  await base.getByTestId('earth-lead-item-name').fill('Chránička 50');
  await base.getByTestId('earth-lead-item-length').fill('500');
  await base.getByTestId('earth-lead-item-add').click();
  await expect(base.getByTestId('earth-lead-items')).toContainText('délka 500 mm');
  await expect(base.getByTestId('earthing-quantities')).toContainText('CYA 25');
  await base.getByTestId('earth-lead').scrollIntoViewIfNeeded();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-earth-lead.png' });
});

for (const mobile of [false, true]) {
  test.describe(mobile ? 'Mobilní rozložení' : 'Počítač', () => {
    test.use(
      mobile ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {},
    );
    test('sledovat odpad z půdorysu přes desku až mezi pasy a zpět', async ({ page }) => {
      let p = loadEdc(
        new Uint8Array(
          readFileSync(new URL('../../../fixtures/foundation/house-a.edc', import.meta.url)),
        ),
      ).project;
      const ids = createSeededIdGenerator(9);
      p = execute(
        p,
        addRoutePath({
          floorId: p.floorOrder[0]!,
          points: [
            { x: 3000, y: 3000, zMm: 500 },
            { x: 3000, y: 3000, zMm: -700 },
            { x: 3250, y: 3000, zMm: -705 },
            { x: 3250, y: 5000, zMm: -745 },
          ],
          laying: 'floorConduit',
          zMm: 0,
          pipe: { discipline: 'waste', diameterMm: 110 },
        }),
        { ids, actor: 'user' },
      ).state;
      await page.goto('/');
      await expect(page.getByTestId('floors')).toBeVisible();
      await page.getByTestId('open-input').setInputFiles({
        ...{ name: 'dum.edc', mimeType: 'application/zip' },
        buffer: Buffer.from(saveEdc(p, { assets: {} })),
      });
      await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A');
      await page.getByTestId('area-plan').click();
      await page.getByTestId('open-foundation').click();
      const view = page.getByTestId('foundation-page');
      await expect(view).toBeVisible();
      const picker = view.locator('.base-mobile button[aria-expanded]');
      const services = async () => {
        if (await picker.isVisible()) await picker.click();
        await view.getByTestId('level-services').click();
        await expect(view.getByTestId('level-services')).toHaveAttribute('aria-pressed', 'true');
      };
      await services();
      await view.getByTestId('base-line-follow').first().click();
      const steps = view.getByTestId('trace-step');
      await expect(steps).toHaveCount(3);
      await expect(steps.nth(1)).toContainText('odskok 250 mm');
      await expect(view.getByTestId('trace-no-opening')).toHaveCount(1);
      await expect(view.getByTestId('base-marker')).toBeVisible();
      await expect(view.locator('[data-hit=true]')).toHaveCount(4);
      const transform = await view
        .getByTestId('base-map')
        .locator(':scope > g')
        .getAttribute('transform');
      await steps.nth(1).click();
      await expect(view.getByTestId('trace-offset')).toHaveText('250 mm');
      if (shot) await page.screenshot({ path: `${shot}-trace.png` });
      // chybějící otvor jen nabídne, nic nezaloží
      await view.getByTestId('trace-no-opening').getByRole('button').click();
      await expect(view.getByTestId('level-slab')).toHaveAttribute('aria-pressed', 'true');
      await expect(view.getByTestId('slab-crossings')).toBeVisible();
      if (shot) await page.screenshot({ path: `${shot}-trace-slab.png` });
      await expect(view.getByTestId('base-map').locator(':scope > g')).toHaveAttribute(
        'transform',
        transform!,
      );
      await expect(page.getByRole('button', { name: 'Zpět', exact: true })).toBeDisabled();
      await view.getByTestId('trace-stop').click();
      await expect(view.getByTestId('base-trace')).toHaveCount(0);

      // z výkresu jedním klepnutím a zpět na stejný výběr
      await services();
      await view.locator('.base-line').last().click();
      await page.getByTestId('related-trace').click();
      await expect(steps).toHaveCount(3);
      await page.setViewportSize({ width: 390, height: 820 });
      await expect(steps.first()).toBeAttached();
      if (shot) await page.screenshot({ path: `${shot}-trace-phone.png` });
      await page.getByTestId('back-to-plan').click();
      await expect(page.getByTestId('related-trace')).toBeVisible();
    });

    test('EDC 66 zachová výkaz pasu po importu i obnově z místního úložiště', async ({ page }) => {
      await page.goto('/');
      await expect(page.getByTestId('floors')).toBeVisible();
      await page.getByTestId('open-input').setInputFiles('../../fixtures/foundation/house-v66.edc');
      for (const reload of [false, true]) {
        if (reload) await page.reload();
        await expect(page.getByLabel('Název projektu')).toHaveValue('Dům 66');
        const base = page.getByTestId('foundation-page');
        if (!(await base.isVisible())) {
          await page.getByTestId('area-plan').click();
          await page.getByTestId('open-foundation').click();
        }
        await expect(base.getByTestId('strip-result')).toContainText('délka 36 m · beton 14,4 m³');
        await base.getByTestId('base-bill').click();
        await expect(base.getByTestId('foundation-materials')).toContainText('14,4');
      }
    });
  });
}

test('zrušení výpočtu sítě ponechá přijatý plán a dovolí nový návrh', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('floors')).toBeVisible();
  await page.getByTestId('open-input').setInputFiles('../../fixtures/foundation/house-a.edc');
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const base = page.getByTestId('foundation-page');
  await base.getByTestId('level-slab').click();
  await base.getByTestId('base-mesh').click();
  const result = base.getByTestId('mesh-result');
  await expect(result).toBeVisible();
  const original = await result.textContent();
  const start = base.getByTestId('mesh-propose');
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const script = /mesh\.worker[^/]*\.js/;
  await page.route(
    script,
    async (route) => {
      await wait;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    const requested = page.waitForRequest(script);
    await start.click();
    await requested;
    await expect(start).toHaveText('Zrušit výpočet');
    await start.click();
    await expect(base.getByTestId('mesh-variants')).toHaveCount(0);
    await expect(result).toHaveText(original!);
  } finally {
    release();
  }
  await start.click();
  await expect(base.getByTestId('mesh-variant').first()).toBeVisible();
  await base.getByRole('button', { name: 'Zahodit návrh', exact: true }).click();
  await expect(result).toHaveText(original!);
  await expect(page.getByRole('button', { name: 'Zpět', exact: true })).toBeDisabled();
});

test('zrušení výpočtu sítě během práce na desce 24 × 18 m', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('floors')).toBeVisible();
  await page.getByTestId('open-input').setInputFiles({
    name: 'deska.edc',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(saveEdc(largeMeshProject(), { assets: {} })),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('Zkušební deska');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const base = page.getByTestId('foundation-page');
  await base.getByTestId('level-slab').click();
  await base.getByTestId('base-mesh').click();
  const start = base.getByTestId('mesh-propose');
  // Zpomalíme až opakované čtení rozteče v reálném výpočtu. Bez závodu s rychlostí CPU.
  const script = /mesh\.worker[^/]*\.js/;
  await page.route(
    script,
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        body:
          (await response.text()) +
          `
;{
  const compute = self.onmessage;
  self.onmessage = event => {
    const sheet = event.data.project.foundation.sheets[0];
    const pitch = sheet.pitchLMm;
    let reads = 0;
    Object.defineProperty(sheet, 'pitchLMm', {get() {
      if (++reads === 10) {
        console.info('mesh-in-progress');
        const end = performance.now() + 8000;
        while (performance.now() < end) {}
      }
      return pitch;
    }});
    compute(event);
  };
}`,
      });
    },
    { times: 1 },
  );
  const running = page.waitForEvent('console', (m) => m.text() === 'mesh-in-progress');
  const spawned = page.waitForEvent('worker', (w) => script.test(w.url()));
  await start.click();
  const worker = await spawned;
  await running;
  const closed = new Promise<void>((resolve) => worker.once('close', () => resolve()));
  await expect(start).toHaveText('Zrušit výpočet');
  await start.click();
  await closed;
  await expect(base.getByTestId('mesh-variants')).toHaveCount(0);
  await start.click();
  await expect(base.getByTestId('mesh-variant').first()).toContainText('95 nových tabulí');
  await base.getByText('Jak probíhal výpočet', { exact: true }).click();
  await expect(base.getByText(/Úplné kontroly 56/)).toBeVisible();
  await base.getByRole('button', { name: 'Zahodit návrh', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Zpět', exact: true })).toBeDisabled();
});

test('vývod a pruty ve druhé řadě bednění', async ({ page }) => {
  const house = loadEdc(
    new Uint8Array(
      readFileSync(new URL('../../../fixtures/foundation/house-a.edc', import.meta.url)),
    ),
  ).project;
  const { state } = execute(
    house,
    saveBars({
      mark: 'P3',
      typeId: house.foundation!.barTypes[0]!.id,
      targets: [{ kind: 'blocks', wallId: null }],
      placing: {
        kind: 'along',
        levels: [],
        rows: [{ row: 2, count: 2 }],
        startAddMm: 0,
        endAddMm: 0,
        lapZones: null,
        staggerMm: null,
      },
    }),
    { ids: createSeededIdGenerator(285), actor: 'user' },
  );
  await page.goto('/');
  await expect(page.getByTestId('floors')).toBeVisible();
  await page.getByTestId('open-input').setInputFiles({
    name: 'vystuz.edc',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(saveEdc(state, { assets: {} })),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const base = page.getByTestId('foundation-page');
  await base.getByTestId('level-strips').click();
  await base.getByTestId('base-earth').click();
  await base.getByTestId('earth-lead').first().click();
  await expect(base.getByTestId('earth-lead-bars')).toContainText('Prut P3 · Ø 12 mm · 2. řada');
  await base.getByTestId('earth-lead').last().click();
  await expect(base.getByTestId('earth-lead-bars')).toContainText('Neznámý rozměr vodiče');
});

test('překrývající se svislé pruty v 3D a ve výkazu výztuže', async ({ page }) => {
  const house = loadEdc(
    new Uint8Array(
      readFileSync(new URL('../../../fixtures/foundation/house-a.edc', import.meta.url)),
    ),
  ).project;
  const group = house.foundation!.bars[1]!;
  const ctx = { ids: createSeededIdGenerator(289), actor: 'user' as const };
  const first = execute(house, saveBars({ id: group.id, verticalStartMm: -750 }), ctx).state;
  const { state } = execute(
    first,
    saveBars({
      typeId: group.typeId,
      shape: group.shape,
      targets: group.targets,
      placing: group.placing,
      mark: 'V3',
      verticalStartMm: -700,
    }),
    ctx,
  );
  await page.goto('/');
  await expect(page.getByTestId('floors')).toBeVisible();
  await page.getByTestId('open-input').setInputFiles({
    name: 'pruty.edc',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(saveEdc(state, { assets: {} })),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A');
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const dialog = page.getByRole('region', { name: '3D náhled stavby' });
  await dialog.getByLabel('Svislé pruty').check();
  await expect(dialog.getByTestId('model3-bars')).toContainText(
    /Zobrazeno [1-9]\d* prutů.*\([1-9]\d*\)/,
  );
  await expect(dialog.locator('canvas')).toBeVisible();
  await dialog.getByRole('button', { name: 'Zavřít', exact: true }).click();
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const base = page.getByTestId('foundation-page');
  await base.getByTestId('level-strips').click();
  await base.getByTestId('base-rebar').click();
  await base.getByTestId('bar-conflicts').getByRole('button', { name: 'V3' }).click();
  await expect(base.getByTestId('rebar-edit')).toContainText('V3');
});
test('pracovní plocha: prázdný projekt, mezery ve výkazu, klávesnice a malá obrazovka', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await newProject(page);
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const dialog = page.getByRole('region', { name: 'Základy' });
  // bez stěn není co převzít
  await expect(dialog.getByTestId('base-import')).toBeDisabled();
  await dialog.getByRole('button', { name: 'Nakreslit obrys' }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByTestId('open-input').setInputFiles({
    name: 'Zaklady.edc',
    mimeType: 'application/zip',
    buffer: readFileSync('../../fixtures/foundation/house-lps-v66.edc'),
  });
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const gap = dialog.getByTestId('foundation-gaps').getByRole('button', { name: 'výztuž' });
  await gap.focus();
  await page.keyboard.press('Enter');
  await expect(dialog.locator('[data-testid=foundation-strip][data-current=true]')).toHaveCount(1);
  await expect(dialog.getByTestId('strip-rebar')).toBeFocused();
  await page.keyboard.type('12');
  await page.keyboard.press('Enter');
  await expect(gap).toHaveCount(0);

  // přepnutí záložky nemění přiblížení plánu
  const map = dialog.getByTestId('base-map');
  await dialog.getByRole('button', { name: 'Přiblížit' }).click();
  const box = await map.getAttribute('viewBox');
  await dialog.getByTestId('base-blocks').click();
  expect(await map.getAttribute('viewBox')).toBe(box);
  await dialog.getByTestId('base-edit').click();
  await expect(dialog.locator('[data-testid=foundation-strip][data-current=true]')).toHaveCount(1);

  // Escape ukončí kreslení a nic nezapíše
  await dialog.getByTestId('strip-draw').click();
  await expect(dialog.getByTestId('strip-draw')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(dialog.getByTestId('strip-draw')).toHaveAttribute('aria-pressed', 'false');
  await expect(dialog.getByTestId('foundation-strip')).toHaveCount(1);

  // telefon a 200% zvětšení: nic nepřetéká a pole i záložky jdou použít
  for (const [width, height] of [
    [360, 740],
    [640, 400],
  ] as const) {
    await page.setViewportSize({ width, height });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    for (const tab of ['base-earth', 'base-blocks', 'base-rebar', 'base-bill', 'base-edit'])
      await dialog.getByTestId(tab).click();
    const field = dialog.getByTestId('strip-widthMm');
    await field.fill(String(width));
    await field.press('Enter');
    await expect(dialog.getByTestId('strip-result')).toContainText('36 m');
    await page.screenshot({ path: `/tmp/shots/g-${width}.png` });
    await field.click({ trial: true });
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  // bez Elektra zmizí uzemnění, základy zůstanou
  await page.getByTestId('area-home').click();
  await page.getByTestId('home-settings').click();
  await page.getByTestId('module-wiring').uncheck();
  await page.reload();
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  await expect(dialog.getByTestId('base-blocks')).toBeVisible();
  await expect(dialog.getByTestId('base-earth')).toHaveCount(0);
  expect(errors).toEqual([]);
});
