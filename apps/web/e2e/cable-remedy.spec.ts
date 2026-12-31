import { readFileSync } from 'node:fs';
import { type Page, expect, test } from '@playwright/test';
import { loadEdc, saveEdc } from '@ed/io';
import { openView } from './helpers';

const SHOT = process.env['SHOT'];

/** Referenční dům s jističi 16 A od návrhu a v teplejším prostředí. */
function house() {
  if (process.env['REMEDY_EDC']) return readFileSync(process.env['REMEDY_EDC']);
  const { project } = loadEdc(
    readFileSync(new URL('../../../fixtures/m4/reference.edc', import.meta.url)),
  );
  for (const d of Object.values(project.panelDevices))
    if (d.kind === 'breaker')
      Object.assign(d, {
        ratedCurrentA: 16,
        poles: 1,
        origin: 'auto',
        review: null,
        confidence: null,
      });
  project.cableSizing = {
    offRouteCircuits: 1,
    powerFactor: 1,
    unknownLoad: 'breaker',
    temperature: { ambientC: 30, PVC: 0.6, XLPE: null },
  };
  return Buffer.from(saveEdc(project));
}

async function open(page: Page) {
  await page.goto('/');
  await expect(page.getByLabel('Název projektu')).toBeEnabled();
  await page
    .getByTestId('open-input')
    .setInputFiles({ name: 'dum.edc', mimeType: 'application/zip', buffer: house() });
  await expect(page.getByLabel('Název projektu')).not.toHaveValue('Nový projekt');
}

test('náprava přetížených kabelů: porovnání, výběr, použití a jeden krok zpět', async ({
  page,
}) => {
  await open(page);
  await openView(page, 'circuits');
  const over = page.locator('[data-testid=sizing-row].warn');
  await expect(over.first()).toBeVisible();
  const before = await over.count();
  await page.getByTestId('remedy-propose').click();
  const panel = page.getByTestId('remedy');
  const rows = panel.getByTestId('remedy-row');
  await expect(rows.first()).toBeVisible();
  // trasy se počítají na pozadí
  await expect(panel).not.toContainText('Počítám nové trasy', { timeout: 30_000 });
  await expect(panel.getByTestId('remedy-result')).toContainText(`dnes ${before}`);
  if (SHOT) {
    await panel.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOT}-remedy.png` });
  }
  await page.getByTestId('remedy-all').selectOption('keep');
  await expect(panel.getByTestId('remedy-result')).toContainText(`po použití ${before}.`);
  await expect(page.getByTestId('remedy-apply')).toHaveAttribute('aria-disabled', 'true');
  await page.getByTestId('remedy-all').selectOption('section');
  await rows.first().getByRole('radio', { name: 'Menší jistič' }).check();
  await expect(panel.getByTestId('remedy-changes').locator('li').first()).toBeAttached();
  const result = await panel.getByTestId('remedy-result').innerText();
  const after = Number(result.match(/po použití (\d+)/)![1]);
  expect(after).toBeLessThan(before);
  await page.getByTestId('remedy-apply').click();
  await expect(panel).toBeHidden();
  await expect(over).toHaveCount(after);
  await page.keyboard.press('Control+z');
  await expect(over).toHaveCount(before);
});
