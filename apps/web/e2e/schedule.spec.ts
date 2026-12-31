import { expect, test } from '@playwright/test';
import { newProject, sitePage } from './helpers';

test('harmonogram: návaznost, posun etap jedním krokem zpět, milník a rozepsaná etapa', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const shot = (name: string) =>
    process.env['SHOT'] ? page.screenshot({ path: `${process.env['SHOT']}-${name}.png` }) : null;
  await newProject(page);
  await page.getByTestId('area-site').click();
  const d = sitePage(page);
  await d.getByRole('tab', { name: 'Harmonogram' }).click();
  await d.getByRole('button', { name: 'Vyplnit obvyklé etapy' }).click();
  await expect(d.getByText('Zadejte u etap začátek a konec')).toBeVisible();
  const edit = async (name: string, from: string, to: string, more?: () => Promise<void>) => {
    const row = d.locator('article').filter({ hasText: name });
    await row.getByRole('button', { name: 'Upravit' }).click();
    await d.getByLabel('Začátek').fill(from);
    await d.getByLabel('Konec').fill(to);
    await more?.();
    await d.getByRole('button', { name: 'Uložit etapu' }).click();
  };
  const after = async (name: string) => {
    await d.getByRole('button', { name: '+ Předchozí etapa' }).click();
    await d.getByRole('combobox', { name: 'Začne po etapě' }).selectOption({ label: name });
  };
  await edit('Zemní práce', '2099-03-02', '2099-03-20');
  await edit('Základy', '2099-03-16', '2099-04-10', async () => {
    await after('Zemní práce');
  });
  const stage = d.locator('article').filter({ hasText: 'Základy' });
  await stage.getByRole('button', { name: '+ Úkol etapy' }).click();
  await d.getByRole('textbox', { name: 'Nový úkol' }).fill('Převzetí základů');
  await page.keyboard.press('Enter');
  await stage.getByRole('button', { name: /^1 Převzetí základů/ }).click();
  await d.getByLabel('Termín').fill('2099-04-10');
  await d.getByLabel('Milník').check();
  await d.getByRole('button', { name: 'Uložit úkol' }).click();
  const line = d.getByRole('region', { name: 'Časová osa' });
  await expect(line.getByRole('img', { name: /Milník: Převzetí základů/ })).toBeVisible();
  const bar = line.getByRole('button', { name: /^Základy/ });
  await expect(bar).toHaveAccessibleName(/16\. 3\..*po etapě Zemní práce/);
  await expect(line).toContainText('Základy začíná dřív, než dovolí etapa Zemní práce');
  await shot('kolize');

  // rozepsaná etapa přežije odchod do výkresu
  await bar.click();
  await d.getByLabel('Rozpočet etapy').fill('120000');
  await page.getByTestId('area-plan').click();
  await expect(d).toHaveCount(0);
  await page.getByTestId('area-site').click();
  await expect(d.getByLabel('Rozpočet etapy')).toHaveValue(/120.?000/);
  await d.getByRole('button', { name: 'Uložit etapu' }).click();

  await line.getByRole('button', { name: 'Posunout navazující etapy a úkoly' }).click();
  await expect(bar).toHaveAccessibleName(/21\. 3\..*15\. 4\./);
  await expect(line.getByRole('img', { name: /Převzetí základů · 15\. 4\./ })).toBeVisible();
  await expect(line).not.toContainText('začíná dřív');
  await shot('osa');
  await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(bar).toHaveAccessibleName(/16\. 3\./);

  // na telefonu se posouvá jen osa, ne stránka
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(await d.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await shot('telefon');
});

