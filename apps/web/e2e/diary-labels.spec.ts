import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { loadEdc } from '@ed/io';
import { newProject } from './helpers';

test('štítek s QR kódem se stáhne a jeho adresa otevře prvek i záznamy jeho místa', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const file = '../../fixtures/m4/reference.edc';
  await newProject(page);
  await page.getByTestId('open-input').setInputFiles(file);
  await expect(page.getByText(/Stěny: [1-9]/)).toBeVisible();
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await page.getByRole('button', { name: 'Realizace', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Stavební deník' });
  await d.getByRole('tab', { name: 'Štítky' }).click();
  await d.getByRole('combobox', { name: 'Druh prvku' }).selectOption('');
  const pdf = page.waitForEvent('download');
  await d.getByRole('button', { name: /Stáhnout štítky/ }).click();
  const path = (await (await pdf).path())!;
  expect((await readFile(path)).subarray(0, 5).toString()).toBe('%PDF-');
  if (process.env['SHOT']) await (await pdf).saveAs(process.env['SHOT'] + '-labels.pdf');

  const { project } = loadEdc(new Uint8Array(await readFile(file)));
  const device = Object.values(project.devices).find((x) => x.placement.kind === 'wall')!;
  await page.goto('/?prvek=' + device.id);
  await expect(page.getByTestId('device-item')).toBeVisible();
  await expect(page.getByTestId('site-records')).toBeVisible();
  // obnovení stránky už prvek znovu nevybírá
  expect(new URL(page.url()).search).toBe('');
  await page.goto('/?prvek=01KBS35CG14XQZY3X078P24WM5');
  await expect(page.getByText('Prvek ze štítku v této stavbě není')).toBeVisible();
});
