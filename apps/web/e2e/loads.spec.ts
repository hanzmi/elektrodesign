import { expect, test } from '@playwright/test';
import { openView } from './helpers';
import { readFileSync } from 'node:fs';
import { createUlidGenerator } from '@ed/core';
import { loadEdc, saveEdc } from '@ed/io';

/** Referenční dům: jednofázové jističe, všechny obvody z automatického návrhu na L1. */
function house() {
  const { project } = loadEdc(
    readFileSync(new URL('../../../fixtures/m4/reference.edc', import.meta.url)),
  );
  for (const d of Object.values(project.panelDevices))
    if (d.kind === 'breaker') Object.assign(d, { ratedCurrentA: 16, poles: 1 });
  const ids = createUlidGenerator();
  for (const { id: panelDeviceId, kind } of Object.values(project.panelDevices)) {
    if (kind !== 'breaker') continue;
    const id = ids.next();
    project.circuits[id] = {
      id,
      origin: 'auto',
      locked: false,
      panelDeviceId,
      channel: 1,
      phase: 'L1',
      installedW: 2000,
    };
  }
  return Buffer.from(saveEdc(project));
}

test('bilance: soudobost, hlavní jistič, vyvážení fází a vrácení', async ({ page }) => {
  await page.goto('/');
  // soubor vybraný před dokončením startu by aplikace zahodila
  await expect(page.getByLabel('Název projektu')).toBeEnabled();
  await page
    .getByTestId('open-input')
    .setInputFiles({ name: 'dum.edc', mimeType: 'application/zip', buffer: house() });
  // otevření projektu přepne pohled na výkres, proto počkat
  await expect(page.getByLabel('Název projektu')).not.toHaveValue('Nový projekt');
  await openView(page, 'panel');
  await page.getByTestId('panel-sub-loads').click();
  await expect(page.getByTestId('load-gaps')).toContainText('soudobost');
  const fill = async (id: string, value: string) => {
    await page.getByTestId(id).fill(value);
    await page.getByTestId(id).press('Enter');
  };
  await fill('load-cos', '1');
  for (const g of ['lighting', 'socket', 'fixed', 'blind', 'threePhase'])
    await fill(`load-demand-${g}`, '0,5');
  await expect(page.getByTestId('load-gaps')).toHaveCount(0);
  await fill('load-main-breaker', '6');
  await expect(page.getByTestId('load-main')).toContainText('Návrh 3×');

  const building = page.getByTestId('load-panel').first();
  const before = await building.innerText();
  await page.getByTestId('load-propose').click();
  await expect(page.getByTestId('load-before')).toBeVisible();
  await expect(page.getByTestId('load-after')).toBeVisible();
  if (process.env['ZZ_SHOT'])
    await page.getByTestId('loads').screenshot({ path: process.env['ZZ_SHOT'] });
  await page.getByTestId('load-apply').click();
  await expect.poll(() => building.innerText()).not.toBe(before);
  await page.getByTestId('load-propose').click();
  await expect(page.getByTestId('load-plan-none')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect.poll(() => building.innerText()).toBe(before);
});
