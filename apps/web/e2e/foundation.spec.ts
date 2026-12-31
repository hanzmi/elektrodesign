import { type Page, expect, test } from '@playwright/test';
import { drawPolyline, newProject, startWalls } from './helpers';

const shot = process.env['SHOT'];
const enter = async (page: Page, id: string, value: string) => {
  await page.getByTestId(id).fill(value);
  await page.getByTestId(id).press('Enter');
};
const house = async (page: Page) => {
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
};

test('základy: převzetí stěn, kóta v řezu, výkaz a stejný objem po novém otevření', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await house(page);
  const panel = page.getByTestId('foundation-panel');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // jediná hlavní akce prázdných základů; stěnu jde z výběru vyřadit a vrátit
  await panel.getByRole('button', { name: 'Převzít z půdorysu' }).click();
  await expect(panel.getByRole('status')).toContainText('Vybrané stěny: 4');
  const wall = page.getByTestId('plan-wall').first();
  await wall.click();
  await expect(panel.getByRole('status')).toContainText('Vybrané stěny: 3');
  await wall.click();
  await page.getByTestId('strip-new-name').fill('Obvodový pas');
  await page.getByTestId('strip-new-widthMm').fill('500');
  await page.getByTestId('strip-new-heightMm').fill('800');
  await page.getByTestId('strip-add').click();
  // osa obvodu 18 m
  await expect(page.getByTestId('strip-result')).toHaveText('délka 18 m · beton 7,2 m³');
  await expect(page.getByTestId('total-concrete')).toHaveText('7,2 m³');
  if (shot) await page.screenshot({ path: `${shot}-plan.png` });

  // chybějící údaj otevře své pole
  await panel.getByRole('button', { name: 'Nezadáno: označení betonu' }).click();
  await expect(page.getByTestId('strip-concrete')).toBeFocused();
  await enter(page, 'strip-concrete', 'C16/20');
  await expect(page.getByTestId('foundation-gaps')).not.toContainText('betonu');

  // kóta v řezu vede do pole v panelu
  await page.getByTestId('mode-section').click();
  await page.getByTestId('dim-strip-heightMm').click();
  await expect(page.getByTestId('strip-heightMm')).toBeFocused();
  await enter(page, 'strip-heightMm', '600');
  await expect(page.getByTestId('total-concrete')).toHaveText('5,4 m³');
  await expect(page.getByTestId('dim-strip-heightMm')).toContainText('600 mm');
  await enter(page, 'strip-bottom', '-900');
  await expect(page.getByTestId('strip-top')).toHaveValue('-300');
  await expect(page.getByTestId('dim-strip-top')).toContainText('−0,300');

  await page.getByTestId('step-slab').click();
  await enter(page, 'slab-thickness', '150');
  await expect(page.getByTestId('foundation-slab-result')).toContainText('m²');
  await page.getByTestId('step-mesh').click();
  await enter(page, 'slab-mesh', 'KARI 6/150');
  await page.getByTestId('step-gravel').click();
  await page.getByTestId('foundation-layers-new-name').fill('Štěrkový podsyp');
  await page.getByTestId('foundation-layers-new-thicknessMm').fill('150');
  await page.getByTestId('foundation-layers-add').click();
  await enter(page, 'foundation-ground', '-100');
  await expect(page.getByTestId('total-excavation')).toContainText('m³');
  expect(await panel.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  if (shot) await page.screenshot({ path: `${shot}-section.png` });

  await page.getByTestId('mode-table').click();
  const table = page.getByTestId('foundation-materials');
  await expect(table).toContainText('Beton základů · C16/20');
  await expect(table).toContainText('5,4 m³');
  await expect(table).toContainText('Síť do desky · KARI 6/150');
  await expect(table).toContainText('Vrstva pod deskou · Štěrkový podsyp · 150 mm');
  await expect(table).toContainText('Výkop základů');
  if (shot) await page.screenshot({ path: `${shot}-table.png` });

  // po uložení a novém otevření zůstane stejný objem
  await expect(page.getByTestId('save-state')).toContainText('Uloženo');
  await page.reload();
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  await expect(page.getByTestId('total-concrete')).toHaveText('5,4 m³');

  await page.getByRole('button', { name: 'Ukázat ve 3D' }).click();
  await page.getByTestId('space-view-section').click();
  await expect(page.getByTestId('section-footing').first()).toBeVisible();
  await expect(page.getByTestId('section-baseSlab').first()).toBeVisible();
});

test('základy: ztracené bednění, stěna bez pasu a úzká obrazovka', async ({ page }) => {
  await house(page);
  await page.getByTestId('step-blocks').click();
  await page.getByTestId('strip-start').click();
  for (const [id, v] of [
    ['strip-new-name', 'Nadezdívka'],
    ['strip-new-widthMm', '300'],
    ['strip-new-heightMm', '800'],
    ['block-name', 'Tvarovka 30'],
    ['block-lengthMm', '500'],
    ['block-heightMm', '250'],
  ] as const)
    await page.getByTestId(id).fill(v);
  await page.getByTestId('strip-add').click();
  await expect(page.getByTestId('strip-result')).toContainText('beton výplně chybí');
  await expect(page.getByTestId('strip-result')).toContainText('tvarovky 144 ks, řad 4');
  await expect(page.getByTestId('foundation-issues')).toContainText('není násobkem');
  await expect(page.getByTestId('total-fill')).toHaveText('nezadáno');
  await enter(page, 'block-fill', '0,02');
  await expect(page.getByTestId('total-fill')).toHaveText('2,88 m³');

  // z tvarovek zpět na litý pas: pas i krok se přepnou, výběr zůstane
  await page.getByRole('button', { name: 'Bez ztraceného bednění' }).click();
  await expect(page.getByTestId('step-strips')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('strip-result')).toContainText('beton');
  await page.getByTestId('strip-walls').click();
  await page.getByTestId('foundation-strip').getByRole('checkbox').first().uncheck();
  await page.getByRole('button', { name: 'Zpět na seznam' }).click();
  await expect(page.getByTestId('foundation-issues')).toContainText('bez pasu: 1');

  // řez celou stavbou ukáže obě strany, klepnutí pas znovu vybere
  await page.getByTestId('mode-section').click();
  await expect(page.getByTestId('cut-kind')).toHaveValue('x');
  await page.getByTestId('cut-kind').selectOption('y');
  await page.getByTestId('cut-footing').first().click();
  await expect(page.getByTestId('foundation-strip')).toBeVisible();
  await expect(page.getByTestId('dim-strip-widthMm')).toContainText('300 mm');
  if (shot) await page.screenshot({ path: `${shot}-whole.png` });
  // klávesnice: kóta je dosažitelná a Enter otevře pole
  await page.getByTestId('dim-strip-widthMm').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('strip-widthMm')).toBeFocused();
  await page.getByRole('button', { name: 'Zpět na seznam' }).click();
  await page.getByTestId('mode-plan').click();

  // na telefonu jsou výkres i panel pod sebou a nic nepřetéká do strany
  await page.setViewportSize({ width: 360, height: 740 });
  await expect(page.getByTestId('foundation-plan')).toBeVisible();
  await page.getByTestId('strip-start').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('strip-start')).toBeInViewport();
  const view = page.getByTestId('foundation-view');
  expect(await view.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  if (shot) await page.screenshot({ path: `${shot}-phone.png` });
});
