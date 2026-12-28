import { expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  newProject,
  pickItem,
  selectMode,
  toggleProposal,
  openView,
} from './helpers';

test('zásuvky sloučené v rámečku se připojí jednou a jsou propojené mezi sebou', async ({
  page,
}) => {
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
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 3200, 300);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 300);
  await clickMm(page, 1500, 300);
  await selectMode(page);
  await clickMm(page, 1000, 200);
  await page.keyboard.down('Shift');
  await clickMm(page, 1500, 200);
  await page.keyboard.up('Shift');
  await page.getByTestId('frame-horizontal').click();
  await expect(page.getByTestId('properties')).toContainText('Prvků v rámečku: 2');

  await page.getByRole('button', { name: 'Rozpočet', exact: true }).click();
  const budget = page.getByRole('dialog', { name: 'Materiál a rozpočet' });
  for (const name of [
    'Montáž – Zásuvka 230 V',
    'Vrtání otvoru pro krabici ve zdivu',
    'Osazení instalační krabice',
  ]) {
    const price = page.getByRole('textbox', { name });
    await expect(budget.getByRole('row').filter({ has: price })).toContainText('2 ks');
  }
  await budget.getByText('Zavřít').click();
  // návrh zapojení připojí rámeček jednou
  await toggleProposal(page);
  await page.getByTestId('proposal-apply').click();
  await openView(page, 'cables');
  await expect(page.getByTestId('cable-row')).toHaveCount(1);
  await openView(page, 'plan');

  // jedna ze zásuvek je propojená v rámečku s druhou a připojení platí pro celý rámeček
  const bridged = page.getByTestId('link-status-bridged');
  await clickMm(page, 1215, 150);
  if (!(await bridged.isVisible())) await clickMm(page, 1285, 150);
  await expect(bridged).toContainText('Rámeček se připojuje jednou');
  await expect(page.getByTestId('link-status')).toContainText('FA');

  // jedním krokem zpět zmizí návrh, dalším rámeček i propojení
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(page.getByText('Prvků v rámečku')).toHaveCount(0);
});
