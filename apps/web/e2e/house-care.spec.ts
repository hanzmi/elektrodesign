import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { controlProblems, lowContrast } from './a11y';
import { newProject, sitePage } from './helpers';

test('správa domu: údržba s termínem, kalendář, odečty přes výměnu měřiče a kniha domu', async ({
  page,
}) => {
  page.on('dialog', (x) => x.accept());
  const shot = async (name: string) => {
    if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-${name}.png` });
  };
  const accessible = async () => {
    const { count, ...problems } = await controlProblems(page);
    expect(count).toBeGreaterThan(0);
    expect(problems).toEqual({ covered: [], focus: [], name: [], page: 0, target: [], wide: [] });
    expect((await lowContrast(page)).low).toEqual([]);
  };
  await newProject(page);
  await page.getByTestId('area-site').click();
  const d = sitePage(page);
  const tab = (name: string) => d.getByRole('tab', { name, exact: true }).click();
  await tab('Údržba');
  await d.getByRole('button', { name: '+ Údržba' }).click();
  await d.getByLabel('Co se má udělat').fill('Servis tepelného čerpadla');
  await d.getByLabel('Opakovat po (měsíců)').fill('12');
  await d.getByLabel('První termín').fill('2026-01-15');
  await d.getByLabel('Dělá', { exact: true }).fill('Topenář Novák');
  await shot('care-form');
  await d.getByRole('button', { name: 'Uložit údržbu' }).click();
  const card = d.getByRole('article', { name: 'Servis tepelného čerpadla' });
  await expect(card).toContainText('každých 12 měsíců');
  await expect(card).toContainText('Údržba je po termínu');

  const ics = page.waitForEvent('download');
  await d.getByRole('button', { name: 'Do kalendáře' }).click();
  const file = await ics;
  expect(file.suggestedFilename()).toMatch(/-udrzba\.ics$/);
  expect(await readFile((await file.path())!, 'utf8')).toContain('INTERVAL=12');

  await tab('Přehled');
  await expect(d.getByTestId('overview-next')).toContainText('Servis tepelného čerpadla');
  await d.getByTestId('overview-next').getByRole('button', { name: 'Otevřít' }).click();
  await card.getByRole('button', { name: 'Provedeno dnes' }).click();
  await expect(card).toContainText('naplánováno');
  await expect(card).toContainText('Historie (1)');
  await expect(card.getByRole('button', { name: 'Provedeno dnes' })).toHaveCount(0);
  await accessible();

  await d.getByRole('button', { name: 'Měřiče' }).click();
  await d.getByRole('button', { name: '+ Měřič' }).click();
  await d.getByLabel('Název měřiče').fill('Elektroměr');
  await d.getByLabel('Jednotka').fill('kWh');
  for (const [i, [date, value]] of [
    ['2025-12-22', '1000'],
    ['2026-01-11', '1200'],
  ].entries()) {
    await d.getByRole('button', { name: '+ Odečet' }).click();
    await d.getByLabel('Datum odečtu').nth(i).fill(date!);
    await d.getByLabel('Stav (kWh)').nth(i).fill(value!);
  }
  await d.getByLabel('Nový měřič začíná na').last().fill('5');
  await shot('meter-form');
  await d.getByRole('button', { name: 'Uložit měřič' }).click();
  const meter = d.getByRole('article', { name: 'Elektroměr' });
  await meter.getByLabel('Datum odečtu').fill('2026-01-21');
  await meter.getByLabel('Stav (kWh)').fill('4');
  await meter.getByRole('button', { name: 'Zapsat odečet' }).click();
  await expect(d.getByRole('alert')).toContainText('nižší');
  await meter.getByLabel('Stav (kWh)').fill('105');
  await meter.getByRole('button', { name: 'Zapsat odečet' }).click();
  await expect(meter.getByRole('row', { name: '2026 200 20' })).toBeVisible();
  await expect(d.getByRole('alert')).toHaveCount(0);
  await meter.getByText('Odečty (3)').click();
  await expect(meter).toContainText('výměna, nový od 5');
  await accessible();
  await shot('meter');

  const pdf = page.waitForEvent('download');
  await d.getByRole('button', { name: 'Kniha domu PDF' }).click();
  const book = await pdf;
  expect(book.suggestedFilename()).toContain('Kniha domu');
  if (process.env['SHOT']) await book.saveAs(`${process.env['SHOT']}-book.pdf`);
});
