import { type Page, expect, test } from '@playwright/test';
import { AREAS, openHouse } from './areas';
import {
  drawTwoRooms,
  importUnderlay,
  leaveHome,
  newProject,
  openFloorSettings,
  ribbonTab,
} from './helpers';

// Méně časté akce z docs/ux/inventura.md, které jinde žádný test neprojde.
const REFERENCE = '../../fixtures/m4/reference.edc';
const stats = (page: Page) => page.getByTestId('plan-stats');
async function reference(page: Page) {
  await newProject(page);
  await page.getByTestId('open-input').setInputFiles(REFERENCE);
  await expect(page.getByLabel('Název projektu')).toHaveValue('M4');
}

test('záloha se smaže až po potvrzení', async ({ page }) => {
  await newProject(page);
  await drawTwoRooms(page);
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await ribbonTab(page, 'Domů');
  await page.getByTestId('home-item-backup').getByRole('button').click();
  const backups = page.getByTestId('backups');
  await backups.getByRole('button', { name: 'Zálohovat teď' }).click();
  const manual = backups.locator('[data-reason="manual"]');
  await expect(manual).toHaveCount(1);
  const remove = manual.getByRole('button', { name: 'Smazat', exact: true });
  page.once('dialog', (d) => void d.dismiss());
  await remove.click();
  await expect(manual).toHaveCount(1);
  page.once('dialog', (d) => void d.accept());
  await remove.click();
  await expect(manual).toHaveCount(0);
  await leaveHome(page);
  await expect(stats(page)).toContainText('Stěny: 7');
});

test('podlaží jde odebrat a vrátit i s obsahem', async ({ page }) => {
  await reference(page);
  await expect(page.getByTestId('floors')).toContainText('2.NP');
  const before = await stats(page).textContent();
  await openFloorSettings(page);
  await page.getByRole('button', { name: 'Odebrat podlaží' }).click();
  await expect(page.getByTestId('floors')).not.toContainText('1.NP');
  await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(page.getByTestId('floors')).toContainText('1.NP');
  await page.getByTestId('floors').getByText('1.NP').click();
  await expect(stats(page)).toHaveText(before!);
});

test('podklad: průhlednost, skrytí a odebrání', async ({ page }) => {
  await newProject(page);
  await importUnderlay(page, '../../fixtures/rastr/hero-floorplan.png');
  await openFloorSettings(page);
  const settings = page.getByTestId('floor-settings');
  const opacity = settings.getByLabel('Průhlednost');
  await opacity.fill('0.3');
  await expect(opacity).toHaveValue('0.3');
  const visible = settings.getByLabel('Zobrazit podklad');
  await visible.uncheck();
  await expect(visible).not.toBeChecked();
  await settings.getByRole('button', { name: 'Odebrat podklad' }).click();
  await expect(opacity).toHaveCount(0);
  await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(opacity).toHaveValue('0.3');
});

test('postup projektu vede ke každému kroku', async ({ page }) => {
  await reference(page);
  const steps = page.locator('.steps');
  const step = (name: string) => steps.getByRole('button', { name });
  await expect(step('Prvky')).toContainText('11');
  await step('Stěny').click();
  await expect(page.getByRole('button', { name: 'Stěna', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await step('Zkontrolovat projekt').click();
  await expect(page.getByTestId('findings-panel')).toBeVisible();
  await page.keyboard.press('Escape');
  await step('Rozvaděče').click();
  await expect(page.locator('.panel-view')).toBeVisible();
  await page.getByTestId('area-plan').click();
  await step('Navrhnout zapojení').click();
  await expect(page.getByTestId('proposal-panel')).toBeVisible();
});

test('kontroly: mez se zapamatuje, hromadné jištění má náhled a jediný krok zpět', async ({
  page,
}) => {
  await reference(page);
  await page.getByTestId('findings-toggle').click();
  const panel = page.getByTestId('findings-panel');
  await panel.getByText('Meze kontrol pro tuto relaci').click();
  const limit = panel.getByLabel('Obvodů na chránič');
  await limit.fill('3');
  await limit.press('Enter');
  await panel.getByTestId('findings-close').click();
  await page.getByTestId('findings-toggle').click();
  await panel.getByText('Meze kontrol pro tuto relaci').click();
  await expect(limit).toHaveValue('3');

  await panel.getByText('Rychlé úpravy').click();
  await panel.getByText('Hromadné jištění').click();
  const breaker = panel.getByRole('checkbox', { name: /FA1/ });
  await expect(panel.getByRole('button', { name: 'Použít změny' })).toHaveCount(0);
  await breaker.check();
  await panel.getByLabel('Charakteristika').selectOption('C');
  await expect(breaker.locator('..')).toContainText('· ? A');
  await panel.getByRole('button', { name: 'Zkontrolovat jištění' }).click();
  await panel.getByRole('button', { name: 'Použít změny' }).click();
  await expect(breaker.locator('..')).toContainText('C? A');
  await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(breaker.locator('..')).not.toContainText('C? A');
});

test('procházení oblastí nezmění projekt ani historii', async ({ page }) => {
  await openHouse(page);
  const saved = async () => {
    await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
    return page.evaluate(
      () =>
        new Promise<string>((resolve, reject) => {
          const q = indexedDB.open('elektrodesign');
          q.onerror = () => reject(q.error);
          q.onsuccess = () => {
            const g = q.result.transaction('autosave').objectStore('autosave').get('current');
            g.onsuccess = () => {
              q.result.close();
              resolve(JSON.stringify(g.result));
            };
          };
        }),
    );
  };
  const undo = page.getByRole('button', { name: 'Zpět', exact: true });
  const enabled = await undo.first().isEnabled();
  const before = await saved();
  for (const [name, open] of Object.entries(AREAS)) {
    await open(page);
    expect(await saved(), name).toBe(before);
    const window = page.locator('dialog[open]');
    if (name === 'zobrazeni' || (await window.count())) {
      await page.keyboard.press('Escape');
      await expect(window).toHaveCount(0);
    }
  }
  expect(await undo.first().isEnabled()).toBe(enabled);
});
