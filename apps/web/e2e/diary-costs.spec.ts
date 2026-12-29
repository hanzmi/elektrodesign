import { expect, test } from '@playwright/test';
import { newProject } from './helpers';

test('materiál z faktury, výdaj, vlastní práce a zůstatek bez zdvojení', async ({ page }) => {
  test.setTimeout(90_000);
  await newProject(page);
  await page.getByRole('button', { name: 'Rozpočet', exact: true }).click();
  const b = page.getByRole('dialog', { name: 'Materiál a rozpočet' });
  await b.getByText('Faktury', { exact: true }).click();
  await b.getByText('Přidat fakturu').click();
  await b.getByLabel('Dodavatel').fill('Stavebniny');
  await b.getByLabel('Číslo faktury').fill('F-01');
  await b.getByLabel('Částka (Kč)').fill('1000');
  await b.getByText('Uložit fakturu').click();
  await b.getByText('Zavřít').click();
  await page.getByRole('button', { name: 'Realizace', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Stavební deník' });
  // dva zápisy se stejnou fakturou
  for (const [day, kind, qty] of [
    ['2026-12-01', 'delivered', '20'],
    ['2026-12-02', 'used', '12,5'],
  ] as const) {
    await d.getByRole('button', { name: '+ Přidat zápis' }).click();
    await d.getByLabel('Datum').fill(day);
    await d.getByLabel('Provedené práce').fill('Zdění');
    await d.getByRole('button', { name: '+ Osoba' }).click();
    await d.getByLabel('Hodiny').fill('8');
    await d.getByText('Materiál, mechanizace, opatření').click();
    await d.getByRole('button', { name: '+ Materiál' }).click();
    const goods = d.getByRole('group', { name: 'Dodávky a materiál' });
    await goods.getByRole('combobox', { name: 'Druh', exact: true }).selectOption(kind);
    await goods.getByRole('textbox', { name: 'Materiál' }).fill('Malta');
    await goods.getByLabel('Množství').fill(qty);
    await goods.getByLabel('Jednotka').fill('pytel');
    await d.getByRole('checkbox', { name: /F-01/ }).check();
    await d.getByRole('button', { name: 'Uložit zápis' }).click();
  }
  await d.getByRole('tab', { name: 'Náklady' }).click();
  const table = d.getByTestId('site-spending');
  await expect(table.getByRole('row', { name: /Výdaje celkem/ })).toContainText(/1\s000,00/);
  await expect(d.getByTestId('material-balance')).toContainText('7,5 pytel');
  // výdaje se upravují na jediném místě, v Rozpočtu
  await expect(d.getByRole('button', { name: '+ Výdaj' })).toHaveCount(0);
  await d.getByTestId('open-costs').click();
  const total = b.getByTestId('site-spending').getByRole('row', { name: /Výdaje celkem/ });
  await b.getByRole('button', { name: '+ Výdaj' }).click();
  await b.getByLabel('Popis výdaje').fill('Míchačka');
  await b.getByRole('combobox', { name: 'Druh výdaje' }).selectOption('rental');
  await b.getByLabel('Částka (Kč)').fill('500,50');
  await b.getByRole('button', { name: 'Uložit výdaj' }).click();
  await expect(total).toContainText(/1\s500,50/);
  await b.getByLabel('Sazba za hodinu').fill('300');
  await b.getByLabel('Sazba za hodinu').blur();
  await expect(b.getByTestId('own-work')).toContainText(/16 h · 4\s800,00/);
  await expect(total).toContainText(/1\s500,50/);
  await expect(b.getByTestId('material-balance')).toContainText('7,5 pytel');
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-costs.png' });
  // výdaj z faktury nesmí být větší než ona
  await b.getByRole('button', { name: '+ Výdaj' }).click();
  await b.getByLabel('Popis výdaje').fill('Doprava');
  await b.getByLabel('Částka (Kč)').fill('1200');
  await b.getByRole('combobox', { name: 'Doklad' }).selectOption({ index: 1 });
  await b.getByRole('button', { name: 'Uložit výdaj' }).click();
  await expect(b.getByRole('alert')).toContainText('přesahují');
  // zavření nad deníkem ukáže stejný součet
  page.once('dialog', (x) => void x.accept());
  await b.getByRole('button', { name: 'Zavřít', exact: true }).click();
  await expect(table.getByRole('row', { name: /Výdaje celkem/ })).toContainText(/1\s500,50/);
});

test('položku faktury převezme do dodávek jednou a práci vybere z rozpočtu', async ({ page }) => {
  test.setTimeout(90_000);
  await newProject(page);
  await page.getByTestId('open-input').setInputFiles('../../fixtures/m4/reference.edc');
  await expect(page.getByText(/Stěny: [1-9]/)).toBeVisible();
  await page.getByRole('button', { name: 'Rozpočet', exact: true }).click();
  const b = page.getByRole('dialog', { name: 'Materiál a rozpočet' });
  await b.getByText('Faktury', { exact: true }).click();
  await b.getByText('Přidat fakturu').click();
  await b.getByLabel('Dodavatel').fill('Elektro');
  await b.getByLabel('Číslo faktury').fill('F-02');
  await b.getByLabel('Částka (Kč)').fill('1000');
  const pick = b.getByLabel('Přidat položku rozpočtu');
  const cable = await pick.locator('option[value^="cable:"]').first().getAttribute('value');
  await pick.selectOption(cable);
  await b.getByText('Uložit fakturu').click();
  await b.getByText('Zavřít').click();
  await page.getByRole('button', { name: 'Realizace', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Stavební deník' });
  await d.getByRole('button', { name: '+ Přidat zápis' }).click();
  await d.getByLabel('Provedené práce').fill('Kabely');
  await d.getByRole('checkbox', { name: /F-02/ }).check();
  const take = d.getByRole('button', { name: 'Převzít materiál z faktury F-02 (1)' });
  await take.click();
  await expect(take).toHaveCount(0);
  const goods = d.getByRole('group', { name: 'Dodávky a materiál' });
  await expect(goods.getByRole('combobox', { name: 'Položka rozpočtu' })).toHaveValue(cable!);
  await expect(goods.getByLabel('Jednotka')).toHaveValue('m');
  await goods.getByLabel('Množství').fill('50');
  await d.getByRole('button', { name: '+ Činnost' }).click();
  const jobs = d.getByRole('group', { name: 'Činnosti' });
  const work = jobs.getByRole('combobox', { name: 'Položka rozpočtu' });
  await work.selectOption({ index: 1 });
  await expect(jobs.getByRole('textbox', { name: 'Činnost' })).not.toHaveValue('');
  if (process.env['SHOT']) await jobs.screenshot({ path: process.env['SHOT'] + '-jobs.png' });
  await d.getByRole('button', { name: 'Uložit zápis' }).click();
  await d.getByRole('tab', { name: 'Náklady' }).click();
  await expect(d.getByTestId('material-balance')).toContainText('50 m');
});
