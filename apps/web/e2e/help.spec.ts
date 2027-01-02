import { expect, test } from '@playwright/test';
import { newProject, openView, sitePage } from './helpers';

test('nápověda: přehled norem, hledání, vazba na kontroly, střídání s panelem Kontroly', async ({
  page,
}) => {
  await newProject(page);
  await page.getByTestId('help-toggle').click();
  const help = page.getByTestId('help-panel');
  await expect(help).toContainText('Normy pro elektro rozvody');
  await expect(page.getByTestId('help-priority')).toContainText('ČSN 33 2130 ed. 4');
  await expect(page.getByTestId('help-group')).toHaveCount(10);

  // norma, ze které vychází kontrola v aplikaci, ukazuje její název
  await page.locator('[data-testid="help-group"][data-group="power"] summary').click();
  await expect(
    page.locator('[data-testid="help-norm"][data-code="ČSN 33 2000-4-41 ed. 3"]'),
  ).toContainText('Zásuvkový obvod chráněný proudovým chráničem');

  // hledání bez diakritiky
  await page.getByTestId('help-search').fill('koupelny');
  await expect(
    page.locator('[data-testid="help-norm"][data-code="ČSN 33 2000-7-701"]'),
  ).toBeVisible();
  await expect(page.getByTestId('help-priority')).toHaveCount(0);
  await page.getByTestId('help-search').fill('soubeh knx');
  await expect(page.locator('[data-testid="help-group"][data-group="knx"]')).toBeVisible();

  // Kontroly a Nápověda se střídají na stejném místě
  await page.getByTestId('findings-toggle').click();
  await expect(help).toHaveCount(0);
  await expect(page.getByTestId('findings-panel')).toBeVisible();
  await page.getByTestId('help-toggle').click();
  await expect(page.getByTestId('findings-panel')).toHaveCount(0);
  await expect(page.getByTestId('help-panel')).toBeVisible();

  // dům ve 3D: postup a omezení
  await page.getByTestId('help-tab-twin').click();
  await expect(page.getByTestId('help-twin').getByRole('listitem')).toHaveCount(13);
  await expect(page.getByTestId('help-twin')).toContainText('Střecha bez sklonu');

  // soulad s normami: matice norma → kontroly → stav projektu, veřejné údaje se zdroji
  await page.getByTestId('help-tab-compliance').click();
  await expect(page.getByTestId('compliance-summary')).toContainText('Soulad neověřen');
  await expect(page.getByTestId('compliance')).not.toContainText('Splněno');
  const row = page.locator('[data-testid="compliance-row"][data-code="ČSN 33 2130 ed. 4"]');
  await row.locator('summary').click();
  await expect(
    row.locator('[data-testid="compliance-rule"][data-rule="ZONE.WALL"]'),
  ).toHaveAttribute('data-status', 'missingValue');
  await expect(row.getByTestId('compliance-info')).toContainText('2025-01-01');
  await expect(
    row.locator('[data-rule="ZONE.WALL"]').getByTestId('compliance-source'),
  ).toContainText('článek v profilu nedoložen');
  await expect(
    page.locator('[data-testid="compliance-row"][data-code="KNX Association – specifikace TP1"]'),
  ).toBeVisible();
  const before = await page.getByTestId('compliance-row').count();
  await page.getByTestId('compliance-all').check();
  expect(await page.getByTestId('compliance-row').count()).toBeGreaterThan(before);
});

test('orientační zóny jsou volitelné a vracejí se jedním krokem', async ({ page }) => {
  await newProject(page);
  await openView(page, 'cables');
  await page.getByTestId('settings-routing').click();
  const preset = page.getByRole('button', { name: /starší edice 3/ });
  await preset.click();
  await expect(preset).toHaveCount(0);
  await expect(page.getByTestId('cables-view')).not.toContainText('Rozměry zón chybí');
  await page.keyboard.press('Control+z');
  await expect(preset).toBeVisible();
});

test('Kde to je teď: každá dřívější cesta otevře dnešní místo, v jednoduchém režimu řekne omezení', async ({
  page,
}) => {
  await newProject(page);
  const open = async () => {
    await page.getByTestId('help-toggle').click();
    await page.getByTestId('help-tab-moved').click();
    return page.getByTestId('help-moved');
  };
  const rows = (await open()).locator('tbody tr');
  await expect(rows).toHaveCount(20);
  await expect(rows.getByRole('button')).toHaveCount(20);
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-moved.png` });
  for (const [before, now] of [
    ['Domů → Výkresy podlaží', 'Stavba · ASŘ → Výkres PDF'],
    ['Lišta → Kabely', 'Elektro · ZSE → Kabelová tabulka'],
    ['Titulek → Celkový soupis', 'Řízení · Rozpočet → Materiál a rozpočet'],
  ] as const) {
    const row = rows.filter({ hasText: before });
    await row.getByRole('button', { name: now }).click();
    if (before === 'Titulek → Celkový soupis')
      await expect(sitePage(page).getByRole('tab', { name: 'Rozpočet' })).toBeVisible();
    else if (before !== 'Lišta → Kabely') {
      await expect(page.locator('dialog[open]')).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog[open]')).toHaveCount(0);
    } else await expect(page.getByTestId('circuits-view')).toBeVisible();
  }
  await page.getByTestId('area-home').click();
  await page.getByTestId('home-settings').click();
  await page.getByRole('button', { name: 'Jednoduchý režim' }).click();
  await expect(rows.filter({ hasText: 'Lišta → Kabely' })).toContainText('Jen v úplném režimu');
  await expect(
    rows.filter({ hasText: 'Domů → Výkresy podlaží' }).getByRole('button'),
  ).toBeVisible();
});
