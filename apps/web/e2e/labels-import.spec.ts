import { expect, test } from '@playwright/test';
import { makePdf } from '../../../packages/import/src/pdf/make-pdf';
import { clickMm, drawPolyline, newProject, pickItem, ribbonTab, selectMode } from './helpers';

/** Syntetický výkres elektroinstalace (žádná soukromá data): tři popisky obvodů a šum. */
function electroPdf(): Buffer {
  const content = [
    'BT /F1 8 Tf 100 400 Td (RP/FA01.1) Tj ET',
    'BT /F1 8 Tf 160 400 Td (RP/FA02) Tj ET',
    'BT /F1 8 Tf 220 400 Td (RG/FA11.1) Tj ET',
    'BT /F1 8 Tf 300 400 Td (CYKY-J 3x2,5) Tj ET',
    'BT /F1 8 Tf 700 60 Td (1 : 50) Tj ET',
  ].join('\n');
  return Buffer.from(makePdf({ widthPt: 842, heightPt: 595, content }));
}

test.describe('popisky obvodů z výkresu (M7b)', () => {
  test('spárování s vývody, popisek bez přístroje v Kontrolách, zpět jedním krokem', async ({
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
    await selectMode(page);
    await clickMm(page, 3200, 50);
    await expect(page.getByTestId('panel-board')).toContainText('Rozvaděč RP');
    await page.getByTestId('panel-add-breaker').click();
    await page.getByTestId('panel-add-breaker').click();

    await ribbonTab(page, 'Elektro');
    await page.getByTestId('labels-import-open').click();
    const dialog = page.getByTestId('labels-import-dialog');
    await dialog.getByTestId('labels-import-file').setInputFiles({
      name: 'elektro-1np.pdf',
      mimeType: 'application/pdf',
      buffer: electroPdf(),
    });
    await expect(dialog.getByTestId('labels-import-summary')).toHaveText(
      '3 popisků (RP 2 · RG 1) · spárováno 2, bez přístroje 1',
    );
    await expect(dialog.getByTestId('labels-import-unmatched')).toContainText('RG/FA11.1');
    // výkres není podkladem podlaží → bez polohy a bez připojování
    await expect(dialog.getByTestId('labels-import-nopos')).toBeVisible();
    await expect(dialog.getByTestId('labels-import-connect')).toHaveCount(0);
    await dialog.getByTestId('labels-import-confirm').click();
    await expect(dialog).toHaveCount(0);

    await page.getByTestId('findings-toggle').click();
    const linkFinding = page.locator(
      '[data-testid="finding"][data-rule="LINK.LABEL_WITHOUT_DEVICE"]',
    );
    await expect(linkFinding).toHaveCount(1);
    await expect(linkFinding).toContainText('RG/FA11.1');

    await page.keyboard.press('Control+z');
    await expect(linkFinding).toHaveCount(0);
  });
});
