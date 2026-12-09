import { type Page, expect, test } from '@playwright/test';
import { clickMm, drawPolyline, newProject, screen } from './helpers';

const pickItem = (page: Page, code: string) =>
  page.locator(`[data-testid="catalog-item"][data-code="${code}"]`).click();

/** Středy tvarů na plátně (podle data-testid nebo jména Konva) v souřadnicích stránky. */
async function centers(page: Page, sel: { testid?: string; name?: string }) {
  return page.evaluate((s) => {
    type Node = {
      getAttr(k: string): unknown;
      hasName(n: string): boolean;
      getClientRect(): { x: number; y: number; width: number; height: number };
    };
    const K = (
      window as unknown as {
        Konva: {
          stages: Array<{
            container(): HTMLElement;
            find(f: (n: Node) => boolean): Node[];
          }>;
        };
      }
    ).Konva;
    const stage = K.stages[0]!;
    const box = stage.container().getBoundingClientRect();
    return stage
      .find((n) => (s.testid ? n.getAttr('data-testid') === s.testid : n.hasName(s.name!)))
      .map((n) => {
        const r = n.getClientRect();
        return { x: box.left + r.x + r.width / 2, y: box.top + r.y + r.height / 2 };
      });
  }, sel);
}

/** Jméno tvaru, který na plátně zasáhne klik v bodě (plátno zásahů se překresluje se zpožděním). */
async function hitName(page: Page, at: { x: number; y: number }) {
  return page.evaluate(
    ([x, y]) => {
      const K = (
        window as unknown as {
          Konva: {
            stages: Array<{
              container(): HTMLElement;
              getIntersection(p: { x: number; y: number }): { name(): string } | null;
            }>;
          };
        }
      ).Konva;
      const stage = K.stages[0]!;
      const box = stage.container().getBoundingClientRect();
      return stage.getIntersection({ x: x! - box.left, y: y! - box.top })?.name() ?? null;
    },
    [at.x, at.y],
  );
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await expect.poll(() => hitName(page, from)).toMatch(/-bend-/);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 5, from.y + 5, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

/** Místnost 4 × 3 m: rozvaděč a dvě zásuvky na horní stěně, zapojené návrhem. */
async function setup(page: Page) {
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
  await pickItem(page, 'GEN-ZAS-1');
  await clickMm(page, 600, 300);
  await clickMm(page, 1600, 300);
  await page.getByRole('button', { name: 'Výběr' }).click();
  await page.getByTestId('proposal-open').click();
  await page.getByTestId('proposal-apply').click();
}

test.describe('zalamování vodičů a tras kuličkami (M4b)', () => {
  test('vodič: výběr kliknutím, kulička uprostřed zalomí, dvojklik bod odebere', async ({
    page,
  }) => {
    await setup(page);
    const lines = await centers(page, { testid: 'link-line' });
    expect(lines).toHaveLength(2);
    await page.mouse.click(lines[0]!.x, lines[0]!.y);
    await expect(page.getByTestId('cable-properties')).toBeVisible();
    await expect(page.getByTestId('cable-length-power')).toContainText('bez trasy');

    // kulička uprostřed úseku → nový bod zalomení, vodič je volný s délkou
    const mids = await centers(page, { name: 'cable-bend-mid' });
    expect(mids).toHaveLength(1);
    await drag(page, mids[0]!, await screen(page, 1500, 2000));
    await expect(page.getByTestId('cable-bends')).toContainText('1 bod zalomení');
    await expect(page.getByTestId('cable-length-power')).toContainText('volně');
    await expect(page.getByTestId('cable-length-power')).toContainText('Délka');
    // dva úseky = dvě nové kuličky, bod jde dělit dál
    await expect.poll(async () => (await centers(page, { name: 'cable-bend-mid' })).length).toBe(2);
    const next = (await centers(page, { name: 'cable-bend-mid' }))[0]!;
    await drag(page, next, await screen(page, 800, 1500));
    await expect(page.getByTestId('cable-bends')).toContainText('2 body zalomení');

    // dvojklik na bod ho odebere; zpět vrátí krok
    const pts = await centers(page, { name: 'cable-bend-point' });
    expect(pts).toHaveLength(2);
    await expect.poll(() => hitName(page, pts[0]!)).toBe('cable-bend-point');
    await page.mouse.dblclick(pts[0]!.x, pts[0]!.y);
    await expect(page.getByTestId('cable-bends')).toContainText('1 bod zalomení');
    await page.keyboard.press('Control+z');
    await expect(page.getByTestId('cable-bends')).toContainText('2 body zalomení');

    // narovnat a vrátit na trasy
    await page.getByTestId('cable-bends-clear').click();
    await expect(page.getByTestId('cable-bends')).toHaveCount(0);
    await page.getByTestId('cable-to-routes').click();
    await expect(page.getByTestId('cable-length-power')).toContainText('bez trasy');
  });

  test('trasa: kulička uprostřed úseku přidá uzel', async ({ page }) => {
    await setup(page);
    await page.getByRole('button', { name: 'Trasa' }).click();
    await clickMm(page, 300, 120);
    await clickMm(page, 3700, 120);
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Výběr' }).click();
    await expect.poll(async () => (await centers(page, { testid: 'route-node' })).length).toBe(2);

    // vybraný uzel ukáže kuličky na svých úsecích
    await clickMm(page, 300, 120);
    await expect(page.getByTestId('route-properties')).toBeVisible();
    const mids = await centers(page, { name: 'route-bend-mid' });
    expect(mids).toHaveLength(1);
    await drag(page, mids[0]!, await screen(page, 2000, 1500));
    await expect.poll(async () => (await centers(page, { testid: 'route-node' })).length).toBe(3);
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await centers(page, { testid: 'route-node' })).length).toBe(2);
  });
});
