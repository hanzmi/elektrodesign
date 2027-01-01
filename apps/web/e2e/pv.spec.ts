import { type Page, expect, test } from '@playwright/test';
import { controlProblems, lowContrast } from './a11y';
import { drawPolyline, newProject, ribbonTab, startWalls } from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-${name}.png` });
};

test('fotovoltaika: panely na střeše, stringy proti střídači a návratnost', async ({ page }) => {
  test.setTimeout(90_000);
  await newProject(page);
  await startWalls(page);
  await page.getByRole('button', { name: 'Obvodová', exact: true }).click();
  await drawPolyline(
    page,
    [
      [0, 0],
      [6000, 0],
      [6000, 4000],
      [0, 4000],
    ],
    true,
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByTestId('open-roof').click();
  const roof = page.getByRole('dialog', { name: 'Střecha' });
  await roof.getByTestId('roof-new-name').fill('Hlavní');
  await roof.getByTestId('roof-new-pitch').fill('40');
  await roof.getByTestId('roof-add').click();
  await expect(roof.getByTestId('roof-part')).toHaveCount(1);
  await page.keyboard.press('Escape');

  await ribbonTab(page, 'Elektro');
  await page.getByTestId('open-energy').click();
  const dialog = page.getByRole('dialog', { name: 'Fotovoltaika, baterie a řízení spotřeby' });
  const fill = async (id: string, value: string) => {
    const field = dialog.getByTestId(id);
    await field.fill(value);
    await field.blur();
  };
  await dialog.getByTestId('pv-add-mounted').click();
  // bez rozměrů panelu a orientace nic netvrdí
  await expect(dialog.getByTestId('pv-noPanel')).toBeVisible();
  await dialog.getByTestId('pv-add-panel').click();
  await fill('pv-name', 'Zkušební');
  await fill('pv-wp', '400');
  await fill('pv-widthMm', '1000');
  await fill('pv-heightMm', '1700');
  await expect(dialog.getByTestId('pv-noAzimuth')).toBeVisible();
  await fill('pv-topAzimuthDeg', '0');
  await expect(dialog.getByTestId('pv-noAzimuth')).toHaveCount(0);
  await dialog.getByTestId('pv-surface').selectOption({ label: 'Hlavní · klesá dolů' });
  await fill('pv-marginMm', '200');
  await fill('pv-gapMm', '20');
  const count = dialog.getByTestId('pv-count');
  await expect(count).toHaveText('Panelů: 5 · 2 kWp · sklon 40° · azimut 0°');
  const first = dialog.getByRole('checkbox', { name: 'Panel, řada 1, sloupec 1' });
  await first.click();
  await expect(first).not.toBeChecked();
  await expect(count).toContainText('Panelů: 4 · 1,6 kWp');
  await first.press('Space');
  await expect(count).toContainText('Panelů: 5');
  await first.click();
  await fill('pv-marginMm', '250');
  await expect(dialog.getByTestId('pv-unmatched')).toBeVisible();
  await dialog.getByRole('button', { name: /Odstranit jen nepřiřazené/ }).click();
  await expect(dialog.getByTestId('pv-unmatched')).toHaveCount(0);
  await fill('pv-marginMm', '200');
  await expect(count).toContainText('Panelů: 5');
  await fill('energy-latitude', '50');
  await fill('energy-inverter', '3');
  await dialog.getByTestId('energy-add-profile').click();
  await fill('energy-hourly', new Array(24).fill('0,5').join(' '));
  await count.scrollIntoViewIfNeeded();
  await shot(page, 'pv-panels');

  await dialog.getByTestId('energy-tab-strings').click();
  for (const [id, value] of [
    ['pv-vocV', '40'],
    ['pv-vmpV', '33'],
    ['pv-iscA', '14'],
    ['pv-impA', '13'],
    ['pv-vocPct', '-0,25'],
    ['pv-pmaxPct', '-0,3'],
    ['pv-iscPct', '0,05'],
    ['pv-cellMinC', '-20'],
    ['pv-cellMaxC', '70'],
    ['pv-maxDcV', '600'],
  ] as const)
    await fill(id, value);
  await dialog.getByTestId('pv-add-tracker').click();
  await fill('pv-minV', '120');
  await fill('pv-maxV', '500');
  await fill('pv-maxA', '16');
  await fill('pv-maxIscA', '20');
  await dialog.getByTestId('pv-add-string').click();
  await expect(dialog.getByTestId('pv-belowMppt')).toBeVisible();
  await expect(dialog.getByTestId('pv-unwired')).toContainText(
    'na střeše je 5 panelů, ve stringech 1',
  );
  await expect(dialog.getByTestId('pv-volts')).toContainText('Vyhoví 5 až 13 panelů v sérii.');
  await fill('pv-count-input', '5');
  await expect(dialog.getByTestId('pv-belowMppt')).toHaveCount(0);
  await expect(dialog.getByTestId('pv-unwired')).toHaveCount(0);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await shot(page, 'pv-strings');

  await dialog.getByTestId('energy-tab-year').click();
  await fill('pv-year-yield', '50 90 170 220 250 250 260 230 180 120 60 40');
  await fill('pv-buy', '6');
  await fill('pv-sell', '1');
  await expect(dialog.getByTestId('pv-year-issues')).toHaveText('Do výpočtu chybí: cena pořízení.');
  await fill('pv-investKc', '80000');
  await expect(dialog.getByTestId('pv-year-issues')).toHaveCount(0);
  await expect(dialog.getByTestId('pv-months').locator('.total td').nth(1)).toHaveText(/^1\s920$/);
  await expect(dialog.getByTestId('pv-payback')).toHaveText(/^\d+(,\d)? let$/);
  await shot(page, 'pv-year');
  const problems = await controlProblems(page);
  const { low } = await lowContrast(page);
  expect({ ...problems, low }).toMatchObject({ name: [], target: [], covered: [], low: [] });

  // panely jsou i ve 3D
  await page.keyboard.press('Escape');
  await ribbonTab(page, 'Půdorys');
  await page.getByTestId('open-roof').click();
  await roof.getByRole('button', { name: 'Ukázat ve 3D' }).click();
  await expect(page.getByRole('checkbox', { name: 'Střecha' })).toBeChecked();
  if (process.env['SHOT']) {
    await page.waitForTimeout(1500);
    await shot(page, 'pv-3d');
  }
});
