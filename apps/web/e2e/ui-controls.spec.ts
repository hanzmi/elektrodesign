import { expect, test } from '@playwright/test';
import { newProject, ribbonTab } from './helpers';

test('společné prvky: záložky klávesnicí, viditelný fokus a stejné mazání ve dvou modulech', async ({
  page,
}) => {
  await newProject(page);
  await page.getByRole('button', { name: 'Stavební deník' }).click();
  const diary = page.getByRole('dialog', { name: 'Stavební deník' });
  const tabs = diary.getByRole('tab');
  await tabs.first().focus();
  await page.keyboard.press('End');
  await expect(tabs.last()).toBeFocused();
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
  // na záložky vede Tab jen jednou, dál pokračuje za ně
  await page.keyboard.press('Tab');
  await expect(diary.getByRole('button', { name: 'Karta stavby' })).toBeFocused();
  expect(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).toBe(
    'solid',
  );

  const look = (e: Element) => {
    const s = getComputedStyle(e);
    return [s.color, s.backgroundColor, s.borderColor, s.fontSize, s.fontWeight, s.borderRadius];
  };
  await page.keyboard.press('Enter');
  await diary.getByRole('button', { name: '+ Účastník' }).click();
  const inDiary = diary.getByRole('button', { name: 'Smazat', exact: true });
  const first = await inDiary.evaluate(look);
  const shot = process.env['SHOT'];
  if (shot) await diary.screenshot({ path: shot + '-ui-denik.png' });
  page.once('dialog', (d) => d.accept());
  await diary.getByRole('button', { name: 'Zrušit' }).click();
  await page.keyboard.press('Escape');

  await ribbonTab(page, 'Elektro');
  await page.getByTestId('open-energy').click();
  const energy = page.getByRole('dialog', { name: 'Fotovoltaika, baterie a řízení spotřeby' });
  await energy.getByTestId('energy-add-pv').click();
  const inEnergy = energy.getByRole('button', { name: 'Smazat', exact: true });
  const second = await inEnergy.evaluate(look);
  if (shot) await energy.screenshot({ path: shot + '-ui-fve.png' });
  // v řádku tabulky je tlačítko menší, barvy a tvar jsou stejné
  expect([second[0], second[1], second[2], second[4], second[5]]).toEqual([
    first[0],
    first[1],
    first[2],
    first[4],
    first[5],
  ]);
});

test('ovládání nad výkresem a dlouhý český popisek', async ({ page }) => {
  await newProject(page);
  await page.getByTestId('open-input').setInputFiles('../../fixtures/m4/reference.edc');
  await expect(page.getByTestId('plan-stats')).toContainText(/Prvky: [1-9]/);
  await page.getByTestId('ribbon-view').click();
  const pick = page.getByRole('group', { name: 'Vrstva propojení' });
  const off = pick.getByRole('button', { name: 'Vypnuto' });
  await off.focus();
  await page.keyboard.press('Enter');
  await expect(off).toHaveAttribute('aria-pressed', 'true');
  // nejdelší popisek se vejde do tlačítka, neuřízne se
  const cut = await page
    .locator('.ui-btn:visible')
    .evaluateAll((list) => list.filter((e) => e.scrollWidth > e.clientWidth + 1).length);
  expect(cut).toBe(0);
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-ui-vykres.png' });
});
