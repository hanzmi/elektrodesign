import { expect, test } from '@playwright/test';
import { drawPolyline, newProject, startWalls } from './helpers';

const shot = process.env['SHOT'];

test('skladba: vrstvy, přiřazení na stěny a podlahu, řez a 3D', async ({ page }) => {
  test.setTimeout(60_000);
  await newProject(page);
  await startWalls(page);
  await page.getByRole('button', { name: 'Obvodová', exact: true }).click();
  await drawPolyline(
    page,
    [
      [0, 0],
      [5000, 0],
      [5000, 4000],
      [0, 4000],
    ],
    true,
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByTestId('open-constructions').click();
  const dialog = page.getByRole('dialog', { name: 'Skladby konstrukcí' });
  const add = async (name: string, kind: string, layers: [string, string][]) => {
    await dialog.getByTestId('construction-new-name').fill(name);
    await dialog.getByTestId('construction-new-kind').selectOption({ label: kind });
    await dialog.getByTestId('construction-new-layer').fill(layers[0]![0]);
    await dialog.getByTestId('construction-new-mm').fill(layers[0]![1]);
    await dialog.getByTestId('construction-add').click();
    for (const [i, [layer, mm]] of layers.entries()) {
      if (!i) continue;
      await dialog.getByTestId('construction-add-layer').click();
      const label = dialog.getByLabel(`Vrstva ${i + 1}`, { exact: true });
      await label.fill(layer);
      await label.press('Enter');
      const size = dialog.getByLabel(`Tloušťka (mm) ${i + 1}`, { exact: true });
      await size.fill(mm);
      await size.press('Enter');
    }
  };
  await add('Zateplení EPS', 'Stěna', [
    ['Lepicí tmel', '5'],
    ['Deska EPS', '160'],
    ['Silikonová omítka', '3'],
  ]);
  await dialog.getByLabel('Druh materiálu 2', { exact: true }).selectOption('insulation');
  await dialog.getByLabel('Druh materiálu 3', { exact: true }).selectOption('plaster');
  await expect(dialog.getByTestId('construction-section').locator('rect[fill]')).not.toHaveCount(0);
  await expect(dialog.getByTestId('construction-u')).toContainText('chybí vodivost');
  await dialog.getByTestId('construction-role').selectOption('outside');
  await dialog.getByTestId('construction-assign').getByRole('checkbox').first().check();
  await dialog.getByTestId('construction-resize').check();
  await dialog.getByTestId('construction-apply').click();
  await expect(dialog.getByTestId('construction-assign')).toContainText('přiřazená (4 z 4)');
  if (shot) await dialog.screenshot({ path: `${shot}/skladba.png` });

  await add('Podlaha na terénu', 'Podlaha', [
    ['Keramická dlažba', '10'],
    ['Betonová mazanina', '60'],
    ['Podlahový polystyren EPS', '120'],
  ]);
  for (const [i, look] of ['screed', 'insulation'].entries())
    await dialog.getByLabel(`Druh materiálu ${i + 2}`, { exact: true }).selectOption(look);
  await dialog.getByTestId('construction-assign').getByRole('checkbox').first().check();
  await dialog.getByTestId('construction-resize').check();
  await dialog.getByTestId('construction-apply').click();
  await expect(dialog.getByTestId('construction-assign')).toContainText('přiřazená (1 z 1)');
  if (shot) await dialog.screenshot({ path: `${shot}/podlaha.png` });

  await dialog.getByRole('button', { name: 'Řez a 3D stavby' }).click();
  const model = page.getByRole('region', { name: '3D náhled stavby' });
  await expect(model.locator('canvas')).toBeVisible();
  if (shot) await model.screenshot({ path: `${shot}/model.png` });
  await model.getByRole('button', { name: /Řez/ }).first().click();
  const view = model.locator('.section-view');
  await expect(view.locator('title', { hasText: 'Deska EPS' }).first()).toBeAttached();
  await expect(view.locator('title', { hasText: 'Podlahový polystyren' }).first()).toBeAttached();
  await expect(model.getByTestId('section-legend')).toContainText('Tepelná izolace');
  const width = async () => (await view.locator('svg').boundingBox())!.width;
  const small = await width();
  await model.getByTestId('section-zoom').fill('4');
  await expect.poll(width).toBeGreaterThan(small * 3);
  if (shot) await model.screenshot({ path: `${shot}/rez.png` });
});
