import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { clickMm, drawPolyline, drawTwoRooms, newProject, ribbonTab, selectMode } from './helpers';
test('rozpočet místnosti násobí cenu počtem a sdílí ji s celou stavbou', async ({ page }) => {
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
  await page.getByText('Materiál a rozpočet').click({ timeout: 3000 });
  const dialog = page.getByRole('dialog', { name: 'Materiál a rozpočet' });
  const first = dialog.getByRole('textbox').first();
  await first.fill('123,50');
  await first.press('Enter');
  await expect(dialog.getByText('Vlastní cena')).toBeVisible();
  await dialog.getByRole('combobox').selectOption('all');
  await expect(first).toHaveValue('123,5');
  await expect(dialog.locator('.budget-total strong')).toContainText('247,00');
  const rate = dialog.getByRole('textbox', { name: 'Montáž – Zásuvka 230 V' });
  await rate.fill('150');
  await rate.press('Enter');
  await expect(dialog.getByTestId('work-summary')).toContainText('300,00');
  await expect(dialog.locator('.budget-total strong')).toContainText('547,00');
  await dialog.getByRole('button', { name: 'Materiál', exact: true }).click();
  await expect(rate).toHaveCount(0);
  await expect(dialog.locator('.budget-total strong')).toContainText('247,00');
  await dialog.getByRole('button', { name: 'Práce', exact: true }).click();
  await expect(dialog.locator('.budget-total strong')).toContainText('300,00');
  await expect(rate).toHaveValue('150');
  await dialog.getByLabel('Tisknout ceny').uncheck();
  await page.emulateMedia({ media: 'print' });
  const paper = page.locator('.budget-paper');
  await expect(paper).toBeVisible();
  await expect(paper).toContainText('Montáž – Zásuvka');
  await expect(paper).not.toContainText('Kč');
  await expect(paper).not.toContainText('GEN-ZAS');
  await page.emulateMedia({ media: 'screen' });
  await dialog.getByLabel('Tisknout ceny').check();
  await dialog.getByRole('button', { name: 'Souhrn' }).click();
  await expect(dialog.locator('.budget-total strong')).toContainText('547,00');
  const download = page.waitForEvent('download');
  await dialog.getByText('Stáhnout Excel').click();
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
  await dialog.getByText('Zavřít').click();
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 4');
  await selectMode(page);
  await clickMm(page, 1000, 1200);
  await page.getByText('Materiál a rozpočet').click({ timeout: 3000 });
  await expect(first).toHaveValue('123,5');
  await expect(rate).toHaveValue('150');
});

test('celkový soupis otevře celou stavbu a sečte obě místnosti', async ({ page }) => {
  await newProject(page);
  const show = page.getByRole('button', { name: 'Rozpočet', exact: true });
  await show.click();
  const dialog = page.getByRole('dialog', { name: 'Materiál a rozpočet' });
  await expect(dialog.getByRole('combobox')).toHaveValue('all');
  await dialog.getByText('Zavřít').click();
  await drawTwoRooms(page);
  await page.getByTestId('guide-rooms').click();
  for (const x of [1000, 4000]) {
    await selectMode(page);
    await clickMm(page, x, 1200);
    await page.getByTestId('room-design').click();
    await page.getByTestId('room-apply').click();
  }
  await show.click();
  const scope = dialog.getByRole('combobox');
  await expect(scope).toHaveValue('all');
  const sockets = dialog.getByRole('row').filter({ hasText: 'GEN-ZAS-1' });
  const quantity = async () => parseInt(await sockets.locator('td').nth(1).innerText(), 10);
  const total = await quantity();
  const download = page.waitForEvent('download');
  await dialog.getByText('Stáhnout Excel').click();
  expect((await download).suggestedFilename()).toContain('Cela-stavba');
  await scope.selectOption({ index: 1 });
  const first = await quantity();
  await scope.selectOption({ index: 2 });
  expect(first + (await quantity())).toBe(total);
  await sockets.getByText('Najít ve výkresu').click();
  await expect(sockets.getByRole('listitem')).toHaveCount(await quantity());
  await scope.selectOption('all');
  await sockets.getByText('Najít ve výkresu').click();
  await expect(sockets.getByRole('listitem')).toHaveCount(total);
  await sockets.getByText('Ukázat v půdorysu').last().click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByTestId('device-height')).toBeVisible();
});

