import { expect, test } from '@playwright/test';
import { makePanelPdf } from '../../../packages/import/src/panel/make-panel-pdf';
import { clickMm, drawPolyline, newProject, pickItem, selectMode } from './helpers';

/** Syntetický výkres rozvaděče RX (žádná soukromá data). */
const pdf = () => ({
  name: 'rozvadec-rx.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from(makePanelPdf()),
});

test.describe('import rozvaděče z výkresu (M7a)', () => {
  test('náhled rozpoznaného, import jako návrh ke kontrole, zpět jedním krokem a přijetí', async ({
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
    await page.getByTestId('panel-open-view').click();

    await page.getByTestId('panel-import-open').click();
    const dialog = page.getByTestId('panel-import-dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByTestId('panel-import-file').setInputFiles(pdf());
    await expect(dialog.getByTestId('panel-import-summary')).toHaveText(
      'Výkres: rozvaděč RX · 5 vývodů · 1 chráničů',
    );
    // výkres je pro RX, projekt má jen RP
    await expect(dialog.getByTestId('panel-import-mismatch')).toContainText('RX');
    await expect(dialog.getByTestId('panel-import-enclosure')).toContainText('Hager VU24NE');
    const rows = dialog.getByTestId('panel-import-row');
    await expect(rows).toHaveCount(8);
    await expect(dialog.locator('[data-testid="panel-import-row"][data-status="new"]')).toHaveCount(
      8,
    );
    await expect(rows.filter({ hasText: 'FA1' })).toContainText('CYKY-J 5x4');
    await expect(rows.filter({ hasText: 'FA2' })).toContainText('FI01');

    await dialog.getByTestId('panel-import-confirm').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId('panel-review')).toContainText('Ke kontrole z importu: 8');
    const devices = page.getByTestId('panel-front-device');
    await expect(devices).toHaveCount(8);
    await expect(
      page.locator('[data-testid="panel-front-device"][data-review="pending"]'),
    ).toHaveCount(8);

    // jeden krok zpět vrátí celý import
    await page.keyboard.press('Control+z');
    await expect(devices).toHaveCount(0);
    await expect(page.getByTestId('panel-review')).toHaveCount(0);
    await page.keyboard.press('Control+y');
    await expect(devices).toHaveCount(8);

    // opakovaný import navržené přístroje jen aktualizuje
    await page.getByTestId('panel-import-open').click();
    await dialog.getByTestId('panel-import-file').setInputFiles(pdf());
    await expect(
      dialog.locator('[data-testid="panel-import-row"][data-status="update"]'),
    ).toHaveCount(8);
    await dialog.getByRole('button', { name: 'Zrušit' }).click();

    // detail importovaného přístroje: údaje z výkresu a přijetí
    await page.locator('[data-testid="panel-front-device"][data-label="FA1"]').click();
    const detail = page.getByTestId('panel-view-device');
    await expect(detail.getByTestId('pd-feeder-cable')).toHaveValue('CYKY-J 5x4');
    await expect(detail.getByTestId('pd-review')).toContainText('vývod 1 z výkresu');
    await detail.getByTestId('pd-review-accept').click();
    await expect(detail.getByTestId('pd-review')).toHaveCount(0);
    await expect(page.getByTestId('panel-review')).toContainText('Ke kontrole z importu: 7');
    await page.getByTestId('panel-review-accept-all').click();
    await expect(page.getByTestId('panel-review')).toHaveCount(0);
  });
});
