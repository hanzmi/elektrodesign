import { expect, test } from '@playwright/test';
import { newProject, sitePage } from './helpers';

test('úkol navazuje na úkol jiné etapy, posun ho opraví a nástěnka přesouvá karty', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const shot = (name: string) =>
    process.env['SHOT'] ? page.screenshot({ path: `${process.env['SHOT']}-${name}.png` }) : null;
  await newProject(page);
  await page.getByTestId('area-site').click();
  const d = sitePage(page);
  await d.getByRole('tab', { name: 'Harmonogram' }).click();
  const stage = async (name: string, from: string, to: string, tasks: string[]) => {
    await d.getByRole('button', { name: '+ Etapa' }).click();
    await d.getByLabel('Název etapy').fill(name);
    await d.getByLabel('Začátek').fill(from);
    await d.getByLabel('Konec').fill(to);
    await d.getByRole('button', { name: 'Uložit etapu' }).click();
    const box = d.locator('article').filter({ hasText: name });
    await box.getByRole('button', { name: '+ Úkol etapy' }).click();
    for (const task of tasks) {
      await d.getByRole('textbox', { name: 'Nový úkol' }).fill(task);
      await page.keyboard.press('Enter');
    }
    await page.keyboard.press('Escape');
  };
  await stage('Rozvody', '2099-03-01', '2099-03-10', ['Drážky', 'Zkouška rozvodů']);
  await stage('Omítky', '2099-03-01', '2099-03-12', ['Jádro']);
  const row = (name: string) =>
    d.locator('.task-name').filter({ has: page.getByText(name, { exact: true }) });
  const fill = async (name: string, from: string, due: string, more?: () => Promise<void>) => {
    await row(name).click();
    const form = d.locator('.task-form');
    await form.getByLabel('Začátek').fill(from);
    await form.getByLabel('Termín').fill(due);
    await more?.();
    await form.getByRole('button', { name: 'Uložit úkol' }).click();
    await expect(form).toHaveCount(0);
  };
  await fill('Zkouška rozvodů', '2099-03-08', '2099-03-10');
  await fill('Jádro', '2099-03-09', '2099-03-12', async () => {
    await d.locator('.task-form').getByRole('button', { name: '+ Předchozí úkol' }).click();
    await d
      .getByRole('combobox', { name: 'Začne po úkolu' })
      .selectOption({ label: 'Rozvody · 2 Zkouška rozvodů' });
    await shot('navaznost');
  });
  await expect(row('Jádro')).toContainText('čeká na: Zkouška rozvodů');

  const line = d.getByRole('region', { name: 'Časová osa' });
  await expect(line).toContainText('Úkol Jádro začíná dřív, než dovolí úkol Zkouška rozvodů');
  await expect(line).toContainText('Jádro o 2 dny, konec etapy Omítky o 2 dny');
  for (const name of ['Rozvody', 'Omítky'])
    await line.getByRole('button', { name: `Podúkoly: ${name}` }).click();
  await expect(line.locator('svg g.bad')).toHaveCount(1);
  await shot('navaznost-osa');
  await line.getByRole('button', { name: 'Posunout navazující etapy a úkoly' }).click();
  await expect(line).not.toContainText('začíná dřív');
  await expect(line.locator('svg g')).toHaveCount(1);
  await expect(row('Jádro')).toContainText('11. 3. 2099 – 14. 3. 2099');
  await expect(line.getByRole('button', { name: /^Omítky/ })).toHaveAccessibleName(/14\. 3\. 2099/);

  await d.getByRole('button', { name: 'Nástěnka', exact: true }).click();
  const board = d.getByRole('group', { name: 'Sloupce nástěnky' });
  const column = (name: string) => board.getByRole('region', { name, exact: true });
  await expect(column('Nezahájené').getByRole('listitem')).toHaveCount(3);
  await board
    .getByRole('combobox', { name: 'Přesunout úkol Drážky do sloupce' })
    .selectOption({ label: 'Probíhají' });
  await expect(column('Probíhají')).toContainText('Drážky');
  await expect(column('Probíhají')).toContainText('50 %');
  await column('Nezahájené')
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: 'Zkouška rozvodů' }) })
    .dragTo(column('Hotové'));
  await expect(column('Hotové').getByRole('listitem')).toHaveCount(1);
  await expect(column('Nezahájené')).not.toContainText('čeká na');
  await shot('nastenka');
  await d.getByRole('button', { name: 'Podle osoby', exact: true }).click();
  await expect(column('Bez osoby').getByRole('listitem')).toHaveCount(3);

  // na telefonu se posouvají jen sloupce, ne stránka
  await d.getByRole('button', { name: 'Podle postupu', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await d.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await shot('nastenka-telefon');

  await column('Nezahájené').getByRole('button', { name: 'Jádro' }).click();
  await expect(d.locator('.task-form')).toBeInViewport();
  await expect(d.getByRole('combobox', { name: 'Začne po úkolu' })).toHaveValue(/.+/);
});
