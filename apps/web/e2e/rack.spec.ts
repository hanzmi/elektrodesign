import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, pickItem, selectMode, useTool } from './helpers';

test('datový rozvaděč a kabeláž do hvězdy (v2 S2)', async ({ page }) => {
  await newProject(page);
  await drawPolyline(
    page,
    [
      [0, 0],
      [5000, 0],
      [5000, 3000],
      [0, 3000],
    ],
    true,
  );
  await pickItem(page, 'GEN-DR');
  await clickMm(page, 400, 300);
  await pickItem(page, 'GEN-DZ-2');
  await clickMm(page, 2000, 300);
  await pickItem(page, 'GEN-KAM');
  await clickMm(page, 3200, 300);
  await pickItem(page, 'GEN-TV');
  await clickMm(page, 4300, 300);
  await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 4');
  // trasa pod stropem po horní stěně
  await useTool(page, 'Trasa');
  await page.getByTestId('route-tool-height').fill('2300');
  await page.getByTestId('route-tool-height').press('Enter');
  await clickMm(page, 200, 120);
  await clickMm(page, 4800, 120);
  await page.keyboard.press('Enter');
  await selectMode(page);

  // pohled Rack: založit rack nad prvkem DR, zvolit typy kabelů
  await page.getByTestId('view-rack').click();
  await page.getByTestId('rack-create').click();
  await expect(page.getByTestId('rack-card')).toContainText('DR1 · 12 U');
  await page.getByTestId('rack-data-cable').fill('U/UTP Cat6');
  await page.getByTestId('rack-data-cable').press('Enter');
  await page.getByTestId('rack-coax-cable').fill('koax 75 Ω');
  await page.getByTestId('rack-coax-cable').press('Enter');

  // návrh: patch panel, rozbočovač TV a PoE switch; 3 datové porty a 1 koax
  await page.getByTestId('cabling-propose').click();
  await expect(page.getByTestId('cabling-changes')).toContainText('patch panel, 24 portů');
  await page.getByTestId('cabling-apply').click();
  await expect(page.getByTestId('rack-device')).toHaveCount(3);
  await expect(page.locator('[data-testid="rack-device"][data-kind="switch"]')).toHaveCount(1);
  await expect(page.getByTestId('rack-port-row')).toHaveCount(4);
  await expect(page.getByTestId('rack-ports').first()).toContainText('zásuvka 2');
  // PoE: kamera bez příkonu a switch bez rozpočtu → nelze ověřit
  await expect(page.getByTestId('rack-poe-state')).toContainText('nelze ověřit');
  // opakovaný návrh nic nemění
  await page.getByTestId('cabling-propose').click();
  await expect(page.getByTestId('cabling-nothing')).toBeVisible();

  // ruční přesun portu se zamkne
  await page.getByTestId('rack-port-select').first().selectOption('10');
  await expect(page.getByTestId('rack-port-row').filter({ hasText: 'ručně' })).toHaveCount(1);

  // tabulka kabelů: slaboproud s ID podle portu, společná trasa bez oddělení = nález
  await page.getByTestId('view-cables').click();
  await expect(page.getByTestId('cable-row')).toHaveCount(4);
  await expect(page.getByTestId('cables-table')).toContainText('DR1/P1.');
  await expect(page.getByTestId('cables-table')).toContainText('U/UTP Cat6');
});
