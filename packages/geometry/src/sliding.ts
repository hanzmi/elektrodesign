import type { OpeningKind, SlidingPanel } from '@ed/core';

/** Tolerance součtu podílů dílců (zaokrouhlení). */
const SHARE_EPS = 1e-6;

/** Druhy otvorů s dělením na posuvné a fixní dílce. */
export function isSlidingKind(kind: OpeningKind): boolean {
  return kind === 'liftSlide' || kind === 'tiltSlide';
}

/** Rovnoměrné dělení na `count` dílců: první posuvný směrem ke konci, ostatní fixní. */
export function splitPanels(count: number): SlidingPanel[] {
  const n = Math.max(1, Math.floor(count));
  return Array.from({ length: n }, (_, i) => ({
    share: 1 / n,
    slide: i === 0 ? 'end' : null,
  }));
}

/** Výchozí dělení nového otvoru: HST a PSK posuvný + fixní dílec napůl, ostatní bez dělení. */
export function defaultPanels(kind: OpeningKind): SlidingPanel[] | null {
  return isSlidingKind(kind) ? splitPanels(2) : null;
}

/** Úseky dílců v mm od začátku otvoru. */
export function panelSpansMm(
  widthMm: number,
  panels: readonly SlidingPanel[],
): { startMm: number; endMm: number; panel: SlidingPanel }[] {
  let at = 0;
  return panels.map((panel) => {
    const startMm = at;
    at += panel.share * widthMm;
    return { startMm, endMm: at, panel };
  });
}

/**
 * Nastaví šířku dílce `index` na `widthMm`; zbytek se rozdělí mezi ostatní dílce v jejich
 * dosavadním poměru. Vrátí null, když to nejde (jediný dílec, šířka mimo (0, celá šířka)).
 */
export function setPanelWidth(
  panels: readonly SlidingPanel[],
  index: number,
  widthMm: number,
  totalMm: number,
): SlidingPanel[] | null {
  if (panels.length < 2 || !panels[index]) return null;
  const share = widthMm / totalMm;
  if (!(share > SHARE_EPS && share < 1 - SHARE_EPS)) return null;
  const rest = 1 - panels[index]!.share;
  return panels.map((p, i) =>
    i === index
      ? { ...p, share }
      : {
          ...p,
          share:
            rest > SHARE_EPS ? (p.share / rest) * (1 - share) : (1 - share) / (panels.length - 1),
        },
  );
}

/** Přidá dílec rozpůlením posledního; nový dílec je fixní. */
export function addPanel(panels: readonly SlidingPanel[]): SlidingPanel[] {
  const last = panels[panels.length - 1];
  if (!last) return splitPanels(1);
  return [
    ...panels.slice(0, -1),
    { ...last, share: last.share / 2 },
    { share: last.share / 2, slide: null },
  ];
}

/** Odebere dílec; jeho šířku dostane soused (předchozí, u prvního následující). */
export function removePanel(panels: readonly SlidingPanel[], index: number): SlidingPanel[] | null {
  if (panels.length < 2 || !panels[index]) return null;
  const heir = index > 0 ? index - 1 : 1;
  const removed = panels[index]!.share;
  return panels
    .map((p, i) => (i === heir ? { ...p, share: p.share + removed } : p))
    .filter((_, i) => i !== index);
}

/** Otočí směr posunu všech posuvných dílců. */
export function flipSlideDirection(panels: readonly SlidingPanel[]): SlidingPanel[] {
  return panels.map((p) => ({
    ...p,
    slide: p.slide === 'start' ? 'end' : p.slide === 'end' ? 'start' : null,
  }));
}

/**
 * Šířka dílce zapsaná uživatelem: milimetry („1467“), zlomek šířky otvoru („1/3“)
 * nebo procenta („25 %“). Vrátí null, když zápisu nerozumí.
 */
export function parsePanelWidth(text: string, totalMm: number): number | null {
  const s = text.trim().replace(',', '.');
  const frac = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(s);
  if (frac) {
    const d = Number(frac[2]);
    return d > 0 ? (Number(frac[1]) / d) * totalMm : null;
  }
  const pct = /^(\d+(?:\.\d+)?)\s*%$/.exec(s);
  if (pct) return (Number(pct[1]) / 100) * totalMm;
  const n = Number(s);
  return s !== '' && Number.isFinite(n) ? n : null;
}

/** Chyba v dělení otvoru daného druhu, nebo null když je v pořádku. */
export function validatePanels(
  kind: OpeningKind,
  panels: readonly SlidingPanel[] | null,
): string | null {
  if (!isSlidingKind(kind)) {
    return panels ? 'Dělení na dílce mají jen HST a PSK.' : null;
  }
  if (!panels || panels.length === 0) return 'HST a PSK musí mít aspoň jeden dílec.';
  if (panels.some((p) => !(p.share > 0))) return 'Šířka dílce musí být kladná.';
  const sum = panels.reduce((a, p) => a + p.share, 0);
  if (Math.abs(sum - 1) > SHARE_EPS) return 'Dílce musí pokrývat celou šířku otvoru.';
  return null;
}
