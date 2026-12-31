import { expect, test } from '@playwright/test';
import { drawPolyline, newProject, sitePage } from './helpers';

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

test('vada s fotkou a místem projde opravou, vrácením a převzetím; soupis jde stáhnout', async ({
  page,
}) => {
  page.on('dialog', (x) => x.accept());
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
  await page.keyboard.press('Escape');
  await page.getByTestId('area-site').click();
  const d = sitePage(page);
  const tab = (name: string) => d.getByRole('tab', { name, exact: true }).click();
  await tab('Vady');
  await d.getByRole('button', { name: '+ Vada' }).click();
  await d.getByLabel('Co je potřeba opravit').fill('Prasklá dlaždice');
  await d.getByLabel('Opraví', { exact: true }).fill('Obkladač Malý');
  await d.getByLabel('Zjištěno').fill('2026-01-05');
  await d.getByLabel('Opravit do').fill('2026-01-20');
  await d.getByLabel('Podlaží').selectOption({ index: 1 });
  await d
    .getByLabel('Přidat fotografie')
    .setInputFiles({ name: 'vada.png', mimeType: 'image/png', buffer: PIXEL });
  await expect(d.locator('form img')).toHaveCount(1);
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-defect1.png` });
  await d.getByRole('button', { name: 'Uložit vadu' }).click();

  const card = d.getByRole('article', { name: 'Prasklá dlaždice' });
  await expect(card).toContainText('Oprava je po termínu');
  await expect(card.locator('img')).toHaveCount(1);
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-defect2.png` });
  const download = page.waitForEvent('download');
  await d.getByRole('button', { name: 'Soupis PDF (1)' }).click();
  expect((await download).suggestedFilename()).toContain('Soupis vad');

  await tab('Přehled');
  await expect(d.getByTestId('overview-defects')).toContainText('k opravě 1');
  await expect(d.getByTestId('overview-next')).toContainText('Prasklá dlaždice');
  await d.getByTestId('overview-defects').getByRole('button').click();

  await card.getByRole('button', { name: 'Opraveno dnes' }).click();
  await expect(card).toHaveCount(0);
  await d.getByRole('button', { name: 'K převzetí' }).click();
  await card.getByRole('button', { name: 'Vrátit k opravě' }).click();
  await d.getByRole('button', { name: 'Všechny' }).click();
  await card.getByRole('button', { name: 'Opraveno dnes' }).click();
  await card.getByRole('button', { name: 'Převzít opravu' }).click();
  await expect(card).toContainText('vyřešeno');
});
