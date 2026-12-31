import { expect, test } from '@playwright/test';
import { drawPolyline, newProject, startWalls } from './helpers';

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
  const dialog = page.getByRole('dialog', { name: 'Základy' });
  await expect(dialog.getByText('Zatím nejsou zadané žádné základy.')).toBeVisible();

  await dialog.getByTestId('strip-new-name').fill('Obvodový pas');
  await dialog.getByTestId('strip-new-widthMm').fill('500');
  await dialog.getByTestId('strip-new-heightMm').fill('800');
  await dialog.getByTestId('strip-new-pick').selectOption('both');
  await dialog.getByTestId('strip-add').click();
  const strip = dialog.getByTestId('foundation-strip');
  // osa obvodu 18 m
  await expect(strip.getByTestId('strip-result')).toHaveText('délka 18 m · beton 7,2 m³');
  await strip.getByTestId('strip-concrete').fill('C16/20');
  await strip.getByTestId('strip-concrete').press('Enter');

  await dialog.getByTestId('slab-thickness').fill('150');
  await dialog.getByTestId('slab-thickness').press('Enter');
  await expect(dialog.getByTestId('foundation-slab-result')).toContainText('m²');
  await dialog.getByTestId('slab-mesh').fill('KARI 6/150');
  await dialog.getByTestId('slab-mesh').press('Enter');
  await dialog.getByTestId('foundation-layers-new-name').fill('Štěrkový podsyp');
  await dialog.getByTestId('foundation-layers-new-thicknessMm').fill('150');
  await dialog.getByTestId('foundation-layers-add').click();
  await dialog.getByTestId('foundation-ground').fill('-100');
  await dialog.getByTestId('foundation-ground').press('Enter');

  const table = dialog.getByTestId('foundation-materials');
  await expect(table).toContainText('Beton základů · C16/20');
  await expect(table).toContainText('Síť do desky · KARI 6/150');
  await expect(table).toContainText('Vrstva pod deskou · Štěrkový podsyp · 150 mm');
  await expect(table).toContainText('Výkop základů');
  if (shot) await page.screenshot({ path: `${shot}-foundation.png` });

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
