import { type Locator, type Page, expect } from '@playwright/test';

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

/** Nástroj Stěna a kreslení: zapne se až volbou typu stěny (jinak nástroj stěny jen upravuje). */
export async function startWalls(page: Page): Promise<void> {
  await useTool(page, 'Stěna');
  if ((await page.getByTestId('wall-draw-exit').count()) === 0)
    await page.locator('[data-testid="ribbon-gallery-item"][data-current="true"]').click();
}

export async function drawPolyline(
  page: Page,
  points: [number, number][],
  close: boolean,
): Promise<void> {
  await startWalls(page);
  // první bod Ctrl+klikem: začít jde i na existující stěně (T-styk), obyčejný klik by ji vybral
  const [first, ...rest] = points;
  await ctrlClickMm(page, first![0], first![1]);
  for (const [x, y] of rest) await clickMm(page, x, y);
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

/** Vypne aktivní kreslicí nástroj (opětovným klikem na něj) – pak se vybírá cokoli. */
export async function selectMode(page: Page): Promise<void> {
  const active = page.locator('[role="toolbar"] button[aria-pressed="true"]');
  if ((await active.count()) > 0) await active.first().click();
}

/** Zapne kreslicí nástroj; je-li už zapnutý, nechá ho (opětovný klik by ho vypnul). */
/** Přepne oblast a pohled v horní liště; Zobrazení jen otevře nabídku. */
export async function ribbonTab(page: Page, name: string): Promise<void> {
  const [area, view] = (
    {
      Domů: ['home', 'home-files'],
      Importy: ['home', 'home-import'],
      Exporty: ['home', 'home-export'],
      Nastavení: ['home', 'home-settings'],
      Půdorys: ['plan', 'plan-plan'],
      Elektro: ['wiring', 'plan-electro'],
      Zobrazení: ['plan', 'ribbon-view'],
    } as Record<string, [string, string]>
  )[name]!;
  const button = page.getByTestId(`area-${area}`);
  if ((await button.getAttribute('aria-current')) === null) await button.click();
  const target = page.getByTestId(view);
  const on = view === 'ribbon-view' ? 'aria-expanded' : 'aria-pressed';
  if ((await target.getAttribute(on)) !== 'true') await target.click();
}

/** Přejde do pracovního pohledu přes jeho oblast. */
export async function openView(page: Page, view: string): Promise<void> {
  const area = view === 'plan' ? 'plan' : 'wiring';
  await page.getByTestId(`area-${area}`).click();
  const target = page.getByTestId(view === 'panel' ? 'area-panels' : `view-${view}`);
  if (area !== 'plan') await target.click();
}

/** Otevře okno Připojení MCP z Domů → Nastavení. */
export async function openMcp(page: Page): Promise<void> {
  await ribbonTab(page, 'Nastavení');
  await page.getByTestId('home-mcp').click();
}

/** Stránka Řízení stavby; okno nad Rozpočtem má roli dialog. */
export const sitePage = (page: Page) => page.getByRole('region', { name: 'Řízení stavby' });

/** Otevře Rozpočet v Řízení; vrací stránku. */
export async function openBudget(page: Page) {
  await page.getByTestId('area-site').click();
  await sitePage(page).getByRole('tab', { name: 'Rozpočet' }).click();
  return sitePage(page);
}

/** Zavře Domů návratem na Výkres. */
export const leaveHome = (page: Page) => page.getByTestId('area-plan').click();

const TOOL_TABS: Record<string, string> = {
  Stěna: 'Půdorys',
  Otvor: 'Půdorys',
  Místnost: 'Půdorys',

  Prvek: 'Elektro',
  Trasa: 'Elektro',
  Stoupačka: 'Elektro',
};

/** Otevře/zavře panel návrhu zapojení (tlačítko je na záložce Elektro). */
export async function toggleProposal(page: Page): Promise<void> {
  await ribbonTab(page, 'Elektro');
  const open = await page.getByTestId('proposal-panel').isVisible();
  await page.getByTestId('auto-route-open').click();
  if (!open) await page.getByTestId('include-routes').uncheck();
}

/** Otevře okno Připojit k vybraného prvku (výběr sám ho neotevírá). */
export async function openConnect(page: Page): Promise<void> {
  await page.getByTestId('device-connect').click();
  await expect(page.getByTestId('connect-popover')).toBeVisible();
}

export async function useTool(page: Page, name: string): Promise<void> {
  if (TOOL_TABS[name]) await ribbonTab(page, TOOL_TABS[name]);
  // Stoupačka je v podmenu Trasy
  if (name === 'Stoupačka' && (await page.getByRole('button', { name, exact: true }).count()) === 0)
    await useTool(page, 'Trasa');
  const b = page.locator('[role="toolbar"]').getByRole('button', { name, exact: true });
  if ((await b.getAttribute('aria-pressed')) !== 'true') await b.click();
}

/** Ctrl+klik: v kreslicím nástroji kreslí i přes existující věc (bez Ctrl by ji vybral). */
export async function ctrlClickMm(page: Page, xMm: number, yMm: number): Promise<void> {
  await page.keyboard.down('Control');
  await clickMm(page, xMm, yMm);
  await page.keyboard.up('Control');
}

/**
 * Vloží obrázek jako podklad přes „Importovat půdorys“: v náhledu změří 200 px čáru jako 1 m
 * a zvolí „jen podklad“.
 */
export async function importUnderlay(page: Page, file: string): Promise<void> {
  await ribbonTab(page, 'Importy');
  await page.getByTestId('import-open').click();
  const dialog = page.getByTestId('import-dialog');
  await dialog.getByTestId('import-file').setInputFiles(file);
  await expect(dialog.getByTestId('import-raster-kernel')).not.toHaveValue('');
  const box = (await dialog.getByTestId('import-preview').boundingBox())!;
  await page.mouse.move(box.x + 50, box.y + 50);
  await page.mouse.down();
  await page.mouse.move(box.x + 250, box.y + 50, { steps: 5 });
  await page.mouse.up();
  await dialog.getByTestId('import-measure-mm').fill('1000');
  await dialog.getByTestId('import-measure-apply').click();
  await expect(dialog.getByTestId('import-raster-busy')).toHaveCount(0);
  await dialog.getByTestId('import-apply-underlay').click();
  await expect(dialog).toBeHidden();
}

/** Rozbalí sbalený panel Nastavení podlaží (název, výška, podklad, kalibrace, zarovnání). */
export async function openFloorSettings(page: Page): Promise<void> {
  const head = page.getByTestId('floor-settings-toggle');
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
}

/** Ukáže katalog prvků: ve Stěně, Otvoru a Trase je místo něj katalog nástroje → zapne Prvek. */
export async function showCatalog(page: Page): Promise<void> {
  if ((await page.getByTestId('catalog-panel').count()) === 0) await useTool(page, 'Prvek');
}

/** Najde položku katalogu podle kódu (skupina může být sbalená). */
export async function findItem(page: Page, code: string): Promise<void> {
  await page.getByTestId('catalog-search').fill(code);
}

/** Vybere položku katalogu prvků (zapne nástroj Prvek). */
export async function pickItem(page: Page, code: string): Promise<void> {
  await showCatalog(page);
  await findItem(page, code);
  await page.locator(`[data-testid="catalog-item"][data-code="${code}"]`).click();
  await page.getByTestId('catalog-search').fill('');
}

/** Druh otvoru: s nástrojem Otvor dlaždice v ribbonu, jinak pole ve vlastnostech vybraného otvoru. */
export async function setOpeningKind(page: Page, kind: string): Promise<void> {
  const tile = page.locator(`[data-testid="ribbon-gallery-item"][data-value="${kind}"]`);
  if ((await tile.count()) > 0) {
    await tile.click();
    await expect(tile).toHaveAttribute('aria-pressed', 'true');
  } else {
    await page.getByTestId('properties').getByLabel('Druh otvoru').selectOption(kind);
  }
}

/** Písmo širší než Segoe UI, jaké má aplikace na Linuxu; rozložení se s ním nesmí rozpadnout. */
export async function useWideFont(page: Page) {
  await page.addInitScript(() =>
    addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = '* { font-family: Verdana, "DejaVu Sans", sans-serif !important }';
      document.head.append(style);
    }),
  );
}

/** Vybere výrobek ve společném okně, které otevře tlačítko `button`. */
export async function pickProduct(button: Locator, code: string): Promise<void> {
  const page = button.page();
  await button.click();
  await page.getByTestId('picker-search').fill(code);
  await page.locator(`[data-testid="picker-item"][data-code="${code}"]`).click();
  await page.getByTestId('picker-apply').click();
  await expect(page.getByTestId('product-picker')).toHaveCount(0);
}
