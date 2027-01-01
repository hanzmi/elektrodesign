import { type Page, expect, test } from '@playwright/test';

/** Dům A z fixtures, s kanalizací z dílů nebo bez ní. */
async function open(page: Page, file: string) {
  await page.goto('/');
  await expect(page.getByTestId('floors')).toBeVisible();
  await page.getByTestId('open-input').setInputFiles(`../../fixtures/${file}.edc`);
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A');
  await page.getByTestId('area-plan').click();
  await page.getByTestId('open-foundation').click();
  const view = page.getByTestId('foundation-page');
  await view.getByTestId('level-services').click();
  return view;
}

test('kanalizace od prázdného katalogu: profil, trubka, náhled, vložení a krok zpět', async ({
  page,
}) => {
  const view = await open(page, 'foundation/house-a');
  const commit = async (id: string, v: string) => {
    const f = view.getByTestId(id);
    await f.fill(v);
    await f.press('Enter');
  };
  await view.getByTestId('pipe-profile-name').fill('Zkušební 110');
  await view.getByTestId('pipe-profile-add').click();
  await commit('pipe-profile-odMm', '110');
  if (!(await view.getByTestId('pipe-profile-wallMm').isVisible()))
    await view.getByTestId('pipe-profile').click();
  await commit('pipe-profile-wallMm', '3');
  await commit('pipe-profile-depthMm', '60');
  await view.getByTestId('pipe-product-new').click();
  await commit('pipe-product-name', 'Trubka 1000');
  await commit('pipe-product-lengthMm', '1000');
  await view.getByTestId('pipe-product-seal').selectOption('included');
  await view.getByTestId('pipe-product-save').click();
  await expect(view.getByTestId('pipe-product')).toHaveCount(1);

  if (!(await view.getByTestId('pipe-new-empty').isVisible()))
    await view.getByTestId('pipe-new').click();
  await view.getByTestId('pipe-new-empty').click();
  await commit('pipe-start-x', '2000');
  await commit('pipe-start-y', '2000');
  await commit('pipe-start-zMm', '-900');
  await commit('pipe-start-rise', '2');
  await view.getByTestId('pipe-start-end').selectOption({ label: 'Zkušební 110 · hrdlo' });
  const search = view.getByTestId('pipe-search');
  await search.fill('Trubka 2000');
  await expect(view.getByTestId('pipe-card')).toHaveCount(0);
  await search.fill('zkusebni 110');
  await view.getByLabel('Jen připojitelné').check();
  await expect(view.getByTestId('pipe-card')).toHaveCount(1);
  await view.getByRole('button', { name: 'Zrušit filtry' }).click();
  await expect(search).toHaveValue('');
  await view.getByTestId('pipe-card').click();
  await commit('pipe-count', '3');
  // 3 × 940 mm mezi čely spojů
  await expect(view.getByTestId('pipe-preview')).toContainText('trasa delší o 2 820 mm');
  await expect(view.getByTestId('pipe-ghost')).toHaveCount(3);
  await view.getByTestId('pipe-add').click();
  await expect(view.getByTestId('pipe-shape')).toHaveCount(3);
  await expect(view.getByTestId('pipe-run')).toContainText('dílů 3');
  await view.getByTestId('pipe-end-state').click();
  await view.getByTestId('pipe-end-kind').selectOption('reserve');
  await expect(view.getByTestId('pipe-findings')).toContainText('Bez nálezů');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(view.getByTestId('pipe-shape')).toHaveCount(0);
});

test('složená kanalizace: nález vede na místo, vložení odbočky, návrh k cíli a výkaz', async ({
  page,
}) => {
  const view = await open(page, 'pipework/house-kg');
  await expect(view.getByTestId('pipe-shape')).toHaveCount(8);
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-kg.png' });
  await view.getByTestId('pipe-parts').click();
  const steps = view.getByTestId('pipe-part');
  await expect(steps).toHaveCount(8);
  await expect(steps.last()).toContainText('K1.3, konec 3');
  await expect(steps.nth(1)).toContainText('K1.1, konec 2');
  await expect(steps.nth(1)).toContainText('zasunutí');
  await expect(steps.nth(1)).toContainText('Dno 2');
  await steps.nth(1).click();
  await expect(view.getByTestId('pipe-part-form')).toContainText('K1.2');
  await view.getByTestId('pipe-clash').click();
  await expect(view.getByTestId('pipe-spot')).toBeVisible();
  await expect(view.getByTestId('pipe-part-form')).toContainText('K1.1');
  await expect(view.getByTestId('pipe-clash')).toContainText('v místě je výztuž');
  // volný konec boční větve doplnit k zadanému místu
  await view.getByTestId('pipe-on').selectOption({ label: 'K1.8 dál v ose · rezerva' });
  await view.getByTestId('pipe-fill').click();
  await view.getByTestId('pipe-target-goal').selectOption('place');
  for (const [k, v] of [
    ['x', '5241.3'],
    ['y', '4580.3'],
    ['zMm', '-749.8'],
  ] as const) {
    const f = view.getByTestId(`pipe-target-goal-${k}`);
    await f.fill(v);
    await f.press('Enter');
  }
  await expect(view.getByTestId('pipe-gap')).toBeVisible();
  await view.getByTestId('pipe-propose').click();
  await expect(view.getByTestId('pipe-plan').first()).toContainText('Nejméně spojů');
  await expect(view.getByTestId('pipe-minimum')).toBeVisible();
  await view.getByTestId('pipe-plan-show').first().click();
  await expect(view.getByTestId('pipe-ghost').first()).toBeAttached();
  await view.getByTestId('pipe-allowed').click();
  await view.getByRole('button', { name: 'Zrušit výběr', exact: true }).click();
  await expect(view.getByTestId('pipe-plan')).toHaveCount(0);
  await expect(view.getByTestId('pipe-ghost')).toHaveCount(0);
  await expect(view.getByTestId('pipe-propose')).toBeDisabled();
  await view.getByRole('button', { name: 'Vybrat vše', exact: true }).click();
  await view.getByTestId('pipe-propose').click();
  await expect(view.getByTestId('pipe-plan').first()).toContainText('po prořezu');
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-kg-fill.png' });
  // koleno s náhledem na opačnou stranu
  await view.getByTestId('pipe-group-elbow').click();
  await view.getByTestId('pipe-card').first().click();
  await view.getByTestId('pipe-turn-right').click();
  await expect(view.getByTestId('pipe-preview')).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/s8/m-kg-ghost.png' });
  await view.getByTestId('pipe-add').click();
  await expect(view.getByTestId('pipe-shape')).toHaveCount(9);
  await view.getByTestId('pipe-cuts').click();
  await expect(view.getByTestId('pipe-buy')).toContainText('Těsnění Zkušební 160');
  await view.getByTestId('pipe-buy-project').check();
  await expect(view.getByTestId('pipe-buy')).toContainText('Objednat (ks)');
  await expect(view.getByTestId('pipe-buy')).toContainText('navíc');
  await view.getByTestId('pipe-buy-project').uncheck();
  await view.getByTestId('pipe-stock-product').selectOption({ index: 1 });
  await view.getByTestId('pipe-stock-length').fill('620');
  await view.getByTestId('pipe-stock-count').fill('3');
  await view.getByTestId('pipe-stock-add').click();
  await expect(view.getByTestId('pipe-stock-balance').last()).toContainText(
    'Přiděleno 0 · Volné 3',
  );
  await view.getByTestId('base-bill').click();
  await expect(view.getByTestId('foundation-materials')).toContainText('Trubka 160 × 3000');
});
