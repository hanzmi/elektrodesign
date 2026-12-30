import { expect, test } from '@playwright/test';
import { newProject, sitePage } from './helpers';

test('smlouva z přijaté nabídky, kalendář, vícepráce, výhled a přehled; po obnovení zůstane', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await newProject(page);
  await page.getByTestId('area-site').click();
  const d = sitePage(page);
  const tab = (name: string) => d.getByRole('tab', { name }).click();
  await tab('Nabídky');
  await d.getByRole('button', { name: '+ Poptávka' }).click();
  await d.getByLabel('Co poptáváte').fill('Střecha');
  await d.getByRole('button', { name: 'Uložit poptávku' }).click();
  await d.getByRole('button', { name: '+ Dodavatel nebo nabídka' }).click();
  await d.getByLabel('Dodavatel', { exact: true }).fill('Tesař Novák');
  await d.getByLabel('Celková cena').fill('250000');
  await d.getByRole('button', { name: 'Uložit nabídku' }).click();
  page.on('dialog', (x) => x.accept());
  await d.getByRole('button', { name: 'Přijmout' }).click();

  await d.getByRole('button', { name: 'Založit smlouvu' }).click();
  await expect(d.getByLabel('Předmět smlouvy')).toHaveValue('Střecha');
  await expect(d.getByLabel('Dodavatel', { exact: true })).toHaveValue('Tesař Novák');
  await d.getByLabel('Termín dokončení').fill('2099-03-31');
  await d.getByRole('button', { name: 'Uložit smlouvu' }).click();
  const card = d.getByRole('article', { name: 'Střecha' });
  await expect(card).toContainText('návrh, do součtů se nepočítá');

  await card.getByRole('button', { name: '+ Platba' }).click();
  await d.getByLabel('Částka s DPH').fill('100000');
  await d.getByRole('button', { name: 'Uložit platbu' }).click();
  await expect(card.getByRole('button', { name: 'Zaplaceno dnes' })).toBeDisabled();
  await card.getByRole('button', { name: 'Upravit smlouvu' }).click();
  await d.getByLabel('Podepsáno dne').fill('2026-12-01');
  await d.getByRole('button', { name: 'Uložit smlouvu' }).click();
  await card.getByRole('button', { name: 'Zaplaceno dnes' }).click();
  await expect(card.getByRole('row', { name: /Záloha/ })).toContainText('zaplacená');
  await expect(card).toContainText(/V platebním kalendáři chybí 150\s000/);

  await card.getByRole('button', { name: '+ Platba' }).click();
  await d.getByLabel('Druh platby').selectOption('final');
  await d.getByLabel('Splatnost').fill('2099-04-15');
  await d.getByRole('button', { name: 'Uložit platbu' }).click();
  await expect(card).not.toContainText('kalendáři chybí');

  await card.getByRole('button', { name: '+ Vícepráce' }).click();
  await d.getByLabel('Co se mění').fill('Vikýř');
  await d.getByLabel('Částka s DPH').fill('20000');
  await d.getByLabel('O kolik dní').fill('10');
  await d.getByRole('button', { name: 'Uložit změnu' }).click();
  await expect(card).toContainText('Změny k rozhodnutí: 1');
  await card.getByRole('button', { name: 'Schválit' }).click();
  await expect(card).toContainText(/270\s000/);
  await expect(card).toContainText('10. 4. 2099');
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-contracts.png' });

  await tab('Výdaje');
  await expect(d.getByTestId('stage-money')).toContainText(/270\s000/);
  await expect(d.getByTestId('payment-outlook')).toContainText(/duben 2099[\s\S]*150\s000/);
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-costs.png' });
  await tab('Přehled');
  await expect(d.getByTestId('overview-contracts')).toContainText(/podepsané 1.*270\s000/);
  await expect(d.getByTestId('overview-next')).toContainText('Splatnost platby');
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-overview.png' });

  // přijetí nabídky, ze které je smlouva, nejde zrušit
  await tab('Nabídky');
  await d.getByRole('button', { name: 'Zrušit přijetí' }).click();
  await expect(d.getByRole('alert')).toContainText('K nabídce je smlouva');

  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await page.getByTestId('area-site').click();
  await tab('Smlouvy');
  await expect(card.getByRole('row', { name: /Vikýř/ })).toContainText('schválená');
});

test('na telefonu se smlouva vejde a její tabulky se posouvají samy', async ({ page }) => {
  await newProject(page);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByTestId('area-site').click();
  const d = sitePage(page);
  await d.getByRole('tab', { name: 'Smlouvy' }).click();
  await d.getByRole('button', { name: '+ Smlouva' }).click();
  await d.getByLabel('Předmět smlouvy').fill('Okna');
  await d.getByLabel('Dodavatel', { exact: true }).fill('Okna s.r.o.');
  await d.getByLabel('Sjednaná cena').fill('1000');
  await d.getByRole('button', { name: 'Uložit smlouvu' }).click();
  await d.getByRole('button', { name: '+ Platba' }).click();
  await d.getByRole('button', { name: 'Uložit platbu' }).click();
  await expect(d.getByRole('row', { name: /Záloha/ })).toBeVisible();
  if (process.env['SHOT']) await page.screenshot({ path: process.env['SHOT'] + '-phone.png' });
  const wide = await d.evaluate((e) => e.scrollWidth - e.clientWidth);
  expect(wide).toBeLessThanOrEqual(1);
});