test('podúkoly: struktura, součty nadřazených úkolů, klávesnice a časová osa', async ({ page }) => {
  test.setTimeout(60_000);
  const shot = (name: string) =>
    process.env['SHOT'] ? page.screenshot({ path: `${process.env['SHOT']}-${name}.png` }) : null;
  await newProject(page);
  await page.getByTestId('area-site').click();
  const d = sitePage(page);
  await d.getByRole('tab', { name: 'Harmonogram' }).click();
  await d.getByRole('button', { name: '+ Etapa' }).click();
  await d.getByLabel('Název etapy').fill('Střecha');
  await d.getByLabel('Začátek').fill('2099-03-01');
  await d.getByLabel('Konec').fill('2099-03-31');
  await d.getByRole('button', { name: 'Uložit etapu' }).click();

  const tree = d.getByRole('list', { name: 'Úkoly etapy Střecha' });
  const names = tree.locator('.task-name > span');
  const row = (name: string) => tree.locator('.task-name').filter({ hasText: name });
  // Enter uloží a nechá pole pro další úkol
  await d.getByRole('button', { name: '+ Úkol etapy' }).click();
  for (const name of ['Krov', 'Krytina', 'Latě']) {
    await d.getByRole('textbox', { name: 'Nový úkol' }).fill(name);
    await page.keyboard.press('Enter');
  }
  await page.keyboard.press('Escape');
  await expect(names).toHaveText(['1 Krov', '2 Krytina', '3 Latě']);
  await tree.getByRole('button', { name: 'Přidat podúkol k úkolu Krytina' }).click();
  await d.getByRole('textbox', { name: 'Nový podúkol: Krytina' }).fill('Tašky');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');

  // odsazení klávesnicí vezme úkol pod předchozí a fokus zůstane na řádku
  await row('Latě').focus();
  await page.keyboard.press('Alt+Shift+ArrowRight');
  await expect(names).toHaveText(['1 Krov', '2 Krytina', '2.1 Tašky', '2.2 Latě']);
  await expect(row('Latě')).toBeFocused();
  await page.keyboard.press('Alt+Shift+ArrowUp');
  await expect(names).toHaveText(['1 Krov', '2 Krytina', '2.1 Latě', '2.2 Tašky']);

  const fill = async (name: string, from: string, due: string, more?: () => Promise<void>) => {
    await row(name).click();
    await tree.getByLabel('Začátek').fill(from);
    await tree.getByLabel('Termín').fill(due);
    await more?.();
    await tree.getByRole('button', { name: 'Uložit úkol' }).click();
    await expect(tree.getByLabel('Kdo')).toHaveCount(0);
  };
  await fill('Latě', '2099-03-08', '2099-03-12', async () => {
    await tree.getByLabel('Kdo').fill('Tesař Novák');
    await tree.getByLabel('Postup (%)').fill('50');
    await tree.getByRole('combobox', { name: 'Priorita' }).selectOption('important');
  });
  await fill('Tašky', '2099-03-13', '2099-03-20');
  await expect(row('Latě')).toContainText(
    '50 % · Tesař Novák · 8. 3. 2099 – 12. 3. 2099 · důležitá',
  );
  await expect(row('Krytina')).toContainText('25 % · 8. 3. 2099 – 20. 3. 2099');

  // rozepsaný úkol se bez dotazu nezahodí
  await row('Tašky').click();
  await tree.getByLabel('Kdo').fill('Pokrývač');
  page.once('dialog', (x) => void x.dismiss());
  await row('Krov').click();
  await expect(tree.getByLabel('Kdo')).toHaveValue('Pokrývač');
  await shot('ukoly');
  await tree.getByRole('button', { name: 'Uložit úkol' }).click();

  const line = d.getByRole('region', { name: 'Časová osa' });
  await line.getByRole('button', { name: 'Podúkoly: Střecha' }).click();
  await expect(line.getByRole('button', { name: /^2 Krytina · 8\. 3\..*25 %/ })).toBeVisible();
  await shot('ukoly-osa');
  await line.getByRole('button', { name: 'Podúkoly: Krytina' }).click();
  await expect(line.getByRole('button', { name: /^2\.1 Latě/ })).toHaveCount(0);
  await line.getByRole('button', { name: /^2 Krytina/ }).click();
  await expect(tree.getByText('Termíny a postup se počítají z podúkolů')).toBeInViewport();
  await expect(tree.getByLabel('Termín')).toHaveCount(0);

  // splnění nadřazeného platí pro podúkoly a vrátí se jedním krokem
  await tree.getByRole('checkbox', { name: 'Splněno: Krytina' }).check();
  await expect(tree.getByRole('checkbox', { name: 'Splněno: Tašky' })).toBeChecked();
  await expect(d.locator('article')).toContainText('úkoly 2 z 3');
  await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(tree.getByRole('checkbox', { name: 'Splněno: Tašky' })).not.toBeChecked();
  await expect(row('Latě')).toContainText('50 %');

  await tree.getByRole('button', { name: 'Podúkoly: Krytina' }).click();
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await d.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await tree.scrollIntoViewIfNeeded();
  await shot('ukoly-telefon');
  page.once('dialog', (x) => {
    expect(x.message()).toContain('i s podúkoly (2)');
    void x.accept();
  });
  await tree.getByRole('button', { name: 'Smazat' }).click();
  await expect(names).toHaveText(['1 Krov']);
});
