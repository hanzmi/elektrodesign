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
