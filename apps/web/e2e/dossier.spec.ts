import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { ribbonTab } from './helpers';

test('dokumentace pro elektrikáře: jedno PDF s titulní stranou, tabulkou kabelů a soupisem', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByLabel('Název projektu')).toBeEnabled();
  await page.getByTestId('open-input').setInputFiles({
    name: 'dum.edc',
    mimeType: 'application/zip',
    buffer: readFileSync(new URL('../../../fixtures/m4/reference.edc', import.meta.url)),
  });
  await expect(page.getByLabel('Název projektu')).not.toHaveValue('Nový projekt');
  await ribbonTab(page, 'Exporty');
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-dossier').click(),
  ]);
  expect(file.suggestedFilename()).toMatch(/^Dokumentace .*\.pdf$/);
  const data = readFileSync(await file.path());
  if (process.env['SHOT']) await file.saveAs(`${process.env['SHOT']}-dossier.pdf`);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({ data: new Uint8Array(data) }).promise;
  const text = (await (await pdf.getPage(1)).getTextContent()).items
    .map((i) => ('str' in i ? i.str : ''))
    .join(' ');
  for (const part of ['Obsah', 'Výkresy podlaží', 'Kabelová tabulka', 'Soupis materiálu'])
    expect(text).toContain(part);
});
