import { expect, test } from '@playwright/test';
import { newProject, sitePage } from './helpers';

test('etapy, úkol a záruka se ukážou v přehledu, zápis patří k etapě', async ({ page }) => {
  test.setTimeout(45_000);
  await newProject(page);
  await page.getByRole('button', { name: 'Řízení', exact: true }).click();
  const d = sitePage(page);
  await d.getByRole('tab', { name: 'Harmonogram' }).click();
  await d.getByRole('button', { name: 'Vyplnit obvyklé etapy' }).click();
  await expect(d.locator('article')).toHaveCount(11);
  const stage = d.locator('article').filter({ hasText: 'Základy' });
  await stage.getByRole('button', { name: 'Upravit' }).click();
  await d.getByRole('combobox', { name: 'Stav' }).selectOption('active');
  await d.getByLabel('Rozpočet etapy').fill('250000');
  await d.getByRole('button', { name: '+ Dokument' }).click();
  await d.getByLabel('Název dokumentu').fill('Záruka hydroizolace');
  await d.getByLabel('Platnost nebo záruka do').fill('2020-01-01');
  await d.getByRole('button', { name: 'Uložit etapu' }).click();
  await expect(stage).toContainText('probíhá');

  await d.getByRole('tab', { name: 'Přehled' }).click();
  await expect(d.getByTestId('overview-stage')).toContainText('Základy');
  await d.getByRole('button', { name: '+ Úkol' }).click();
  await d.getByRole('textbox', { name: 'Nový úkol' }).fill('Objednat beton');
  await page.keyboard.press('Enter');
  await d.getByRole('button', { name: 'Objednat beton', exact: false }).first().click();
  await d.getByLabel('Termín').fill('2099-05-01');
  await d.getByRole('button', { name: 'Uložit úkol' }).click();
  await d.getByRole('tab', { name: 'Přehled' }).click();
  const next = d.getByTestId('overview-next').locator('li');
  await expect(next).toHaveText([/Záruka hydroizolace · po termínu/, /Úkol: Objednat beton/]);
  await expect(d.getByTestId('overview-stage')).toContainText('úkoly 0 z 1');
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-home.png' });

  // faktura jde přidat bez opuštění deníku
  await d.getByRole('button', { name: '+ Faktura' }).click();
  const b = page.getByRole('dialog', { name: 'Materiál a rozpočet' });
  await expect(b.getByText('Přidat fakturu')).toBeVisible();
  await b.getByText('Zavřít', { exact: true }).click();

  await d.getByRole('button', { name: '+ Přidat zápis' }).click();
  await expect(d.getByRole('combobox', { name: 'Etapa' }).locator('option:checked')).toHaveText(
    'Základy',
  );
  await d.getByLabel('Provedené práce').fill('Betonáž');
  await d.getByRole('button', { name: 'Uložit zápis' }).click();
  await d.getByRole('tab', { name: 'Harmonogram' }).click();
  await stage.getByRole('checkbox', { name: /Objednat beton/ }).check();
  await expect(stage).toContainText('úkoly 1 z 1 · zápisy 1, fotky 0');
  page.once('dialog', (x) => x.accept());
  await stage.getByRole('button', { name: 'Smazat' }).click();
  await expect(d.getByRole('alert')).toContainText('denní zápisy');
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-stages.png' });
});
