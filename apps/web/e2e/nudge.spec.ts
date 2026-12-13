import { test, expect } from '@playwright/test';
import {
  newProject,
  drawPolyline,
  clickMm,
  selectMode,
  useTool,
  pickItem,
  ribbonTab,
  setOpeningKind,
} from './helpers';

test('šipky posouvají dveře, respektují volbu kroku, fokus polí a historii', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4000, 0],
    ],
    false,
  );
  await useTool(page, 'Otvor');
  await setOpeningKind(page, 'door');
  await clickMm(page, 1500, 0);
  await selectMode(page);
  await clickMm(page, 1500, 0);
  const input = page.getByLabel('Poloha středu od začátku stěny (mm)');
  await expect(input).toHaveValue('1500');
  const exact = page.getByLabel('Přesný posun v mm');
  await page.keyboard.type('250');
  await expect(exact).toHaveValue('250');
  await page.keyboard.down('ArrowRight');
  await page.keyboard.down('ArrowRight');
  await page.keyboard.up('ArrowRight');
  await expect(input).toHaveValue('1750');
  await expect(page.getByTestId('nudge-distance')).toHaveText('Posun 250 mm');
  await page.keyboard.press('Control+z');
  await expect(input).toHaveValue('1500');
  await exact.fill('0');
  await page.keyboard.press('ArrowLeft');
  await expect(input).toHaveValue('1500');
  await exact.fill('450');
  await page.keyboard.press('Escape');
  await expect(exact).toHaveValue('');
  await expect(input).toHaveValue('1500');
  await page.keyboard.press('ArrowRight');
  await expect(input).toHaveValue('1510');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(input).toHaveValue('1509');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(input).toHaveValue('1609');
  await page.getByTestId('nudge-step').getByText('1 mm', { exact: true }).click();
  await page.keyboard.press('ArrowRight');
  await expect(input).toHaveValue('1610');
  await page.keyboard.press('Control+z');
  await expect(input).toHaveValue('1609');
  for (let i = 0; i < 3; i++) await page.keyboard.down('ArrowRight');
  const travel = page.getByTestId('nudge-distance');
  await expect(travel).toHaveText('Posun 3 mm');
  await page.keyboard.up('ArrowRight');
  await expect(input).toHaveValue('1612');
  await page.keyboard.press('ArrowRight');
  await expect(input).toHaveValue('1613');
  await expect(travel).toHaveText('Posun 1 mm');
  await page.keyboard.press('Control+z');
  await expect(input).toHaveValue('1612');
  await page.keyboard.press('Control+z');
  await expect(input).toHaveValue('1609');
  await page.keyboard.press('Control+y');
  await expect(input).toHaveValue('1612');
  await page.keyboard.press('Control+z');
  await input.press('ArrowRight');
  await expect(input).toHaveValue('1609');
});

test('vybavení lze posunout oběma směry a vrátit', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Vybavení', exact: true }).click();
  await page.getByRole('button', { name: 'Pokoj', exact: true }).click();
  await page.getByTestId('equip-bed').click();
  await clickMm(page, 2000, 1500);
  await clickMm(page, 2000, 1500);
  const y = page.getByTestId('equipment-item').getByLabel('Y (mm)', { exact: true });
  const start = Number(await y.inputValue());
  await page.keyboard.press('Shift+ArrowDown');
  await expect(y).toHaveValue(String(start + 100));
  await page.keyboard.press('Control+z');
  await expect(y).toHaveValue(String(start));
});

test('zóna se vybere bez dalšího kreslení a posune o milimetr', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  await page.getByRole('button', { name: 'Ochranná zóna', exact: true }).click();
  await clickMm(page, 1000, 1000);
  await clickMm(page, 2000, 2000);
  await clickMm(page, 1500, 1500);
  await page.keyboard.press('Alt+ArrowUp');
  await expect(
    page.getByTestId('protected-area').getByLabel('Y (mm)', { exact: true }),
  ).toHaveValue('999');
});

test('šipka posune skupinu zásuvek podél stěny bez změny rozteče', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [4000, 0],
    ],
    false,
  );
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 300);
  await clickMm(page, 2200, 300);
  await selectMode(page);
  await clickMm(page, 1000, 200);
  await page.keyboard.down('Shift');
  await clickMm(page, 2200, 200);
  await page.keyboard.up('Shift');
  await page.keyboard.press('ArrowRight');
  await clickMm(page, 1010, 200);
  await expect(page.locator('.socket-dims button')).toHaveText(['1010 mm', '1200 mm']);
});

test('posun stěny a samostatného koncového uzlu', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [500, 500],
      [3500, 500],
    ],
    false,
  );
  await selectMode(page);
  await useTool(page, 'Stěna');
  await clickMm(page, 2000, 500);
  await page.keyboard.press('Shift+ArrowDown');
  const travel = page.getByTestId('nudge-distance');
  await expect(travel).toHaveText('Posun 100 mm');
  await page.keyboard.press('ArrowRight');
  await expect(travel).toHaveCount(0);
  await clickMm(page, 500, 600);
  const props = page.getByTestId('properties');
  await expect(props).toContainText('x 500 mm, y 600 mm');
  await page.keyboard.press('ArrowRight');
  await expect(props).toContainText('x 510 mm, y 600 mm');
  await page.keyboard.press('Control+z');
  await expect(props).toContainText('x 500 mm, y 600 mm');
});

test('šipka přesune celý úsek trasy a pak jen vybraný uzel', async ({ page }) => {
  await newProject(page);
  await useTool(page, 'Trasa');
  await clickMm(page, 500, 1000);
  await clickMm(page, 3500, 1000);
  await page.keyboard.press('Enter');
  await selectMode(page);
  await clickMm(page, 2000, 1000);
  await page.keyboard.press('Shift+ArrowDown');
  await clickMm(page, 500, 1100);
  await expect(page.getByTestId('route-position')).toHaveText('x 500 mm, y 1100 mm');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('route-position')).toHaveText('x 490 mm, y 1100 mm');
  await clickMm(page, 3500, 1100);
  await expect(page.getByTestId('route-position')).toHaveText('x 3500 mm, y 1100 mm');
});
