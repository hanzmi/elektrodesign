import { type Page, expect } from '@playwright/test';

/** Převod mm podlaží na souřadnice stránky podle aktuálního pohledu editoru. */
export async function screen(
  page: Page,
  xMm: number,
  yMm: number,
): Promise<{ x: number; y: number }> {
  const editor = page.getByTestId('editor');
  const box = (await editor.boundingBox())!;
  const scale = Number(await editor.getAttribute('data-scale'));
  const ox = Number(await editor.getAttribute('data-ox'));
  const oy = Number(await editor.getAttribute('data-oy'));
  return { x: box.x + ox + xMm * scale, y: box.y + oy + yMm * scale };
}

export async function clickMm(page: Page, xMm: number, yMm: number): Promise<void> {
  const p = await screen(page, xMm, yMm);
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
}

export async function drawPolyline(
  page: Page,
  points: [number, number][],
  close: boolean,
): Promise<void> {
  await page.getByRole('button', { name: 'Stěna', exact: true }).click();
  for (const [x, y] of points) await clickMm(page, x, y);
  if (close) await clickMm(page, points[0]![0], points[0]![1]);
  else await page.keyboard.press('Enter');
}

/** Obdélník 6 × 3 m s příčkou ve 2 m → 7 stěn (T-styky rozdělí obvodové stěny). */
export async function drawTwoRooms(page: Page): Promise<void> {
  await drawPolyline(
    page,
    [
      [0, 0],
      [6000, 0],
      [6000, 3000],
      [0, 3000],
    ],
    true,
  );
  await drawPolyline(
    page,
    [
      [2000, 0],
      [2000, 3000],
    ],
    false,
  );
  await expect(page.getByTestId('plan-stats')).toContainText('Stěny: 7');
}

export async function newProject(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('plan-stats')).toBeVisible();
}
