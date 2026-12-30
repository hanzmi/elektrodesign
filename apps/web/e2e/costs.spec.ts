import { expect, test } from '@playwright/test';
import { drawPolyline, leaveHome, newProject, openBudget, ribbonTab, sitePage } from './helpers';

test('kalkulace, dvě verze nabídky, ruční cena a místnost proti faktuře', async ({ page }) => {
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
  await page.getByTestId('guide-rooms').click();
  await page.getByTestId('room-design').click();
  await page.getByTestId('room-apply').click();
  await openBudget(page);
  const d = sitePage(page);
  const tab = (name: string) => d.getByRole('button', { name, exact: true }).click();
  const shot = async (name: string) => {
    if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-${name}.png` });
  };
  const fill = async (label: string | RegExp, value: string) => {
    const field = d.getByLabel(label).first();
    await field.fill(value);
    await field.press('Enter');
  };
  // svépomoc je výchozí: ceny s DPH, žádné nabídky ani prodej
  const builder = async (mode: 'selfBuild' | 'company', was: 'selfBuild' | 'company') => {
    await ribbonTab(page, 'Nastavení');
    await expect(page.getByTestId(`builder-${was}`)).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId(`builder-${mode}`).click();
    await expect(page.getByTestId(`builder-${mode}`)).toHaveAttribute('aria-pressed', 'true');
    await shot('builder');
    await openBudget(page);
  };
  await expect(d.getByRole('button', { name: 'Svépomocí' })).toHaveCount(0);
  await expect(d.locator('.budget-mode')).toContainText('včetně DPH');
  await expect(d.getByRole('button', { name: 'Nabídky k položkám', exact: true })).toHaveCount(0);
  await tab('Náklady');
  await fill('Rezerva (%)', '10');
  await expect(d.getByTestId('cost-summary')).toContainText('Celkem s rezervou a DPH');
  await expect(d.getByLabel('DPH materiál (%)')).toHaveCount(0);
  await expect(d.getByText('Prodejní cena')).toHaveCount(0);
  await shot('self');
  await tab('Faktury');
  await d.getByText('Přidat fakturu').click();
  await expect(d.getByLabel('Částka (Kč)')).toBeVisible();
  await expect(d.getByLabel('Základ bez DPH')).toHaveCount(0);
  await d.getByText('Zrušit').click();
  await builder('company', 'selfBuild');
  await expect(d.locator('.budget-mode')).toContainText('bez DPH');
  // zásuvka 2 ks v první řádce výkazu
  await tab('Nabídky k položkám');
  await d.getByText('Přidat nabídku').click();
  await d.getByLabel('Dodavatel').fill('Elektro A');
  await d.getByLabel('Číslo nabídky').fill('N1');
  await d.getByText('Uložit nabídku').click();
  await expect(d.getByRole('alert')).toContainText('cenu aspoň jedné položky');
  await fill(/^Cena za jednotku bez DPH ·.*GEN-ZAS-1/, '100');
  await d.getByText('Uložit nabídku').click();
  await d.getByText('Nová verze').click();
  await fill(/^Cena za jednotku bez DPH ·.*GEN-ZAS-1/, '90');
  await d.getByText('Uložit nabídku').click();
  const comparison = d.getByTestId('offer-comparison');
  await expect(comparison).toContainText('180,00');
  await expect(comparison).toContainText('-10,00');
  await expect(d.getByTestId('offer-list')).toContainText('Neoceněný materiál');
  await comparison.getByRole('button', { name: 'Vybrat' }).last().click();
  await d.getByText('Zamknout', { exact: true }).last().click();
  await expect(d.getByRole('button', { name: 'Smazat' }).last()).toBeDisabled();
  await shot('offers');

  await tab('Souhrn');
  await expect(d.getByText('Vybraná nabídka')).toBeVisible();
  await expect(d.locator('.budget-total strong')).toContainText('180,00');

  await tab('Náklady a prodej');
  await fill('Přirážka na materiál (%)', '50');
  await fill('DPH materiál (%)', '21');
  await fill('Rezerva (%)', '10');
  const summary = d.getByTestId('cost-summary');
  await expect(summary.getByRole('row').filter({ hasText: 'Prodej s rezervou' })).toContainText(
    '297,00',
  );
  await expect(summary.getByRole('row').filter({ hasText: 'Marže' })).toContainText('33,3');
  await expect(d.getByTestId('cost-missing')).toContainText('Bez nákupní ceny');
  await fill(/^Balení ·.*GEN-ZAS-1/, '5');
  await expect(summary.getByRole('row').filter({ hasText: 'Náklad' })).toContainText('450,00');
  await fill(/^Balení ·.*GEN-ZAS-1/, '');
  const download = page.waitForEvent('download');
  await d.getByText('Stáhnout Excel').click();
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
  await shot('costing');

  await tab('Faktury');
  await d.getByText('Přidat fakturu').click();
  await d.getByLabel('Dodavatel').fill('Elektro A');
  await d.getByLabel('Číslo faktury').fill('F1');
  await d.getByLabel('Částka (Kč)').fill('242');
  await d.getByLabel('Základ bez DPH').fill('200');
  await d.getByLabel('Přidat položku rozpočtu').selectOption('device:GEN-ZAS-1');
  await d.getByLabel(/^Místnost ·/).selectOption({ index: 1 });
  await d.getByText('Uložit fakturu').click();
  await expect(d.locator('.invoice-summary')).toContainText('200,00');

  await tab('Plnění');
  const scope = d.getByRole('combobox', { name: 'Rozsah výkazu' });
  await scope.selectOption({ index: 1 });
  await fill(/^Objednáno ·.*GEN-ZAS-1/, '2');
  await fill(/^Dodáno ·.*GEN-ZAS-1/, '3');
  const socket = d.getByRole('row').filter({ hasText: 'GEN-ZAS-1' });
  await expect(socket).toContainText('Dodáno víc, než je objednáno');
  await expect(socket).toContainText('Překročeno o 20,00');
  // štítek doplní množství, sám jde přejmenovat a objeví se v souhrnu
  const boxes = d.getByRole('row').filter({ hasText: 'Krabice KU' });
  await boxes.getByRole('combobox').selectOption({ label: 'Dodáno' });
  await expect(d.getByLabel(/^Objednáno · Krabice/)).toHaveValue('3');
  await expect(d.getByLabel(/^Dodáno · Krabice/)).toHaveValue('3');
  const editor = d.getByTestId('status-editor');
  await editor.locator('summary').click();
  await fill('Název štítku · Dodáno', 'Na skladě');
  await expect(boxes.getByRole('combobox')).toHaveValue('delivered');
  await editor.getByText('Přidat štítek').click();
  await fill('Název štítku · Nový štítek', 'Reklamace');
  await boxes.getByRole('combobox').selectOption({ label: 'Reklamace' });
  await shot('procurement');
  await boxes.getByRole('combobox').selectOption({ label: 'Na skladě' });
  await d.getByLabel('Zobrazit').selectOption({ label: 'Na skladě (1)' });
  await expect(socket).toHaveCount(0);
  await tab('Souhrn');
  await expect(boxes.locator('.cost-status')).toHaveText('Na skladě');
  await shot('badges');
  await leaveHome(page);
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await openBudget(page);
  await tab('Plnění');
  await expect(socket.locator('td').nth(3)).toHaveText('2');
  await expect(
    d.getByRole('row').filter({ hasText: 'Krabice KU' }).getByRole('combobox'),
  ).toHaveValue('delivered');
  // zpět na svépomoc: faktura se porovná celou částkou s DPH
  page.once('dialog', (dialog) => dialog.accept());
  await builder('selfBuild', 'company');
  await expect(d.getByRole('button', { name: 'Nabídky k položkám', exact: true })).toHaveCount(0);
  await expect(d.getByTestId('procurement-summary')).toContainText('242,00');
});
