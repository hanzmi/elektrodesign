import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import type { Id } from '@ed/core';
import { loadEdc, saveEdc } from '@ed/io';
import { clickMm, newProject, selectMode } from './helpers';

test('společný výkaz: zdivo, cesta z výkresu a zpět, shoda místností s tiskem', async ({
  page,
}) => {
  const { project } = loadEdc(readFileSync('../../fixtures/m4/reference.edc'));
  const wall = Object.values(project.walls).find((w) => {
    const a = project.wallNodes[w.startNode]!,
      b = project.wallNodes[w.endNode]!;
    return w.floorId === project.floorOrder[0] && a.x === 6000 && b.x === 6000;
  })!;
  const masonry = {
    name: 'Zkušební',
    length: 500,
    height: 250,
    depth: 200,
    bed: 0,
    joint: 0,
    shift: 250,
    left: 0,
    right: 0,
    base: 0,
    top: 0,
    reverse: false,
  };
  await newProject(page);
  await page.getByTestId('open-input').setInputFiles({
    name: 'Test.edc',
    mimeType: 'application/zip',
    buffer: Buffer.from(
      saveEdc({
        ...project,
        walls: { ...project.walls, [wall.id as Id]: { ...wall, masonry } },
      }),
    ),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('M4');
  await selectMode(page);
  await clickMm(page, 6000, 2050);
  await page.getByTestId('entity-budget').click();
  const dialog = page.getByRole('dialog', { name: 'Materiál a rozpočet' });
  const blocks = dialog.getByRole('row').filter({ hasText: 'Tvárnice Zkušební' });
  await expect(blocks).toBeVisible();
  await expect(dialog.getByText('Překlad · ')).toHaveCount(2);
  await expect(dialog.getByRole('row').filter({ hasText: 'GEN-' })).toHaveCount(0);
  const price = blocks.getByRole('textbox');
  await price.fill('50');
  await price.press('Enter');
  const quantity = parseInt(await blocks.locator('td').nth(1).innerText(), 10);
  expect(quantity).toBeGreaterThan(20);

  await dialog.getByRole('combobox').selectOption('all');
  await expect(dialog.getByRole('row').filter({ hasText: 'USW-16-PoE' })).toContainText('1 ks');
  await expect(dialog.getByTestId('bom-issue').first()).toContainText('bez kladečského plánu');
  const check = dialog.getByTestId('bom-check');
  await expect(check).toContainText('Množství všech položek souhlasí.');
  await check.locator('summary').click();
  const total = await check.getByRole('row').filter({ hasText: 'Celkem podle' }).innerText();
  const sum = (await dialog.locator('.budget-total strong').innerText()).split(' · ')[1]!;
  expect(total).toContain(sum);
  if (process.env['SHOT'])
    await page.screenshot({ path: `${process.env['SHOT']}-unified-bom.png` });
  await page.emulateMedia({ media: 'print' });
  const paper = page.locator('.budget-paper');
  await expect(paper).toContainText('Tvárnice Zkušební');
  await expect(paper.locator('footer')).toContainText(sum);
  await expect(paper.getByRole('row').filter({ hasText: 'Celkem podle' })).toContainText(sum);
  await page.emulateMedia({ media: 'screen' });

  await blocks.getByText('Najít ve výkresu').click();
  await blocks.getByText('Ukázat v půdorysu').click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByTestId('wall-detail-open')).toBeVisible();
});
