import { expect, test } from '@playwright/test';
import { lowContrast } from './a11y';
import { ribbonTab } from './helpers';

test('text ovládání je v pracovních pohledech a oknech čitelný', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles('../../fixtures/m4/reference.edc');
  await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 10');
  const check = async (where: string) => {
    // pohledy a okna se načítají, až když jsou potřeba
    await expect.poll(async () => (await lowContrast(page)).measured).toBeGreaterThan(8);
    const { low } = await lowContrast(page);
    expect(low, where).toEqual([]);
  };
  const press = (id: string) => page.getByTestId(id).click();
  await check('výkres');
  await press('findings-toggle');
  await check('kontroly');
  await press('help-toggle');
  await check('nápověda');
  await press('help-toggle');
  await ribbonTab(page, 'Zobrazení');
  await check('zobrazení');
  for (const view of ['topology', 'circuits', 'cables', 'knx']) {
    await press('area-wiring');
    await press(`view-${view}`);
    await check(view);
  }
  await press('area-panels');
  await expect(page.getByTestId('panel-view')).toBeVisible();
  await check('rozvaděče');
  await press('panel-sub-circuits');
  await page.getByTestId('circuit-row').first().click();
  await check('obvody');
  await press('view-rack');
  await check('síť');
  await press('area-home');
  await check('domů');
  await press('area-plan');
  await page.getByTestId('area-wiring').click();
  await page.getByRole('button', { name: 'Osvětlení', exact: true }).click();
  await expect(page.getByTestId('lux-map')).toBeVisible();
  await check('osvětlení');
  await page.keyboard.press('Escape');
  await press('area-site');
  await check('realizace');
  await page.keyboard.press('Escape');
  await press('area-budget');
  await check('rozpočet');

  // měření opravdu pozná nečitelný text: bílá na tyrkysové má 2,5 : 1
  await page.evaluate(() => {
    const p = document.createElement('p');
    p.textContent = 'zkouška';
    p.style.cssText = 'color:#fff;background:#00b8a6';
    (document.querySelector('dialog[open]') ?? document.body).append(p);
  });
  expect((await lowContrast(page)).low.join()).toContain('2.50 „zkouška“');
});

test('aktivní oblast, výběr a fokus mají barvy značky a poznají se i tvarem', async ({ page }) => {
  await page.goto('/');
  const area = page.getByTestId('area-plan');
  await expect(area).toHaveCSS('background-color', 'rgb(0, 184, 166)');
  await expect(area).toHaveCSS('color', 'rgb(8, 45, 59)');
  await area.focus();
  await page.keyboard.press('Tab');
  const focus = await page.evaluate(() => {
    const s = getComputedStyle(document.activeElement!);
    return { width: s.outlineWidth, color: s.outlineColor };
  });
  expect(focus).toEqual({ width: '2px', color: 'rgb(0, 120, 109)' });
});
