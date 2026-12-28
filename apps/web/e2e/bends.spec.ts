import { type Page, expect, test } from '@playwright/test';
import {
  clickMm,
  drawPolyline,
  newProject,
  pickItem,
  screen,
  selectMode,
  toggleProposal,
  useTool,
} from './helpers';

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
    const stage = K.stages.find((st) => st.container().closest('[data-testid="editor"]'))!;
    const box = stage.container().getBoundingClientRect();
    return stage
      .find((n) => (s.testid ? n.getAttr('data-testid') === s.testid : n.hasName(s.name!)))
      .map((n) => {
        const r = n.getClientRect();
        return { x: box.left + r.x + r.width / 2, y: box.top + r.y + r.height / 2 };
      });
  }, sel);
}

/** Počet uzlů tras na plátně (kreslí je jeden tvar). */
async function routeNodes(page: Page) {
  return page.evaluate(() => {
    type Node = { getAttr(k: string): unknown };
    const K = (
      window as unknown as {
        Konva: {
          stages: Array<{ container(): HTMLElement; find(f: (n: Node) => boolean): Node[] }>;
        };
      }
    ).Konva;
    const stage = K.stages.find((st) => st.container().closest('[data-testid="editor"]'))!;
    const [shape] = stage.find((n) => n.getAttr('data-testid') === 'route-node');
    return Number(shape?.getAttr('data-count') ?? 0);
  });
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
      const stage = K.stages.find((st) => st.container().closest('[data-testid="editor"]'))!;
      const box = stage.container().getBoundingClientRect();
      return stage.getIntersection({ x: x! - box.left, y: y! - box.top })?.name() ?? null;
    },
    [at.x, at.y],
  );
}

