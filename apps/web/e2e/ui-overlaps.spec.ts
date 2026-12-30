import { type Locator, type Page, expect, test } from '@playwright/test';
import { AREAS, SIZES, openHouse } from './areas';
import {
  clickMm,
  drawPolyline,
  newProject,
  pickItem,
  ribbonTab,
  selectMode,
  toggleProposal,
  useTool,
  openView,
  openBudget,
} from './helpers';

/** Místnost 5 × 3 m se zásuvkami u horní stěny, svítidlem uprostřed, spínačem dole a kamerou. */
async function setup(page: Page) {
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
  await useTool(page, 'Místnost');
  await page.getByRole('button', { name: 'Najít všechny místnosti' }).click();
  for (const [code, x, y] of [
    ['GEN-RZV', 4200, 300],
    ['GEN-DR', 400, 300],
    ['GEN-ZAS-1', 1000, 300],
    ['GEN-ZAS-1', 2500, 300],
    ['GEN-KAM', 3400, 300],
    ['GEN-SP-1', 800, 2700],
    ['GEN-SV-STROP', 2500, 1500],
  ] as const) {
    await pickItem(page, code);
    await clickMm(page, x, y);
  }
  await selectMode(page);
}

/** Obdélníky skutečně vykreslených textů na plátně (Konva), bez prázdného okraje boxu. */
async function texts(page: Page) {
  return page.evaluate(() => {
    interface Node {
      text(): string;
      width(): number;
      getTextWidth(): number;
      align(): string;
      rotation(): number;
      getClientRect(o: { skipStroke: boolean }): {
        x: number;
        y: number;
        width: number;
        height: number;
      };
    }
    const K = (
      window as unknown as {
        Konva: { stages: { container(): HTMLElement; find(s: string): Node[] }[] };
      }
    ).Konva;
    const stage = K.stages.find((s) => s.container().closest('[data-testid="editor"]'))!;
    return stage.find('Text').map((n) => {
      const r = n.getClientRect({ skipStroke: true });
      // text zabírá jen část svého boxu; svislý popisek se čte zdola nahoru
      const part = n.getTextWidth() / n.width();
      const free = { left: 0, center: 0.5, right: 1 }[n.align()] ?? 0;
      if (n.rotation() === -90) {
        const height = r.height * part;
        return { text: n.text(), ...r, y: r.y + (r.height - height) * (1 - free), height };
      }
      const width = r.width * part;
      return { text: n.text(), ...r, x: r.x + (r.width - width) * free, width };
    });
  });
}

type Box = { x: number; y: number; width: number; height: number };
const hit = (a: Box, b: Box) =>
  a.x < b.x + b.width - 1 &&
  b.x < a.x + a.width - 1 &&
  a.y < b.y + b.height - 1 &&
  b.y < a.y + a.height - 1;

