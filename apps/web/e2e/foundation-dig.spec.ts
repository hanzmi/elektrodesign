import {
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  saveFoundationStrip,
  setFoundation,
  type Command,
} from '@ed/core';
import { addWalls } from '@ed/geometry';
import { saveEdc } from '@ed/io';
import { expect, test } from '@playwright/test';

const shot = process.env['SHOT'];

test('výkop s pracovním prostorem, štěrk jen v garáži a převod tvárnic', async ({ page }) => {
  const ids = createSeededIdGenerator(5);
  let p = createProject({ name: 'Výkop' }, ids);
  const run = (c: Command) => (p = execute(p, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: 'Přízemí', elevationMm: 0, clearHeightMm: 2600 }));
  const points = [
    { x: 0, y: 0 },
    { x: 10_000, y: 0 },
    { x: 10_000, y: 8000 },
    { x: 0, y: 8000 },
  ];
  run(
    addWalls({
      ...{ floorId: p.floorOrder[0]!, points, closed: true },
      ...{ thicknessMm: 300, heightMm: 2700, type: 'exterior' },
    }),
  );
  const blocks = { name: 'ZB 50', lengthMm: 500, heightMm: 250, concreteM3: 0.06 };
  const wallIds = Object.values(p.walls).map((w) => w.id);
  run(
    saveFoundationStrip({
      ...{ name: 'Obvod', widthMm: 500, heightMm: 500, topMm: -400, wallIds },
      blocks,
    }),
  );
  run(
    setFoundation({
      slab: { thicknessMm: 200, overhangMm: 0, concrete: '', mesh: '', meshLayers: 1 },
      layers: [{ name: 'Štěrk', thicknessMm: 200 }],
    }),
  );
  await page.goto('/');
  await expect(page.getByTestId('floors')).toBeVisible();
  await page.getByTestId('open-input').setInputFiles({
    name: 'vykop.edc',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(saveEdc(p, { assets: {} })),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('Výkop');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const base = page.getByTestId('foundation-page');
  const map = base.getByTestId('base-map');
  const commit = async (id: string, value: string) => {
    await base.getByTestId(id).fill(value);
    await base.getByTestId(id).press('Enter');
  };
  await base.getByTestId('level-strips').click();
  await commit('foundation-ground', '0');
  const result = base.getByTestId('dig-result');
  const before = await result.textContent();
  await commit('dig-leftMm', '400');
  await expect(result).not.toHaveText(before!);
  await base.getByTestId('dig-sloped').check();
  await expect(result).toContainText('svahy chybí');
  await expect(base.getByTestId('foundation-gaps')).toContainText('tvar svahů výkopu');
  await base.getByTestId('dig-sloped').uncheck();

  // převod tvárnic ukáže množství předem
  await base.getByTestId('strip-refine').locator('summary').click();
  await base.getByTestId('refine-cast').fill('600');
  const preview = base.getByTestId('refine-preview');
  await expect(preview).toContainText('10,8 m³');
  await expect(preview).toContainText('144 ks');
  if (shot) await preview.screenshot({ path: `${shot}-refine.png` });
  await base.getByTestId('refine-apply').click();
  await expect(base.getByTestId('strip-result')).toContainText('beton 10,8 m³');

  // štěrk jen v části plochy, umístěný kliknutím
  await base.getByTestId('level-layers').click();
  await expect(base.getByTestId('layer-volume')).toBeVisible();
  await base.getByTestId('places-area-0').locator('summary').click();
  await base.getByTestId('place-area-0-new-widthMm').fill('3000');
  await base.getByTestId('place-area-0-new-lengthMm').fill('4000');
  await base.getByTestId('place-area-0-add').click();
  await map.click();
  await expect(base.getByTestId('layer-volume')).toContainText('Štěrk · 2,4 m³');
  await expect(map.getByTestId('base-place')).toHaveCount(1);
  if (shot) await page.screenshot({ path: `${shot}-layer.png` });
  await base.getByTestId('place-area-0-remove').click();
  await expect(map.getByTestId('base-place')).toHaveCount(0);
});
