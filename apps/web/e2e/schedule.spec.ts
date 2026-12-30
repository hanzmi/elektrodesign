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
    await d.getByRole('button', { name: '+ Úkol' }).click();
    await d.getByRole('textbox', { name: 'Úkol', exact: true }).fill('Převzetí základů');
    await d.getByLabel('Termín').fill('2099-04-10');
    await d.getByLabel('Milník').check();
  });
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

  await line.getByRole('button', { name: 'Posunout navazující etapy' }).click();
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
