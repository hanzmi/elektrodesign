import { expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, pickItem, setOpeningKind, useTool } from './helpers';

test('EZS: ústředna, návrh zapojení, zóny a tamper', async ({ page }) => {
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
  for (const [code, x] of [
    ['GEN-EZS-UST', 400],
    ['GEN-EZS-PIR', 1500],
    ['GEN-EZS-PIR', 2600],
    ['GEN-EZS-KL', 3800],
  ] as const) {
    await pickItem(page, code);
    await clickMm(page, x, 300);
  }
  await page.getByTestId('view-alarm').click();
  await page.getByTestId('alarm-create').click();
  const inputs = page.getByTestId('alarm-inputs');
  await inputs.fill('1');
  await inputs.press('Enter');
  await page.getByTestId('alarm-propose').click();
  await expect(page.getByTestId('alarm-unlinked')).toContainText(
    'Bez volného vstupu zůstalo prvků: 1',
  );
  await page.getByTestId('alarm-apply').click();
  await expect(page.getByTestId('alarm-link')).toHaveCount(2);
  await expect(page.getByTestId('alarm-unlinked-device')).toHaveCount(1);

  await inputs.fill('8');
  await inputs.press('Enter');
  await page.getByTestId('alarm-unlinked-device').getByRole('button').click();
  await expect(page.getByTestId('alarm-link')).toHaveCount(3);
  await expect(page.getByTestId('alarm-zone')).toHaveCount(2);

  const tamper = page.getByTestId('alarm-link-tamper').first();
  await expect(page.getByTestId('alarm-link-state').first()).toHaveText('tamper není zapojený');
  await tamper.selectOption('separate');
  await expect(page.getByTestId('alarm-link-state').first()).toHaveText('v pořádku');

  await page.getByTestId('alarm-add-partition').click();
  const zone = page.getByTestId('alarm-zone').first();
  await expect(zone.getByTestId('alarm-zone-state')).toHaveText('zóna není v podsystému');
  await zone.getByLabel('Podsystém 1').check();
  await zone.getByTestId('alarm-zone-type').selectOption('delayed');
  await zone.getByTestId('alarm-zone-knx').fill('1/2/3');
  await zone.getByTestId('alarm-zone-knx').press('Enter');
  await expect(zone.getByTestId('alarm-zone-state')).toHaveText('adresa KNX v projektu není');

  const fill = async (id: string, value: string) => {
    await page.getByTestId(id).first().fill(value);
    await page.getByTestId(id).first().press('Enter');
  };
  const battery = page.getByTestId('alarm-check-battery');
  await expect(battery).toHaveAttribute('data-status', 'unknown');
  for (const i of [0, 1, 2]) {
    await page.getByTestId('alarm-link-standbyMa').nth(i).fill('10');
    await page.getByTestId('alarm-link-standbyMa').nth(i).press('Enter');
  }
  await fill('alarm-standbyMa', '90');
  await fill('alarm-batteryAh', '2.6');
  await fill('alarm-backup_h', '12');
  await fill('alarm-usablePct', '80');
  await expect(battery).toHaveAttribute('data-status', 'ok');
  await expect(battery).toContainText('120 mA po dobu 12 h potřebuje 1,44 Ah');
  await fill('alarm-backupHours', '24');
  await expect(battery).toHaveAttribute('data-status', 'over');

  await page.getByTestId('view-cables').click();
  await expect(page.getByTestId('cables-view')).toContainText('EZS1.01');
});

test('EZS: okno bez čidla', async ({ page }) => {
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
  await useTool(page, 'Otvor');
  await setOpeningKind(page, 'window');
  await clickMm(page, 2500, 0);
  await pickItem(page, 'GEN-EZS-UST');
  await clickMm(page, 400, 300);
  await page.getByTestId('view-alarm').click();
  await page.getByTestId('alarm-create').click();
  await expect(page.getByTestId('alarm-opening')).toContainText('bez čidla');
  await page.getByTestId('view-plan').click();
  await pickItem(page, 'GEN-EZS-MK');
  await clickMm(page, 2500, 0);
  await page.getByTestId('view-alarm').click();
  await expect(page.getByTestId('alarm-opening')).toContainText('kontakt není zapojený');
  await page.getByTestId('alarm-inputs').fill('8');
  await page.getByTestId('alarm-inputs').press('Enter');
  await page.getByTestId('alarm-unlinked-device').getByRole('button').click();
  await expect(page.getByTestId('alarm-openings-summary')).toHaveText(
    'Zapojený kontakt má 1 z 1 otvorů.',
  );
});
