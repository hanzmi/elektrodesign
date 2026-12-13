import { test, expect } from '@playwright/test';
import { newProject } from './helpers';

test('průvodce vytvoří pokoj podle světlých rozměrů a uchová režim', async ({ page }) => {
  await newProject(page);
  await page.getByText('Začít s průvodcem').click();
  await page.getByLabel('Název nové stavby').fill('Pokoj pro hosty');
  await page.getByLabel('Vnitřní šířka (mm)').fill('5000');
  await page.getByLabel('Vnitřní délka (mm)').fill('0');
  await page.getByText('Vytvořit a pokračovat').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByLabel('Vnitřní délka (mm)').fill('3500');
  await page.getByText('Vytvořit a pokračovat').click();
  await expect(page.getByTestId('basic-tools')).toBeVisible();
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 4 · Otvory: 0 · Místnosti: 1');
  await page.getByRole('button', { name: /Pokoj.*17,5/ }).click();
  await expect(page.getByTestId('room-area')).toContainText('17,5');
  await page.getByText('Zobrazit celé podlaží').click();
  await page.getByText('Rozmístit zásuvky a světla').click();
  await expect(page.getByTestId('catalog-panel')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('basic-tools')).toBeVisible();
  await page.getByRole('button', { name: 'Všechny nástroje' }).click();
  await expect(page.getByTestId('view-topology')).toBeVisible();
  await expect(page.getByLabel('Název projektu')).toHaveValue('Pokoj pro hosty');
});
test('ukázkový byt se vytvoří samostatně, zrušení průvodce ho nezmění', async ({ page }) => {
  await newProject(page);
  await page.getByText('Moje stavby').click();
  await page.getByLabel('Název nové stavby').fill('Byt v Brně');
  await page.getByRole('dialog').getByText('Začít s průvodcem').click();
  await expect(page.getByLabel('Název nové stavby')).toHaveValue('Byt v Brně');
  await page.getByText('Vyzkoušet ukázkový byt').click();
  await page.getByText('Vytvořit a pokračovat').click();
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 7 · Otvory: 4 · Místnosti: 2');
  await page.getByRole('button', { name: 'Nová stavba' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('plan-stats')).toContainText('Místnosti: 2');
});
test('průvodce otevře import PDF nebo obrázku', async ({ page }) => {
  await newProject(page);
  await page.getByText('Začít s průvodcem').click();
  await page.getByText('Nahrát PDF nebo obrázek').click();
  await page.getByText('Vytvořit a pokračovat').click();
  await expect(page.getByTestId('import-dialog')).toBeVisible();
});
test('v plném režimu začne kreslení první stěny', async ({ page }) => {
  await newProject(page);
  await page.getByText('Začít s průvodcem').click();
  await page.getByText('Nakreslit vlastní půdorys').click();
  await page.getByRole('checkbox', { name: /Jednoduchý režim/ }).uncheck();
  await page.getByText('Vytvořit a pokračovat').click();
  await expect(page.getByTestId('wall-draw-exit')).toBeVisible();
  await expect(page.getByTestId('view-topology')).toBeVisible();
});