/** Kontrast textu a pozadí tlačítka podle WCAG. */
const contrast = (button: Locator) =>
  button.evaluate((el) => {
    const lum = (css: string) => {
      const [r, g, b] = css.match(/[\d.]+/g)!.map((v) => {
        const c = Number(v) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const s = getComputedStyle(el);
    const [hi, lo] = [lum(s.color), lum(s.backgroundColor)].sort((a, b) => b - a);
    return (hi! + 0.05) / (lo! + 0.05);
  });

test('zapnuté tlačítko zůstane pod myší čitelné', async ({ page }) => {
  await newProject(page);
  await openView(page, 'topology');
  for (const id of ['view-topology', 'findings-toggle', 'help-toggle']) {
    const button = page.getByTestId(id);
    await button.click();
    await button.hover();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => contrast(button), { message: id }).toBeGreaterThan(4.5);
    if (id !== 'view-topology') await button.click();
  }
});

test('tip nástroje je pod tlačítkem a nástroj bez zkratky nepíše undefined', async ({ page }) => {
  await newProject(page);
  await ribbonTab(page, 'Půdorys');
  const tool = page.locator('[role="toolbar"]').getByRole('button', { name: 'Vybavení' });
  await tool.hover();
  const tip = page.getByRole('tooltip').filter({ hasText: 'Vybavení' });
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText('Vybavení');
  const [a, b] = [(await tool.boundingBox())!, (await tip.boundingBox())!];
  expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
});

test('popisky výkresu, spodní lišta ani pole panelu se nepřekrývají', async ({ page }) => {
  await setup(page);
  await toggleProposal(page);
  await page.getByTestId('proposal-apply').click();
  await ribbonTab(page, 'Zobrazení');
  await page.getByTestId('show-heights').click();
  await page.keyboard.press('Escape');
  await clickMm(page, 1000, 150);

  // dlouhá volba se vejde do panelu
  const select = (await page.getByTestId('device-install-mode').boundingBox())!;
  const panel = (await page.locator('.sidebar.right').boundingBox())!;
  expect(select.x + select.width).toBeLessThanOrEqual(panel.x + panel.width);

  await page.keyboard.press('Escape');
  await useTool(page, 'Stěna');
  await clickMm(page, 1750, 0);
  for (const width of [1280, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    const nudge = (await page.getByTestId('nudge-step').boundingBox())!;
    const status = (await page.getByTestId('plan-stats').boundingBox())!;
    expect(hit(nudge, status), `lišta při šířce ${width}`).toBe(false);
  }
  const all = (await texts(page)).filter((x) => /^(h |RP\/|\d{4}$|Místnost)/.test(x.text));
  expect(all.map((x) => x.text)).toEqual(expect.arrayContaining(['4800', 'h 1200']));
  const pairs = all.flatMap((a, i) =>
    all
      .slice(i + 1)
      .filter((b) => hit(a, b))
      .map((b) => `${a.text} × ${b.text}`),
  );
  expect(pairs).toEqual([]);
});

test('rack: upozornění kabelu jsou jedna položka s vypsanými důvody', async ({ page }) => {
  await setup(page);
  await openView(page, 'rack');
  await page.getByTestId('net-tab-rack').click();
  await page.getByTestId('rack-create').click();
  await page.getByTestId('net-tab-overview').click();
  await page.getByTestId('cabling-propose').click();
  await page.getByTestId('cabling-apply').click();
  await page.getByTestId('net-tab-ports').click();
  const findings = page.getByTestId('rack-port-findings').first();
  await expect(findings.locator('summary')).toHaveText(/^⚠ \d upozornění$/);
  await expect(findings.locator('li').first()).toBeHidden();
  await findings.locator('summary').click();
  await expect(findings).toContainText('Kabel nemá trasu');
});

test('tablet: čelní pohled rozvaděče stojí vedle palety a filtry katalogu se nikde neuříznou', async ({
  page,
}) => {
  await openHouse(page);
  await page.setViewportSize(SIZES.tablet);
  await AREAS['vykres-elektro']!(page);
  const filters = page.locator('.catalog-systems');
  expect(await filters.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  const [bar, box] = [
    await filters.boundingBox(),
    await page.locator('.catalog-tools').boundingBox(),
  ];
  expect(bar!.width).toBeLessThanOrEqual(box!.width);
  await AREAS['rozvadece']!(page);
  await expect(page.locator('.panel-view-main')).toBeInViewport({ ratio: 0.3 });
  const side = await page.locator('.panel-view-side').first().boundingBox();
  const main = await page.locator('.panel-view-main').boundingBox();
  expect(Math.abs(main!.y - side!.y)).toBeLessThan(2);
  expect(main!.x).toBeGreaterThanOrEqual(side!.x + side!.width - 1);
});

test('telefon a zvětšení 200 %: panel nápovědy se vejde na šířku a záhlaví rozpočtu se nerozpadne', async ({
  page,
}) => {
  await openHouse(page);
  for (const size of [SIZES.telefon, SIZES.zvetseni]) {
    await page.setViewportSize(size);
    await AREAS['vykres-elektro']!(page);
    await page.getByTestId('help-toggle').click();
    const help = (await page.getByTestId('help-panel').boundingBox())!;
    expect(help.x).toBeGreaterThanOrEqual(0);
    expect(help.x + help.width).toBeLessThanOrEqual(size.width);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('help-panel')).toHaveCount(0);
    const budget = await openBudget(page);
    const print = budget.getByRole('button', { name: 'Tisk / PDF', exact: true });
    await expect(print).toBeVisible();
    // text tlačítka zůstává na jednom řádku
    expect((await print.boundingBox())!.height).toBeLessThan(40);
    await AREAS['vykres-elektro']!(page);
    await expect(budget).toBeHidden();
  }
});
