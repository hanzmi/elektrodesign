import { type Page, expect, test } from '@playwright/test';
import { ribbonTab } from './helpers';

/**
 * Viditelný text s nižším kontrastem k podkladu než 4,5 : 1 (velký 3 : 1), WCAG 2.2 AA. Kresby,
 * vypnuté prvky a podklady s obrázkem se neměří.
 */
const lowContrast = (page: Page) =>
  page.evaluate(() => {
    type Color = [number, number, number, number];
    const parse = (css: string): Color => {
      const [r = 0, g = 0, b = 0, a = 1] = (css.match(/[\d.]+/g) ?? ['0', '0', '0', '0']).map(
        Number,
      );
      return [r, g, b, a];
    };
    const over = (a: Color, b: Color): Color => [
      a[0] * a[3] + b[0] * (1 - a[3]),
      a[1] * a[3] + b[1] * (1 - a[3]),
      a[2] * a[3] + b[2] * (1 - a[3]),
      1,
    ];
    const light = (c: Color) => {
      const f = (v: number) =>
        v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const out = new Set<string>();
    let measured = 0;
    const walker = document.createTreeWalker(
      document.querySelector('dialog[open]') ?? document.body,
      NodeFilter.SHOW_TEXT,
    );
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent!.trim();
      const el = walker.currentNode.parentElement;
      if (!text || !el || el.closest('svg, option, script, style, :disabled, [aria-disabled=true]'))
        continue;
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const layers: Color[] = [];
      let image = false;
      for (let x: Element | null = el; x; x = x.parentElement) {
        const s = getComputedStyle(x);
        image ||= s.backgroundImage !== 'none';
        const c = parse(s.backgroundColor);
        if (c[3]) layers.push(c);
        if (c[3] === 1) break;
      }
      if (image) continue;
      measured++;
      const s = getComputedStyle(el);
      const bg = layers.reduceRight((under, c) => over(c, under), [255, 255, 255, 1] as Color);
      const [a, b] = [light(over(parse(s.color), bg)), light(bg)];
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const size = parseFloat(s.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5))
        out.add(`${ratio.toFixed(2)} „${text.slice(0, 30)}“ ${s.color} na ${bg.join(',')}`);
    }
    return { measured, low: [...out] };
  });

test('text ovládání je v pracovních pohledech a oknech čitelný', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('open-input').setInputFiles('../../fixtures/m4/reference.edc');
  await expect(page.getByTestId('plan-stats')).toContainText('Prvky: 10');
  const check = async (where: string) => {
    // pohledy a okna se načítají, až když jsou potřeba
    await expect.poll(async () => (await lowContrast(page)).measured).toBeGreaterThan(8);
    const { low } = await lowContrast(page);
    expect(low, where).toEqual([]);
  };
  const press = (id: string) => page.getByTestId(id).click();
  await check('výkres');
  await press('findings-toggle');
  await check('kontroly');
  await press('help-toggle');
  await check('nápověda');
  await press('help-toggle');
  await ribbonTab(page, 'Zobrazení');
  await check('zobrazení');
  for (const view of ['topology', 'circuits', 'cables', 'knx']) {
    await press('area-wiring');
    await press(`view-${view}`);
    await check(view);
  }
  await press('area-panels');
  await expect(page.getByTestId('panel-view')).toBeVisible();
  await check('rozvaděče');
  await press('panel-sub-circuits');
  await page.getByTestId('circuit-row').first().click();
  await check('obvody');
  await press('area-network');
  await check('síť');
  await press('area-home');
  await check('domů');
  await press('area-plan');
  await page.getByRole('button', { name: 'Osvětlení', exact: true }).click();
  await expect(page.getByTestId('lux-map')).toBeVisible();
  await check('osvětlení');
  await page.keyboard.press('Escape');
  await press('area-site');
  await check('realizace');
  await page.keyboard.press('Escape');
  await press('area-budget');
  await check('rozpočet');

  // měření opravdu pozná nečitelný text: bílá na tyrkysové má 2,5 : 1
  await page.evaluate(() => {
    const p = document.createElement('p');
    p.textContent = 'zkouška';
    p.style.cssText = 'color:#fff;background:#00b8a6';
    (document.querySelector('dialog[open]') ?? document.body).append(p);
  });
  expect((await lowContrast(page)).low.join()).toContain('2.50 „zkouška“');
});

test('aktivní oblast, výběr a fokus mají barvy značky a poznají se i tvarem', async ({ page }) => {
  await page.goto('/');
  const area = page.getByTestId('area-plan');
  await expect(area).toHaveCSS('background-color', 'rgb(0, 184, 166)');
  await expect(area).toHaveCSS('color', 'rgb(8, 45, 59)');
  await area.focus();
  await page.keyboard.press('Tab');
  const focus = await page.evaluate(() => {
    const s = getComputedStyle(document.activeElement!);
    return { width: s.outlineWidth, color: s.outlineColor };
  });
  expect(focus).toEqual({ width: '2px', color: 'rgb(0, 120, 109)' });
});
