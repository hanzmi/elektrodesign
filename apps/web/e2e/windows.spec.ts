import { type Page, expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, selectMode, sitePage } from './helpers';

const wallPlan = async (page: Page) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4000, 0],
      [4000, 3000],
      [0, 3000],
    ],
    true,
  );
  await selectMode(page);
  await clickMm(page, 1000, 0);
  await page.getByTestId('wall-detail-open').click();
  const d = page.getByRole('dialog', { name: /Kladečský plán|Pohled na stěnu/ });
  await expect(d.getByLabel('Délka', { exact: true })).toBeVisible();
  return d;
};

test('nízké okno: uložení zůstane vidět v obou částech a uloží jedním krokem', async ({ page }) => {
  const d = await wallPlan(page);
  await page.setViewportSize({ width: 1024, height: 520 });
  const body = d.locator('.ui-window-body');
  const end = () => body.evaluate((el) => (el.scrollTop = el.scrollHeight));
  const save = d.getByRole('button', { name: 'Uložit ke stěně' });
  await d.getByLabel('Délka', { exact: true }).fill('500');
  await end();
  await expect(save).toBeInViewport({ ratio: 1 });
  await d.getByTestId('wall-view-section').click();
  expect(await body.evaluate((el) => el.scrollTop)).toBe(0);
  await end();
  await expect(save).toBeInViewport({ ratio: 1 });
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-nizke.png' });
  // dvojklik uloží jednou
  await save.dblclick();
  await expect(d).toHaveCount(0);
  await expect(page.getByTestId('wall-detail-open')).toBeFocused();
  await page.getByTestId('wall-detail-open').click();
  await expect(d.getByLabel('Délka', { exact: true })).toHaveValue('500');
  await d.getByRole('button', { name: 'Zavřít', exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await page.getByTestId('wall-detail-open').click();
  await expect(d.getByLabel('Délka', { exact: true })).not.toHaveValue('500');
});

test('neuložený návrh se před zavřením ptá, i při opakovaném Escape', async ({ page }) => {
  const d = await wallPlan(page);
  await d.getByLabel('Výška', { exact: true }).fill('240');
  await expect(d.getByText('Neuložené změny')).toBeVisible();
  await d.getByTestId('wall-view-section').click();
  await page.keyboard.press('Escape');
  // otázka ukáže návrh, kterého se týká, a obsah pod ní nejde měnit
  await expect(d.getByRole('group', { name: 'Uložit změny kladečského plánu?' })).toBeVisible();
  await expect(d.getByTestId('wall-view-masonry')).toHaveAttribute('aria-pressed', 'true');
  await expect(d.getByRole('button', { name: 'Pokračovat v úpravách' })).toBeFocused();
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-dotaz.png' });
  for (let i = 0; i < 4; i++) await page.keyboard.press('Escape');
  await expect(d).toBeVisible();
  await expect(d.getByLabel('Výška', { exact: true })).toHaveValue('240');
  // chyba: uložit nejde, důvod je u tlačítka a vstupy zůstanou
  if (await d.getByRole('button', { name: 'Pokračovat v úpravách' }).isVisible())
    await d.getByRole('button', { name: 'Pokračovat v úpravách' }).click();
  await d.getByLabel('Název', { exact: true }).fill('');
  const save = d.getByRole('button', { name: 'Uložit ke stěně' });
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await expect(save).toHaveAttribute('title', 'Doplňte název tvárnice.');
  await save.click({ force: true });
  await expect(d.getByLabel('Výška', { exact: true })).toHaveValue('240');
  await d.getByRole('button', { name: 'Zavřít', exact: true }).click();
  await d.getByRole('button', { name: 'Zahodit změny' }).click();
  await expect(d).toHaveCount(0);
});

test('průběžné ukládání nabízí Zpět jen pro změny z okna, vnořené okno nezavře rodiče', async ({
  page,
}) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4000, 0],
    ],
    false,
  );
  await page.getByRole('button', { name: 'Řízení', exact: true }).click();
  const diary = sitePage(page);
  const area = page.getByTestId('area-site');
  await expect(area).toHaveAttribute('aria-current', 'page');
  await diary.getByRole('button', { name: '+ Faktura' }).click();
  const budget = page.getByRole('dialog', { name: 'Materiál a rozpočet' });
  await expect(budget).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(budget).toHaveCount(0);
  await expect(diary).toBeVisible();
  // stránka se nezavírá, odchází se z ní jinam a rozepsané počká
  await diary.getByRole('tab', { name: 'Nabídky' }).click();
  await page.getByTestId('area-plan').click();
  await expect(diary).toHaveCount(0);
  await expect(area).not.toHaveAttribute('aria-current', 'page');
  await area.click();
  await expect(diary.getByRole('tab', { name: 'Nabídky' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});
