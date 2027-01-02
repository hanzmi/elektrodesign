import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { ribbonTab } from './helpers';

test.use({ serviceWorkers: 'allow' });

test('předání modelu: IFC, GLB a balíček pro Blender bez připojení, s protokolem', async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  // druhá návštěva už běží z uložených souborů, připojení nepotřebuje
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.getByTestId('open-input').setInputFiles({
    name: 'Dum.edc',
    mimeType: 'application/zip',
    buffer: readFileSync('../../fixtures/twin/house.edc'),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('Dům A1');
  await ribbonTab(page, 'Exporty');
  await page.getByTestId('handover-open').click();
  const dialog = page.getByRole('dialog', { name: 'Předat model domu' });
  await dialog.getByTestId('handover-layer-sewage').check();
  if (process.env['SHOTS']) await page.screenshot({ path: '/tmp/shots/handover.png' });
  const save = async (format: string) => {
    await dialog.getByTestId('handover-format').selectOption(format);
    const download = page.waitForEvent('download');
    await dialog.getByTestId('handover-run').click();
    const file = await download;
    return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
  };
  const ifc = await save('ifc');
  expect(ifc.name).toMatch(/\.ifc$/);
  expect(ifc.bytes.toString()).toContain('IFCPIPESEGMENT');
  await context.setOffline(true);
  const glb = await save('glb');
  expect(glb.bytes.subarray(0, 4).toString()).toBe('glTF');
  await expect(dialog.getByTestId('handover-report')).toContainText('není uložený žádný pohled');
  const zip = await save('blender');
  expect(zip.name).toMatch(/\.zip$/);
  expect(zip.bytes.includes('protokol.txt')).toBe(true);
});