test('faktura s částečnou úhradou zůstane v projektu a lze ji doplatit', async ({ page }) => {
  await newProject(page);
  const show = async () => {
    await page.getByRole('button', { name: 'Rozpočet', exact: true }).click();
    await page.getByRole('button', { name: 'Faktury', exact: true }).click();
  };
  await show();
  const d = page.getByRole('dialog', { name: 'Materiál a rozpočet' });
  await d.getByText('Přidat fakturu').click();
  await d.getByLabel('Dodavatel').fill('Test');
  await d.getByLabel('Číslo faktury').fill('F-01');
  await d.getByLabel('Částka (Kč)').fill('1234,50');
  await d.getByLabel('Zaplaceno (Kč)').fill('1500');
  await d.getByText('Uložit fakturu').click();
  await expect(d.getByRole('alert')).toBeVisible();
  await d.getByLabel('Zaplaceno (Kč)').fill('500');
  await d.getByText('Uložit fakturu').click();
  await expect(d.locator('.invoice-summary')).toContainText('734,50');
  await d.getByText('Zavřít').click();
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await show();
  await expect(d.getByText('F-01')).toBeVisible();
  await d.getByText('Označit za uhrazenou').click();
  await expect(d.locator('.invoice-summary > div').nth(3)).toContainText('0,00');
  await expect(d.locator('.invoice-summary > div').nth(2)).toContainText('1 234,50');
});

test('PDF faktury přežije obnovení i přenos .edc a lze jej odebrat', async ({ page }) => {
  await newProject(page);
  const show = async () => {
    await page.getByRole('button', { name: 'Rozpočet', exact: true }).click();
    await page.getByRole('button', { name: 'Faktury', exact: true }).click();
  };
  const pdf = await page.pdf();
  await show();
  const d = page.getByRole('dialog', { name: 'Materiál a rozpočet' });
  await d.getByText('Přidat fakturu').click();
  await d.getByLabel('Dodavatel').fill('Test');
  await d.getByLabel('Číslo faktury').fill('PDF-01');
  await d.getByLabel('Částka (Kč)').fill('2800');
  const file = d.getByLabel(/Příloha PDF/);
  const input = { name: 'faktura.pdf', mimeType: 'application/pdf' };
  await file.setInputFiles({ ...input, buffer: Buffer.from('chyba') });
  await expect(d.getByRole('alert')).toBeVisible();
  await file.setInputFiles({ ...input, buffer: pdf });
  await expect(d.getByText('Odebrat přílohu')).toBeVisible();
  await d.getByText('Uložit fakturu').click();
  await d.getByText('Zavřít').click();
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await show();
  await expect(d.getByText('Stáhnout PDF')).toBeVisible();
  await d.getByText('Označit za uhrazenou').click();
  await d.getByText('Zavřít').click();
  const saved = page.waitForEvent('download');
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Uložit .edc' }).click();
  const buffer = await readFile((await (await saved).path())!);
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Vytvořit stavbu' }).click();
  await expect(page.getByTestId('save-state')).not.toHaveText('Ukládám…');
  await page
    .getByTestId('open-input')
    .setInputFiles({ name: 'doklady.edc', mimeType: 'application/zip', buffer });
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await show();
  const download = page.waitForEvent('download');
  await d.getByText('Stáhnout PDF').click();
  const result = await download;
  expect(result.suggestedFilename()).toBe(input.name);
  expect((await readFile((await result.path())!)).equals(pdf)).toBe(true);
  await d.getByText('Upravit').click();
  await d.getByText('Odebrat přílohu').click();
  await d.getByText('Uložit fakturu').click();
  await expect(d.getByText('Stáhnout PDF')).toHaveCount(0);
});

