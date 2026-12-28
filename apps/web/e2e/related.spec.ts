import { type Page, expect, test } from '@playwright/test';
import { clickMm, drawTwoRooms, newProject, pickItem, selectMode, toggleProposal } from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/rel-${name}.png` });
};
const card = (page: Page) => page.getByTestId('properties');
const lux = (page: Page) => page.getByRole('dialog', { name: 'Model osvětlení' });
const roomSelect = (page: Page) => lux(page).getByLabel('Místnost', { exact: true });
const closeLux = (page: Page) =>
  lux(page).getByRole('button', { name: 'Zavřít', exact: true }).click();

const undo = (page: Page) => page.getByRole('button', { name: 'Zpět', exact: true });
const camera = (page: Page) =>
  page
    .getByTestId('editor')
    .evaluate((e) => ['data-scale', 'data-ox', 'data-oy'].map((a) => Number(e.getAttribute(a))));

/** Vlevo Zádveří 2 m, vpravo Obývák 4 m. */
async function house(page: Page) {
  await newProject(page);
  await drawTwoRooms(page);
  await page.getByTestId('guide-rooms').click();
  await selectMode(page);
  for (const [x, name] of [
    [1000, 'Zádveří'],
    [4000, 'Obývák'],
  ] as const) {
    await clickMm(page, x, 2300);
    await card(page).getByLabel('Název').fill(name);
    await page.keyboard.press('Enter');
  }
}

test('světlo v zádveří otevře osvětlení zádveří a po zavření zůstane vybrané', async ({ page }) => {
  await house(page);
  await pickItem(page, 'GEN-SV-STROP');
  await clickMm(page, 1000, 1000);
  await clickMm(page, 4000, 1000);
  await selectMode(page);
  await clickMm(page, 1000, 1000);
  await expect(page.getByTestId('selection-place')).toContainText('Zádveří');
  const before = await camera(page);
  await shot(page, 'odkazy');
  await page.getByTestId('related-lighting').click();
  await expect(roomSelect(page).locator('option:checked')).toContainText('Zádveří');
  // české pořadí místností
  await expect(roomSelect(page).locator('option')).toHaveText([/^Obývák/, /^Zádveří/]);
  await closeLux(page);
  await expect(page.getByTestId('selection-place')).toContainText('Zádveří');
  expect(await camera(page)).toEqual(before);

  // pásek nakreslený v osvětlení: z výkresu zpět do stejné místnosti a na stejný pásek
  await page.getByTestId('related-lighting').click();
  await page.getByText('+ LED pásek', { exact: true }).click();
  const map = page.getByTestId('lux-map');
  await map.click({ position: { x: 60, y: 120 } });
  await map.click({ position: { x: 160, y: 120 } });
  await expect(page.getByLabel('Příkon (W/m)', { exact: true })).toBeVisible();
  await closeLux(page);
  const isStrip = () => card(page).getByRole('heading', { level: 3 }).innerText();
  for (let y = 300; y < 2800; y += 50) {
    await clickMm(page, 500, y);
    if ((await card(page).count()) && /LED/.test(await isStrip())) break;
  }
  await expect(page.getByTestId('selection-place')).toContainText('Zádveří');
  await page.getByTestId('related-lighting').click();
  await expect(roomSelect(page).locator('option:checked')).toContainText('Zádveří');
  // vybraný je pásek, ne první světlo místnosti
  await expect(page.getByLabel('Příkon (W/m)', { exact: true })).toBeVisible();
  await shot(page, 'pasek');
  await closeLux(page);

  // společná stěna nabídne obě místnosti
  await clickMm(page, 2000, 1500);
  await expect(page.getByTestId('related-lighting')).toHaveCount(2);
  await card(page).getByRole('button', { name: 'Osvětlení: Obývák' }).click();
  await expect(roomSelect(page).locator('option:checked')).toContainText('Obývák');
  await closeLux(page);
  await card(page).getByRole('button', { name: 'Osvětlení: Zádveří' }).click();
  await expect(roomSelect(page).locator('option:checked')).toContainText('Zádveří');
});

test('světlo mimo místnost se zeptá, do které patří', async ({ page }) => {
  await house(page);
  await pickItem(page, 'GEN-SV-STROP');
  await clickMm(page, 1000, 3600);
  await selectMode(page);
  await clickMm(page, 1000, 3600);
  await expect(page.getByTestId('selection-place')).toContainText('Mimo místnost');
  await page.getByTestId('related-lighting').click();
  await expect(page.getByTestId('lighting-no-room')).toContainText('mimo místnosti');
  await roomSelect(page).selectOption({ index: 1 });
  await expect(page.getByTestId('lux-map')).toBeVisible();
});

test('ze zásuvky na obvod a kabel a zpět na stejné místo výkresu, projekt beze změny', async ({
  page,
}) => {
  await house(page);
  await pickItem(page, 'GEN-RZV');
  await clickMm(page, 5000, 200);
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 1000, 200);
  await toggleProposal(page);
  await page.getByTestId('proposal-apply').click();
  await selectMode(page);
  await clickMm(page, 1000, 200);

  // jiný výřez, než dá Zobrazit vše
  const box = (await page.getByTestId('editor').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -240);
  const before = await camera(page);
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');

  await page.getByTestId('related-circuit').click();
  await expect(page.locator('[data-testid="circuit-row"][data-shown]')).toHaveCount(1);
  await shot(page, 'obvod');
  await page.getByTestId('back-to-plan').click();
  await expect(card(page).getByTestId('related-circuit')).toBeVisible();
  await expect.poll(() => camera(page)).toEqual(before);
  await expect(page.getByTestId('back-to-plan')).toHaveCount(0);

  await page.getByTestId('related-cables').click();
  await expect(page.locator('[data-testid="cable-row"][data-shown]')).toHaveCount(1);
  // samotná navigace nic neuložila; Zpět v záhlaví vrací projekt a zásuvku tím odebere
  await expect(page.getByTestId('save-state')).toHaveText('Uloženo v prohlížeči');
  await undo(page).click();
  await undo(page).click();
  await page.getByTestId('back-to-plan').click();
  await expect(page.getByText('mezitím v projektu není')).toBeVisible();
  await expect.poll(() => camera(page)).toEqual(before);
});
