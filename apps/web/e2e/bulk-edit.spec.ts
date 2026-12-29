import { type Page, expect, test } from '@playwright/test';
import {
  History,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
} from '@ed/core';
import { addWalls, createAssembly, placeDevice, setDeviceFlags } from '@ed/geometry';
import { saveEdc } from '@ed/io';
import { clickMm, newProject, screen, selectMode } from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env['SHOT']) await page.screenshot({ path: `${process.env['SHOT']}-${name}.png` });
};
const X = (i: number) => 600 + i * 600;
/** 15 zásuvek na stěně: první tři v rámečku, desátá zamčená, výšky 300 a 1100. */
function house(): Project {
  const ids = createSeededIdGenerator(15);
  const h = new History(createProject({ name: 'Zásuvky' }, ids));
  const run = (c: Parameters<History['execute']>[0]) => h.execute(c, { ids, actor: 'user' });
  run(addFloor({ name: '1.NP', clearHeightMm: 2700 }));
  const floorId = h.state.floorOrder[0]!;
  run(
    addWalls({
      floorId,
      points: [
        { x: 0, y: 0 },
        { x: 10000, y: 0 },
      ],
      closed: false,
      thicknessMm: 200,
    }),
  );
  const wallId = Object.values(h.state.walls)[0]!.id;
  const list = Array.from({ length: 15 }, (_, i): Id => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId,
        catalogCode: 'GEN-ZAS-1',
        placement: { kind: 'wall', wallId, offsetMm: X(i), side: 'right' },
        mounting: 'wall',
        heightMm: i % 2 ? 1100 : 300,
        label: `Z${i + 1}`,
      }),
    );
    return id;
  });
  run(createAssembly({ deviceIds: list.slice(0, 3), orientation: 'horizontal', pitchMm: 71 }));
  run(setDeviceFlags({ id: list[9]!, locked: true }));
  return h.state;
}
async function open(page: Page) {
  await newProject(page);
  await page.getByTestId('open-input').setInputFiles({
    name: 'zasuvky.edc',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(saveEdc(house(), { assets: {} })),
  });
  await expect(page.getByLabel('Název projektu')).toHaveValue('Zásuvky');
  await selectMode(page);
}
/** Výběr obdélníkem tažením po prázdné ploše. */
async function selectAll(page: Page) {
  await page.getByTestId('editor').focus();
  await page.keyboard.press('f');
  const a = await screen(page, 100, 1500);
  const b = await screen(page, 9900, -400);
  await page.keyboard.down('Shift');
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  // obdélník vybere, co jde přesunout; rámeček a zamčenou zásuvku přidá tlačítko
  await expect(page.getByTestId('multi')).toContainText('Vybráno prvků: 11');
  await page.getByTestId('bulk-add-skipped').click();
  await expect(page.getByTestId('multi')).toContainText('Vybráno prvků: 15');
}

test('15 zásuvek: náhled, zrušení, vynechání zamčené a jediné Zpět', async ({ page }) => {
  await open(page);
  await selectAll(page);
  await expect(page.getByTestId('bulk-scope')).toContainText('15×');
  await expect(page.getByTestId('bulk-scope')).toContainText('vybrané pozice: 3');
  await expect(page.getByTestId('bulk-mixed')).toContainText('Různé hodnoty');

  const height = page.getByTestId('bulk-height');
  await height.fill('450');
  const preview = page.getByTestId('bulk-preview');
  await expect(preview).toContainText('Změní se prvků: 14.');
  await expect(page.getByTestId('bulk-refused')).toContainText('Prvek je zamčený.');
  await expect(page.getByTestId('bulk-apply')).toHaveAttribute('aria-disabled', 'true');
  await shot(page, 'nahled');
  await page.getByTestId('bulk-cancel').click();
  await expect(preview).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Zpět', exact: true })).toBeDisabled();

  await height.fill('450');
  await page.getByTestId('bulk-omit').click();
  await expect(page.getByTestId('multi')).toContainText('Vybráno prvků: 14');
  await page.getByTestId('bulk-apply').click();
  await expect(preview).toHaveCount(0);
  await expect(height).toHaveValue('450');
  await page.getByRole('button', { name: 'Zpět', exact: true }).click();
  await expect(page.getByTestId('bulk-mixed')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zpět', exact: true })).toBeDisabled();
});

test('zkopírované vlastnosti ukážou náhled a přenesou se jedním krokem', async ({ page }) => {
  await open(page);
  await clickMm(page, X(5), 150);
  await page.getByTestId('socket-load').selectOption('pc');
  await page.getByRole('button', { name: 'Kopírovat vlastnosti' }).click();
  await clickMm(page, X(6), 150);
  await page.keyboard.down('Shift');
  await clickMm(page, X(7), 150);
  await page.keyboard.up('Shift');
  const at = await screen(page, X(7), 150);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Vložit vlastnosti…' }).click();
  await expect(page.getByTestId('bulk-source')).toContainText('Z6');
  await expect(page.getByTestId('bulk-source').getByLabel(/Výrobek/)).not.toBeChecked();
  await expect(page.getByTestId('bulk-preview')).toContainText('Změní se prvků: 2.');
  await shot(page, 'kopie');
  await page.getByTestId('bulk-apply').click();
  await expect(page.getByTestId('bulk-height')).toHaveValue('1100');
  await expect(page.getByTestId('socket-load')).toHaveValue('pc');
  await page.getByTestId('history-open').click();
  await expect(page.getByTestId('history-step').first()).toContainText(
    'Hromadná úprava vlastností',
  );
});
