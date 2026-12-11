import { expect, test } from '@playwright/test';
import { newProject } from './helpers';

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

  // klik na normu otevře detail v novém okně prohlížeče
  const link = page
    .locator('[data-testid="help-norm"][data-code="ČSN 33 2000-4-41 ed. 3"]')
    .getByTestId('help-norm-link');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('href', /%C4%8CSN%2033%202000-4-41%20ed\.%203/);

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
});