test('PDF nabídne údaje, zachová ruční hodnotu a nevyplní úhradu', async ({ page }) => {
  await page.setContent(
    '<meta charset="utf-8"><p>Dodavatel: Elektro Test</p><p>Faktura č. FV-2026/01</p><p>Datum vystavení: 2. 4. 2026</p><p>Celkem k úhradě: 12 345,60 Kč</p>',
  );
  const buffer = await page.pdf();
  await newProject(page);
  await page.getByRole('button', { name: 'Rozpočet', exact: true }).click();
  await page.getByRole('button', { name: 'Faktury', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Materiál a rozpočet' });
  await d.getByText('Přidat fakturu').click();
  await d.getByLabel('Dodavatel').fill('Moje firma');
  await d
    .getByLabel(/Příloha PDF/)
    .setInputFiles({ name: 'doklad.pdf', mimeType: 'application/pdf', buffer });
  await expect(d.getByLabel('Číslo faktury')).toHaveValue('FV-2026/01', { timeout: 15000 });
  await expect(d.getByLabel('Datum vystavení')).toHaveValue('2026-04-02');
  await expect(d.getByLabel('Částka (Kč)')).toHaveValue('12345,60');
  await expect(d.getByLabel('Zaplaceno (Kč)')).toHaveValue('0');
  await expect(d.getByLabel('Dodavatel')).toHaveValue('Moje firma');
  await d.getByRole('button', { name: /Dodavatel · Elektro Test/ }).click();
  await expect(d.getByLabel('Dodavatel')).toHaveValue('Elektro Test');
  await d.getByText('Odebrat přílohu').click();
  await expect(d.getByLabel('Číslo faktury')).toHaveValue('');
});

test('fotografie prodejky oddělí dodavatele a načte zaokrouhlenou úhradu', async ({ page }) => {
  test.setTimeout(220000);
  const photo = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1350;
    canvas.height = 1880;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 1350, 1880);
    ctx.fillStyle = 'black';
    ctx.font = 'bold 34px Arial';
    ctx.fillText('Prodejka za hotové - daňový doklad', 460, 130);
    ctx.font = '24px Arial';
    ctx.fillText('Dodavatel', 135, 188);
    ctx.font = 'bold 24px Arial';
    ctx.fillText('Test Elektro a.s.', 175, 223);
    ctx.fillText('Prodejka za hotové:', 735, 225);
    ctx.fillText('65012345', 1010, 225);
    ctx.font = '24px Arial';
    ctx.fillText('Datum vystavení:', 130, 570);
    ctx.fillText('03.09.2025', 350, 570);
    ctx.fillText('Celkem', 440, 1200);
    ctx.fillText('5 188,48 Kč', 1100, 1200);
    ctx.fillText('Zaokrouhlení', 440, 1230);
    ctx.fillText('-0,48 Kč', 1100, 1230);
    ctx.font = 'bold 30px Arial';
    ctx.fillText('Celkem k úhradě:', 530, 1300);
    ctx.fillText('5 188,00 Kč', 1010, 1300);
    return canvas.toDataURL('image/jpeg', 0.95).split(',')[1]!;
  });
  await newProject(page);
  await page.getByRole('button', { name: 'Rozpočet', exact: true }).click();
  await page.getByRole('button', { name: 'Faktury', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Materiál a rozpočet' });
  await d.getByText('Přidat fakturu').click();
  await d.getByLabel(/Příloha PDF/).setInputFiles({
    name: 'prodejka.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(photo, 'base64'),
  });
  await expect(d.getByLabel(/Příloha PDF/)).toBeEnabled({ timeout: 115000 });
  await expect(d.getByText('prodejka.pdf', { exact: false })).toBeVisible();
  await expect(d.getByLabel('Číslo faktury')).toHaveValue('65012345');
  await expect(d.getByLabel('Částka (Kč)')).toHaveValue('5188,00');
  await expect(d.getByLabel('Dodavatel')).toHaveValue('Test Elektro a.s.');
  await expect(d.getByLabel('Datum vystavení')).toHaveValue('2025-09-03');
  const open = d.getByText('Vybrat údaje z dokladu');
  const picker = page.getByRole('dialog', { name: 'Výběr údajů z dokladu' });
  await open.click();
  await picker.getByLabel('Dodavatel').fill('Neuložená změna');
  await picker.getByText('Zrušit').click();
  await expect(d.getByLabel('Dodavatel')).toHaveValue('Test Elektro a.s.');
  await d.getByLabel('Částka (Kč)').fill('1');
  await open.click();
  await picker.getByLabel('Částka (Kč)').click();
  const canvas = picker.locator('canvas');
  await expect(canvas).toBeVisible({ timeout: 15000 });
  await canvas.evaluate(
    (el) => (el.parentElement!.parentElement!.scrollTop = el.clientHeight * 0.49),
  );
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + (box.width * 990) / 1350, box.y + (box.height * 1265) / 1880);
  await page.mouse.down();
  await page.mouse.move(box.x + (box.width * 1220) / 1350, box.y + (box.height * 1312) / 1880, {
    steps: 5,
  });
  await page.mouse.up();
  await expect(picker.getByLabel('Částka (Kč)')).toHaveValue('5188,00', { timeout: 60000 });
  await picker.getByText('Přenést do formuláře').click();
  await expect(d.getByLabel('Částka (Kč)')).toHaveValue('5188,00');
  await expect(d.getByLabel('Zaplaceno (Kč)')).toHaveValue('0');
});
test('rozdělení faktury na materiál a práci přežije obnovení', async ({ page }) => {
  test.setTimeout(90000);
  await page.setContent('<p>GEN-ZAS-1</p>');
  const pdf = await page.pdf();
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
  const d = page.getByRole('dialog', { name: 'Materiál a rozpočet' });
  const show = async () => {
    await page.getByRole('button', { name: 'Rozpočet', exact: true }).click();
    await d.getByRole('button', { name: 'Faktury', exact: true }).click();
  };
  await page.getByRole('button', { name: 'Rozpočet', exact: true }).click();
  const price = d.getByRole('textbox').first();
  await price.fill('100');
  await price.press('Enter');
  await d.getByRole('button', { name: 'Faktury', exact: true }).click();
  await d.getByText('Přidat fakturu').click();
  await d.getByLabel('Dodavatel').fill('Test');
  await d.getByLabel('Číslo faktury').fill('A5');
  await d.getByLabel('Částka (Kč)').fill('500');
  const select = d.getByLabel('Přidat položku rozpočtu');
  await d
    .getByLabel(/Příloha PDF/)
    .setInputFiles({ name: 'kod.pdf', mimeType: 'application/pdf', buffer: pdf });
  await d.getByRole('button', { name: /GEN-ZAS-1/ }).click();
  const part = d.getByLabel(/Přiřazená částka/).first();
  await expect(part).toHaveValue('500,00');
  await part.fill('501');
  await d.getByText('Uložit fakturu').click();
  await expect(d.getByRole('alert')).toBeVisible();
  await part.fill('250');
  const labor = await select.locator('option[value^="work:"]').first().getAttribute('value');
  await select.selectOption(labor!);
  await expect(d.getByLabel(/Přiřazená částka/).last()).toHaveValue('250,00');
  await d.getByText('Uložit fakturu').click();
  await expect(d.locator('details.bill-split')).toContainText('Překročeno o 50,00');
  await d.getByText('Zavřít').click();
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.reload();
  await show();
  await expect(d.locator('details.bill-split')).toContainText('Nepřiřazeno 0,00');
  await expect(d.locator('details.bill-split')).toContainText('Překročeno o 50,00');
  await d.getByText('Přidat fakturu').click();
  await d.getByLabel('Dodavatel').fill('Test');
  await expect(d.getByText('Dříve u stejného dodavatele')).toBeVisible();
});