/** Bod v poměru t na čáře se jménem `name` (pro chycení úseku mimo kuličku uprostřed). */
async function along(page: Page, name: string, t: number) {
  return page.evaluate(
    ([n, tt]) => {
      type Line = {
        points(): number[];
        getAbsoluteTransform(): { point(p: { x: number; y: number }): { x: number; y: number } };
      };
      const K = (
        window as unknown as {
          Konva: {
            stages: Array<{ container(): HTMLElement; find(sel: string): Line[] }>;
          };
        }
      ).Konva;
      const stage = K.stages.find((st) => st.container().closest('[data-testid="editor"]'))!;
      const box = stage.container().getBoundingClientRect();
      return stage.find(`.${n as string}`).map((l) => {
        const [x1, y1, x2, y2] = l.points() as [number, number, number, number];
        const tr = l.getAbsoluteTransform();
        const a = tr.point({ x: x1, y: y1 });
        const b = tr.point({ x: x2, y: y2 });
        const k = tt as number;
        return { x: box.left + a.x + (b.x - a.x) * k, y: box.top + a.y + (b.y - a.y) * k };
      });
    },
    [name, t] as const,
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
  await selectMode(page);
  await toggleProposal(page);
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
    const bend = (await centers(page, { name: 'cable-bend-point' }))[0]!;
    await page.mouse.click(bend.x, bend.y);
    await page.keyboard.press('Shift+ArrowRight');
    await expect
      .poll(async () => (await centers(page, { name: 'cable-bend-point' }))[0]?.x)
      .toBeGreaterThan(bend.x + 2);
    await page.keyboard.press('Control+z');
    await expect
      .poll(async () => (await centers(page, { name: 'cable-bend-point' }))[0]?.x)
      .toBeCloseTo(bend.x, 1);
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

  test('se zapnutým nástrojem Prvek jde vybrat a zalomit vodič i otevřít Připojit k', async ({
    page,
  }) => {
    await setup(page);
    // položka z katalogu zapne nástroj Prvek (jako po vkládání prvků)
    await pickItem(page, 'GEN-ZAS-1');
    await expect(page.getByRole('button', { name: 'Prvek', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const lines = await centers(page, { testid: 'link-line' });
    await expect.poll(() => hitName(page, lines[0]!)).not.toBeNull();
    await page.mouse.click(lines[0]!.x, lines[0]!.y);
    await expect(page.getByTestId('cable-properties')).toBeVisible();
    const mids = await centers(page, { name: 'cable-bend-mid' });
    await drag(page, mids[0]!, await screen(page, 1500, 2000));
    await expect(page.getByTestId('cable-bends')).toContainText('1 bod zalomení');

    // klik na prvek ho vybere a okno Připojit k je vidět (nástroj zůstává zapnutý)
    await page.keyboard.press('Escape');
    await pickItem(page, 'GEN-ZAS-1');
    await clickMm(page, 600, 150);
    await page.getByTestId('device-connect').click();
    await expect(page.getByTestId('connect-popover')).toBeVisible();
    await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 3');
  });

  test('trasa: kulička uprostřed úseku přidá uzel', async ({ page }) => {
    await setup(page);
    await useTool(page, 'Trasa');
    await clickMm(page, 300, 120);
    await clickMm(page, 3700, 120);
    await page.keyboard.press('Enter');
    await selectMode(page);
    await expect.poll(() => routeNodes(page)).toBe(2);

    // vybraný uzel ukáže kuličky na svých úsecích
    await clickMm(page, 300, 120);
    await expect(page.getByTestId('route-properties')).toBeVisible();
    const mids = await centers(page, { name: 'route-bend-mid' });
    expect(mids).toHaveLength(1);
    await drag(page, mids[0]!, await screen(page, 2000, 1500));
    await expect.poll(() => routeNodes(page)).toBe(3);
    await page.keyboard.press('Control+z');
    await expect.poll(() => routeNodes(page)).toBe(2);
  });

  test('vodič: posun celého úseku kolmo a magnet na pravý úhel', async ({ page }) => {
    await setup(page);
    const lines = await centers(page, { testid: 'link-line' });
    await expect.poll(() => hitName(page, lines[0]!)).not.toBeNull();
    await page.mouse.click(lines[0]!.x, lines[0]!.y);
    await expect(page.getByTestId('cable-properties')).toBeVisible();

    // přímý vodič: tažení úseku mimo kuličku udělá „schod“ se dvěma ohyby
    const seg = (await along(page, 'cable-bend-segment', 0.25))[0]!;
    await drag(page, seg, { x: seg.x + 40, y: seg.y + 150 });
    await expect(page.getByTestId('cable-bends')).toContainText('2 body zalomení');
    await expect(page.getByTestId('cable-length-power')).toContainText('volně');
    await expect
      .poll(async () => (await centers(page, { name: 'cable-bend-segment' })).length)
      .toBe(3);

    // prostřední úsek jde dál posouvat; ohyby zůstanou dva
    const before = await centers(page, { name: 'cable-bend-point' });
    const mid = (await along(page, 'cable-bend-segment', 0.25))[1]!;
    await drag(page, mid, { x: mid.x, y: mid.y + 60 });
    await expect
      .poll(async () => (await centers(page, { name: 'cable-bend-point' }))[0]!.y)
      .toBeCloseTo(before[0]!.y + 60, -1);
    await expect(page.getByTestId('cable-bends')).toContainText('2 body zalomení');

    // magnet: bod táhnutý kousek vedle svislice se na ni srovná; s Altem ne
    const p0 = (await centers(page, { name: 'cable-bend-point' }))[0]!;
    await drag(page, p0, { x: p0.x + 4, y: p0.y + 50 });
    await expect
      .poll(async () => (await centers(page, { name: 'cable-bend-point' }))[0]!.y)
      .toBeCloseTo(p0.y + 50, -1);
    expect((await centers(page, { name: 'cable-bend-point' }))[0]!.x).toBeCloseTo(p0.x, 0);
    const p1 = (await centers(page, { name: 'cable-bend-point' }))[0]!;
    await page.keyboard.down('Alt');
    await drag(page, p1, { x: p1.x + 4, y: p1.y + 50 });
    await page.keyboard.up('Alt');
    await expect
      .poll(async () => (await centers(page, { name: 'cable-bend-point' }))[0]!.x)
      .not.toBeCloseTo(p1.x, 0);
  });
});

test('smazaná trasa nenechá v půdorysu koncové body', async ({ page }) => {
  await newProject(page);
  await useTool(page, 'Trasa');
  await clickMm(page, 500, 1000);
  await clickMm(page, 3000, 1000);
  await page.keyboard.press('Enter');
  await expect.poll(() => routeNodes(page)).toBe(2);
  // v nástroji Trasa vybrat úsek a smazat klávesou
  await clickMm(page, 1700, 1000);
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('plan-stats')).toContainText('Trasy: 0');
  await expect.poll(() => routeNodes(page)).toBe(0);
});

/** Poloměr kuliček na plátně v px obrazovky. */
async function radii(page: Page, name: string) {
  return page.evaluate((n) => {
    type Circle = { radius(): number; getAbsoluteScale(): { x: number } };
    const K = (
      window as unknown as {
        Konva: { stages: Array<{ container(): HTMLElement; find(sel: string): Circle[] }> };
      }
    ).Konva;
    const stage = K.stages.find((st) => st.container().closest('[data-testid="editor"]'))!;
    return stage.find(`.${n}`).map((c) => c.radius() * c.getAbsoluteScale().x);
  }, name);
}

test('kuličky vodiče mají při každém přiblížení velikost podle px, ne podle hrubší meze', async ({
  page,
}) => {
  await setup(page);
  const line = (await centers(page, { testid: 'link-line' }))[0]!;
  await expect.poll(() => hitName(page, line)).not.toBeNull();
  await page.mouse.click(line.x, line.y);
  await expect(page.getByTestId('cable-properties')).toBeVisible();
  const editor = page.getByTestId('editor');
  const scale = async () => Number(await editor.getAttribute('data-scale'));
  await page.mouse.move(line.x, line.y);
  for (let step = 0; step < 12 && (await scale()) < 0.5; step++) {
    const before = await scale();
    await page.mouse.wheel(0, -200);
    await expect.poll(scale).toBeGreaterThan(before);
  }
  const k = await scale();
  expect(k).toBeGreaterThanOrEqual(0.5);
  // kulička uprostřed = 0,75 × max(6 px, 21,6 mm)
  await expect
    .poll(async () => (await radii(page, 'cable-bend-mid'))[0])
    .toBeCloseTo(0.75 * Math.max(6, 21.6 * k), 1);
});

test('uzel trasy: tažení ho posune, zpět ho vrátí', async ({ page }) => {
  await newProject(page);
  await useTool(page, 'Trasa');
  await clickMm(page, 500, 1000);
  await clickMm(page, 3000, 1000);
  await page.keyboard.press('Enter');
  await selectMode(page);
  await expect.poll(() => routeNodes(page)).toBe(2);

  const from = await screen(page, 500, 1000);
  const to = await screen(page, 500, 2000);
  await expect.poll(() => hitName(page, from)).not.toBeNull();
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 5, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await clickMm(page, 500, 2000);
  await expect(page.getByTestId('route-position')).toHaveText('x 500 mm, y 2000 mm');
  await expect.poll(() => routeNodes(page)).toBe(2);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('route-position')).toHaveText('x 500 mm, y 1000 mm');
});
