import type { Page } from '@playwright/test';

/**
 * Viditelný text s nižším kontrastem k podkladu než 4,5 : 1 (velký 3 : 1), WCAG 2.2 AA. Kresby,
 * vypnuté prvky a podklady s obrázkem se neměří.
 */
export const lowContrast = (page: Page) =>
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

/**
 * Projde všechny viditelné ovládací prvky okna nebo stránky: přístupný název, dotykovou plochu
 * 24 × 24 px (WCAG 2.2 AA, 2.5.8), viditelný fokus a zda se k prvku dá dostat – posunout ho do
 * záběru tak, aby ho nic nepřekrývalo.
 */
export async function controlProblems(page: Page) {
  // fokus se po klávese kreslí jako při práci bez myši
  await page.keyboard.press('Shift');
  return page.evaluate(() => {
    const SELECTOR =
      'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=menuitem], [role=option], [role=checkbox], [tabindex="0"]';
    const open = [...document.querySelectorAll('dialog[open]')];
    // nabídka, kontroly a nápověda leží nad výkresem, dokud jsou otevřené, měří se samy
    const root =
      open.at(-1) ??
      document.querySelector('.view-options') ??
      document.querySelector('.findings-panel') ??
      document.body;
    const all = [...root.querySelectorAll<HTMLElement>(SELECTOR)].filter(
      (el) =>
        !el.closest('[aria-hidden=true], [inert], .skip-workspace') &&
        el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        el.getClientRects().length > 0,
    );
    const nameOf = (el: HTMLElement) => {
      const by = el.getAttribute('aria-labelledby');
      const labels = (el as HTMLInputElement).labels;
      return [
        el.getAttribute('aria-label'),
        by &&
          by
            .split(' ')
            .map((id) => document.getElementById(id)?.textContent)
            .join(' '),
        labels && [...labels].map((l) => l.textContent).join(' '),
        el.matches('input, select, textarea') ? '' : el.textContent,
        [...el.querySelectorAll('img[alt], svg[aria-label], svg title')]
          .map((x) => x.getAttribute('alt') ?? x.getAttribute('aria-label') ?? x.textContent)
          .join(' '),
        el.title,
      ]
        .find((x) => x?.trim())
        ?.trim()
        .slice(0, 40);
    };
    const tell = (el: HTMLElement) =>
      `${el.tagName.toLowerCase()}${el.dataset['testid'] ? `[${el.dataset['testid']}]` : ''} „${nameOf(el) ?? ''}“ .${[...el.classList].filter((c) => !/^(f|_|r)[a-z0-9_]{5,}/.test(c)).join('.')}`;
    /** Klikat jde i na popisek pole. */
    const area = (el: HTMLElement) => {
      const label = el.closest('label') ?? (el as HTMLInputElement).labels?.[0];
      const field = el.closest('.fui-Input, .fui-Select');
      if (field) return field.getBoundingClientRect();
      const r = (
        el.matches('[type=checkbox], [type=radio]') && label ? label : el
      ).getBoundingClientRect();
      return r;
    };
    const out: Record<'name' | 'target' | 'focus' | 'covered' | 'wide', string[]> = {
      name: [],
      target: [],
      focus: [],
      covered: [],
      wide: [],
    };
    const rects = all.map(area);
    const look = (el: Element) => {
      const f = (s: CSSStyleDeclaration) =>
        [
          s.outlineStyle,
          s.outlineWidth,
          s.boxShadow,
          s.borderColor,
          s.backgroundColor,
          s.borderWidth,
          s.opacity,
          s.transform,
        ].join();
      return [
        f(getComputedStyle(el)),
        f(getComputedStyle(el, '::after')),
        el.parentElement && f(getComputedStyle(el.parentElement)),
        el.parentElement && f(getComputedStyle(el.parentElement, '::after')),
      ].join('|');
    };
    all.forEach((el, i) => {
      if (!nameOf(el)) out.name.push(tell(el));
      const r = rects[i]!;
      const inline = el.matches('a') && getComputedStyle(el).display === 'inline';
      if (
        (r.width < 23.5 || r.height < 23.5) &&
        !inline &&
        !el.matches(':disabled, svg *, [role=separator]')
      ) {
        const c = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        const near = rects.some((o, j) => {
          if (i === j || all[j]!.contains(el) || el.contains(all[j]!)) return false;
          const dx = Math.max(o.x - c.x, 0, c.x - o.right);
          const dy = Math.max(o.y - c.y, 0, c.y - o.bottom);
          return Math.hypot(dx, dy) < 12;
        });
        if (near) out.target.push(`${Math.round(r.width)}×${Math.round(r.height)} ${tell(el)}`);
      }
    });
    // do stran se smí posouvat tabulka, výkres nebo lišta nástrojů, ne okolní formulář
    for (const el of [root, ...root.querySelectorAll('*')])
      if (
        el.clientWidth > 0 &&
        el.scrollWidth > el.clientWidth + 1 &&
        /auto|scroll/.test(getComputedStyle(el).overflowX) &&
        !el.matches('.ribbon-body') &&
        !(el.children.length === 1 && el.firstElementChild!.matches('table, svg'))
      )
        out.wide.push(
          `${el.tagName.toLowerCase()}.${el.className} ${el.scrollWidth} > ${el.clientWidth}`,
        );
    const active = document.activeElement as HTMLElement | null;
    active?.blur();
    for (const el of all) {
      if (el.matches(':disabled')) continue;
      const before = look(el);
      el.focus({ preventScroll: true });
      if (document.activeElement === el && look(el) === before) out.focus.push(tell(el));
      if (document.activeElement === el) el.blur();
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const r = (el.getClientRects()[0] && area(el)) || el.getBoundingClientRect();
      if (document.scrollingElement!.scrollTop > 0) {
        out.covered.push(`${tell(el)} je mimo okno, posunula se celá stránka`);
        document.scrollingElement!.scrollTop = 0;
      }
      const x = r.x + r.width / 2;
      const y = r.y + r.height / 2;
      const top = document.elementFromPoint(x, y);
      const label = el.closest('label') ?? (el as HTMLInputElement).labels?.[0];
      // velká plocha může mít obsah nad sebou, stačí, že jde zasáhnout její okraj
      const free = [
        [x, y],
        [r.x + 3, r.y + 3],
        [r.right - 3, r.bottom - 3],
      ].some(([a, b]) => {
        const at = document.elementFromPoint(a!, b!);
        return at && (el.contains(at) || label?.contains(at) || at.contains(el));
      });
      if (!free)
        out.covered.push(
          `${tell(el)} [${Math.round(x)},${Math.round(y)}] pod ${top ? top.tagName + '.' + String(top.getAttribute('class') ?? '').slice(0, 40) : 'okrajem'}`,
        );
    }
    active?.focus({ preventScroll: true });
    const wide = document.scrollingElement!;
    return {
      count: all.length,
      ...out,
      page: Math.max(wide.scrollWidth, document.body.scrollWidth) - innerWidth,
    };
  });
}
