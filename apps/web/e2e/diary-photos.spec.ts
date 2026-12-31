import { readFile } from 'node:fs/promises';
import { type Page, expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, ribbonTab, sitePage, leaveHome } from './helpers';

// ze stránky Řízení, nebo okno se záznamy ke stěně
const dialog = (page: Page) =>
  sitePage(page).or(page.getByRole('dialog', { name: 'Řízení stavby' }));
const shot = (page: Page, name: string) =>
  process.env['SHOT'] ? page.screenshot({ path: `${process.env['SHOT']}-${name}.png` }) : null;

test('ze stěny k fotce před zakrytím, kontrole, souhlasu a zápisu, i po přenosu .edc', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [6000, 0],
      [6000, 3000],
      [0, 3000],
    ],
    true,
  );
  await page.getByRole('button', { name: 'Řízení', exact: true }).click();
  const d = dialog(page);
  await d.getByRole('button', { name: '+ Přidat zápis' }).click();
  await d.getByLabel('Provedené práce').fill('Kabely v drážkách');
  const jpg = await page.evaluate(() => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [400, 300];
    const x = c.getContext('2d')!;
    x.fillStyle = '#c96';
    x.fillRect(0, 0, 400, 300);
    return c.toDataURL('image/jpeg').split(',')[1]!;
  });
  await d.getByLabel('Přidat fotografie').setInputFiles(
    ['a', 'b'].map((name) => ({
      name: name + '.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from(jpg, 'base64'),
    })),
  );
  await expect(d.locator('.diary-photo img')).toHaveCount(2);
  for (const i of [0, 1]) {
    const photo = d.locator('.diary-photo').nth(i);
    await photo.locator('summary').click();
    if (i) await photo.getByRole('combobox', { name: 'Stav', exact: true }).selectOption('after');
    await photo.getByLabel('Podlaží').selectOption({ index: 1 });
    const plan = photo.getByRole('img', { name: 'Půdorys pro výběr místa' });
    // horní stěna: výřez má okraj 500 mm
    const box = (await plan.boundingBox())!;
    const k = Math.min(box.width / 7000, box.height / 4000);
    await plan.click({
      position: { x: box.width / 2, y: (box.height - 4000 * k) / 2 + 600 * k },
    });
    await expect(photo.getByTestId('place-text')).toContainText('stěna');
  }
  await shot(page, 'photo');
  await d.getByRole('button', { name: 'Uložit zápis' }).click();
  await leaveHome(page);

  // z výkresu
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await clickMm(page, 3000, 0);
  const records = page.getByTestId('site-records');
  await expect(records).toHaveText('Fotky, kontroly a vady (2)');
  await records.click();
  await expect(d.locator('.diary-pair img')).toHaveCount(2);
  await shot(page, 'pair');

  // kontrola s vadou souhlas nepustí
  await d.getByRole('tab', { name: 'Kontroly' }).click();
  await d.getByRole('button', { name: '+ Kontrola' }).click();
  await d.getByLabel('Kontrolu provedl').fill('Eva Vzorová');
  await d.getByRole('combobox', { name: 'Výsledek' }).selectOption('defects');
  await d.getByRole('button', { name: '+ Vada' }).click();
  await d.getByLabel('Vada', { exact: true }).fill('Chybí trubka');
  await d.getByRole('checkbox', { name: /Před zakrytím/ }).check();
  await d.getByRole('button', { name: 'Uložit kontrolu' }).click();
  await expect(d.locator('article')).toContainText('vady nejsou odstraněné');
  await expect(d.getByRole('button', { name: 'Souhlasím se zakrytím' })).toHaveCount(0);
  await d.getByRole('button', { name: 'Upravit' }).click();
  await d.getByLabel('Odstraněno dne').fill('2026-12-05');
  await d.getByRole('button', { name: 'Uložit kontrolu' }).click();
  await expect(d.locator('article')).toContainText('Bez souhlasu se zakrytím');
  await d.getByRole('button', { name: 'Souhlasím se zakrytím' }).click();
  await expect(d.locator('article')).toContainText('Souhlas se zakrytím: Eva Vzorová');
  await shot(page, 'inspection');

  // zápis s fotkou z kontroly nejde smazat
  await d.getByRole('tab', { name: 'Deník' }).click();
  page.once('dialog', (x) => x.accept());
  await d.getByRole('button', { name: 'Smazat' }).click();
  await expect(d.getByRole('alert')).toContainText('patří ke kontrole');
  // odebrání fotky z kontroly se odmítne a rozepsaný text zůstane
  await d.getByRole('button', { name: 'Upravit' }).click();
  await d.getByLabel('Provedené práce').fill('Přepsáno');
  await d.getByRole('button', { name: 'Odebrat' }).first().click();
  await d.getByRole('button', { name: 'Uložit zápis' }).click();
  await expect(d.getByRole('alert')).toContainText('patří ke kontrole');
  await expect(d.getByLabel('Provedené práce')).toHaveValue('Přepsáno');
  page.once('dialog', (x) => x.accept());
  await d.getByText('Zrušit').click();

  const pdf = page.waitForEvent('download');
  await d.getByRole('button', { name: 'Stáhnout deník PDF' }).click();
  const pdfPath = (await (await pdf).path())!;
  expect((await readFile(pdfPath)).subarray(0, 5).toString()).toBe('%PDF-');
  if (process.env['SHOT']) await (await pdf).saveAs(process.env['SHOT'] + '-denik.pdf');
  await d.getByText('Zavřít').click();

  await ribbonTab(page, 'Domů');
  const saved = page.waitForEvent('download');
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Uložit .edc' }).click();
  const buffer = await readFile((await (await saved).path())!);
  await ribbonTab(page, 'Domů');
  await page.getByRole('button', { name: 'Vytvořit stavbu' }).click();
  await expect(page.getByTestId('save-state')).not.toHaveText('Ukládám…');
  await page
    .getByTestId('open-input')
    .setInputFiles({ name: 'a.edc', mimeType: 'application/zip', buffer });
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  // „Uloženo“ mohlo patřit ještě prázdnému projektu
  await expect(page.getByText(/Stěny: 4/)).toBeVisible();
  await clickMm(page, 3000, 0);
  await records.click();
  await expect(d.locator('.diary-pair img')).toHaveCount(2);
  await d.getByRole('tab', { name: 'Kontroly' }).click();
  await expect(d.locator('article')).toContainText('Souhlas se zakrytím: Eva Vzorová');
  await d.getByRole('tab', { name: 'Deník' }).click();
  await expect(d.locator('article')).toContainText('Kabely v drážkách');
});
