import { expect, test } from '@playwright/test';
import { sitePage } from './helpers';
import { openHouse } from './areas';

test('profese předvolí správné médium a zařízení', async ({ page }) => {
  await openHouse(page);
  const nav = page.getByRole('navigation', { name: 'Oblasti' });
  await expect(nav.getByRole('button')).toHaveText([
    'Domů',
    'Stavba',
    'Elektro',
    'Voda a odpady',
    'Vytápění',
    'Větrání',
    'Řízení',
  ]);
  for (const [id, kind, medium] of [
    ['water', 'waterInlet', 'water/cold'],
    ['ventilation', 'supplyVent', 'ventilation/supplyAir'],
    ['heating', 'manifold', 'heating'],
    ['wiring', '', ''],
  ] as const) {
    await page.getByTestId('area-' + id).click();
    if (kind) {
      await page.getByRole('button', { name: 'Zařízení TZB', exact: true }).click();
      await expect(page.getByTestId('unit-kind')).toHaveValue(kind);
    }
    if (id === 'wiring' && process.env['SHOT'])
      await page.screenshot({ path: process.env['SHOT'] + '-menu.png' });
    await page.getByRole('button', { name: 'Trasa', exact: true }).click();
    await expect(page.getByTestId('route-tool-carries')).toHaveValue(medium);
  }
});
for (const simple of [false, true])
  test('nastavení modulů přežije obnovení, Domů zůstane dostupné ' + simple, async ({ page }) => {
    await page.addInitScript(() =>
      localStorage.setItem('ed.functions.pinned', '["plan.lighting"]'),
    );
    await openHouse(page, simple);
    const id = (s: string) => page.getByTestId(s);
    const settings = async () => {
      await id('area-home').click();
      await id('home-settings').click();
    };
    await settings();
    await id('module-wiring').uncheck();
    await id('module-budget').uncheck();
    // samotný Rozpočet nechá v Řízení jen peníze
    await id('module-budget').check();
    await id('module-site').uncheck();
    await id('area-site').click();
    await expect(sitePage(page).getByRole('tab')).toHaveText(['Rozpočet', 'Výdaje']);
    await settings();
    await id('module-budget').uncheck();
    if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-modules.png' });
    await page.reload();
    await expect(id('area-home')).toBeVisible();
    for (const key of ['area-wiring', 'area-site', 'favorite-plan.lighting', 'catalog-panel'])
      await expect(id(key)).toHaveCount(0);
    await page.keyboard.press('Control+k');
    await id('quick-search-input').fill('osvětlení');
    await expect(id('found-plan.lighting')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await settings();
    for (const k of ['water', 'ventilation', 'heating', 'plan']) await id('module-' + k).uncheck();
    await page.reload();
    await expect(id('module-settings')).toBeVisible();
    await page.getByRole('button', { name: 'Zapnout vše' }).click();
    await expect(id('area-wiring')).toBeVisible();
    await expect(id('favorite-plan.lighting')).toBeVisible();
    await id('area-plan').click();
    await expect(page.getByLabel('Název projektu')).toHaveValue(/^Rekonstrukce/);
  });
