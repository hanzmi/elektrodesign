import { type Page, expect, test } from '@playwright/test';
import {
  clickMm,
  drawTwoRooms,
  leaveHome,
  newProject,
  pickItem,
  ribbonTab,
  selectMode,
  useTool,
} from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/sel-${name}.png` });
};
const card = (page: Page) => page.getByTestId('properties');
const section = (page: Page, id: string) => card(page).getByTestId(`section-${id}`);
const mode = async (page: Page, name: 'Jednoduchý režim' | 'Všechny nástroje') => {
  await ribbonTab(page, 'Nastavení');
  await page.getByRole('button', { name }).click();
  await leaveHome(page);
};
const undo = (page: Page) => page.getByRole('button', { name: 'Zpět', exact: true });

/** Dvě místnosti s dvojitým rámečkem zásuvek na stěně. */
async function frame(page: Page) {
  await newProject(page);
  await drawTwoRooms(page);
  await page.getByTestId('guide-rooms').click();
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 200);
  await clickMm(page, 1500, 200);
  await selectMode(page);
  await clickMm(page, 1000, 200);
  await page.keyboard.down('Shift');
  await clickMm(page, 1500, 200);
  await page.keyboard.up('Shift');
  await page.getByTestId('frame-horizontal').click();
  await expect(card(page)).toContainText('Prvků v rámečku: 2');
}

test('zásuvka v rámečku: úprava jedné pozice, přepnutí režimu nic neztratí', async ({ page }) => {
  await newProject(page);
  await expect(page.getByTestId('selection-empty')).toContainText('Nic není vybráno');
  await frame(page);
  await shot(page, 'frame');
  // rámeček a jeho pozice
  await expect(card(page)).toContainText('platí pro celý rámeček');
  await card(page).getByTestId('frame-member').nth(1).click();
  await expect(page.getByTestId('frame-position')).toContainText('Pozice 2 z 2');
  await expect(page.getByTestId('selection-place')).toContainText('1. podlaží');
  await expect(page.getByTestId('selection-place')).toContainText('Místnost bez názvu');

  await section(page, 'params').getByLabel('Označení').fill('Z7');
  await page.keyboard.press('Enter');
  await expect(card(page).getByRole('heading', { level: 3 })).toHaveText('Z7');
  await section(page, 'advanced').getByTestId('device-install-mode').selectOption('classic');
  await expect(page.getByTestId('selection-custom')).toContainText('instalační režim');
  await shot(page, 'device');

  await mode(page, 'Jednoduchý režim');
  // stejný výběr; podrobnosti jsou sbalené, ruční odchylka zůstala vypsaná
  await expect(card(page).getByRole('heading', { level: 3 })).toHaveText('Z7');
  await expect(page.getByTestId('device-install-mode')).toBeHidden();
  await expect(page.getByTestId('selection-custom')).toContainText('instalační režim');
  await shot(page, 'simple');
  // rozepsaná hodnota přežije sbalení i přepnutí režimu
  await section(page, 'advanced').getByRole('button', { name: 'Pokročilé' }).click();
  await expect(page.getByTestId('device-install-mode')).toHaveValue('classic');
  await section(page, 'params').getByRole('button', { name: 'Parametry' }).click();
  await expect(card(page).getByLabel('Označení')).toBeHidden();
  await section(page, 'params').getByRole('button', { name: 'Parametry' }).click();

  await mode(page, 'Všechny nástroje');
  await expect(card(page).getByLabel('Označení')).toHaveValue('Z7');
  await expect(page.getByTestId('frame-position')).toContainText('Pozice 2 z 2');
  // přepínání se do historie nezapsalo: zpět jde rovnou poslední úprava
  await undo(page).click();
  await expect(page.getByTestId('device-install-mode')).toHaveValue('');
  await undo(page).click();
  await expect(card(page).getByLabel('Označení')).not.toHaveValue('Z7');
});

test('zamčený prvek jde číst beze změny, i když je panel sbalený', async ({ page }) => {
  await frame(page);
  await card(page).getByTestId('frame-member').first().click();
  await card(page).getByLabel('Zamknout (automatika nezmění)').click();
  await expect(card(page)).toContainText('Zamčeno');
  await expect(card(page)).toContainText('Automatika objekt nezmění');
  const stored = () =>
    page.evaluate(
      () => (document.querySelector('[data-testid="plan-stats"]') as HTMLElement).textContent,
    );
  const before = await stored();

  await page.getByTestId('panel-hide-right').click();
  await expect(card(page)).toBeHidden();
  await page.getByTestId('panel-show-right').click();
  for (const id of ['wiring', 'params', 'results', 'advanced']) {
    const head = section(page, id).locator('h4 > button');
    if (!(await head.isVisible())) continue;
    await head.click();
    await expect(head).toHaveAttribute('aria-expanded', 'false');
    await head.click();
  }
  await card(page).getByLabel('Označení').focus();
  await page.keyboard.press('Tab');
  expect(await stored()).toBe(before);
  // čtení nic nezapsalo: jediný krok zpět je zamčení
  await undo(page).click();
  await expect(card(page).getByLabel('Zamknout (automatika nezmění)')).not.toBeChecked();

  await page.getByRole('button', { name: 'Vpřed', exact: true }).click();
  await card(page).getByRole('button', { name: 'Vybrat rámeček' }).click();
  await expect(card(page)).toContainText('Zamčeno');
});

test('stěna, otvor a místnost mají stejné záhlaví, nástroj jde ukončit z panelu', async ({
  page,
}) => {
  await frame(page);
  await clickMm(page, 4000, 1500);
  await expect(card(page)).toContainText('Místnost');
  await expect(page.getByTestId('selection-place')).toContainText('1. podlaží');
  await expect(page.getByTestId('room-area')).toBeVisible();
  await shot(page, 'room');
  await clickMm(page, 4000, 0);
  await expect(card(page).getByRole('heading', { level: 3 })).toHaveText('Stěna');
  await expect(card(page).getByTestId('selection-head')).toContainText('mm');
  await shot(page, 'wall');
  await useTool(page, 'Otvor');
  await page.getByTestId('tool-exit').click();
  await expect(page.getByTestId('tool-options')).toHaveCount(0);
});
