import type { PdfPage, PdfPath, PdfStyle } from '../pdf/types';

/**
 * Třídění čar výkresu podle stylu (SPEC Modul 1, krok 3) a importní profil, který si
 * třídění pamatuje pro další výkresy téhož projektanta / programu.
 */

export const STYLE_CLASSES = [
  'wall',
  'opening',
  'dimension',
  'hatch',
  'furniture',
  'ignore',
] as const;
export type StyleClass = (typeof STYLE_CLASSES)[number];

export interface StyleRule {
  key: string;
  class: StyleClass;
}

export interface ImportProfile {
  id: string;
  name: string;
  /** Program, ze kterého výkres pochází (z metadat PDF), pro nabídnutí profilu. */
  generator?: string;
  styleRules: StyleRule[];
  /** Skladby tlouštěk stěn, na které se přichytí změřená tloušťka (mm). */
  wallThicknessesMm: number[];
  /** Měřítko, když ho výkres v textu nemá. */
  scaleHint?: number;
}

export interface StyleGroup {
  key: string;
  style: PdfStyle;
  count: number;
  pathIndices: number[];
}

/** Stylový klíč: tloušťka (0,01 pt) | obrys | výplň | čárkování | vrstva. */
export function styleKey(s: PdfStyle): string {
  return [
    s.widthPt.toFixed(2),
    s.stroke ?? '-',
    s.fill ?? '-',
    s.dash.length ? s.dash.map((d) => Math.round(d * 100) / 100).join(',') : '-',
    s.layer ?? '',
  ].join('|');
}

/** Podíl listu, přes který musí cesta sahat v obou směrech, aby byla rámečkem. */
const FRAME_SHARE = 0.9;

/** Rámeček listu: cesta přes ≥ 90 % šířky i výšky listu. Z importu se vždy vyřadí. */
export function isSheetFrame(path: PdfPath, page: Pick<PdfPage, 'widthPt' | 'heightPt'>): boolean {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const s of path.segments) {
    for (const p of [s.a, s.b]) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
  }
  return maxX - minX >= FRAME_SHARE * page.widthPt && maxY - minY >= FRAME_SHARE * page.heightPt;
}

/** Skupiny stylů bez rámečku listu, od nejčastějšího. */
export function groupStyles(page: PdfPage): StyleGroup[] {
  const groups = new Map<string, StyleGroup>();
  for (const path of page.paths) {
    if (isSheetFrame(path, page)) continue;
    const key = styleKey(path.style);
    let g = groups.get(key);
    if (!g) {
      g = { key, style: path.style, count: 0, pathIndices: [] };
      groups.set(key, g);
    }
    g.count++;
    g.pathIndices.push(path.index);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

/** Přiřadí stylu třídu (null = zrušit přiřazení). Vrací nový profil. */
export function setStyleClass(
  profile: ImportProfile,
  key: string,
  cls: StyleClass | null,
): ImportProfile {
  const rest = profile.styleRules.filter((r) => r.key !== key);
  return { ...profile, styleRules: cls ? [...rest, { key, class: cls }] : rest };
}

export interface ClassifiedPage {
  byClass: Record<StyleClass, PdfPath[]>;
  /** Styly, které profil nezná; průvodce je nabídne k přiřazení. */
  unclassified: StyleGroup[];
  frames: PdfPath[];
}

export function classifyPage(page: PdfPage, profile: ImportProfile): ClassifiedPage {
  const rules = new Map(profile.styleRules.map((r) => [r.key, r.class]));
  const byClass = Object.fromEntries(STYLE_CLASSES.map((c) => [c, [] as PdfPath[]])) as Record<
    StyleClass,
    PdfPath[]
  >;
  const frames: PdfPath[] = [];
  for (const path of page.paths) {
    if (isSheetFrame(path, page)) {
      frames.push(path);
      continue;
    }
    const cls = rules.get(styleKey(path.style));
    if (cls) byClass[cls].push(path);
  }
  const unclassified = groupStyles(page).filter((g) => !rules.has(g.key));
  return { byClass, unclassified, frames };
}

/** Podíl cest stránky (bez rámečku), jejichž styl profil zná. */
export function profileCoverage(profile: ImportProfile, groups: readonly StyleGroup[]): number {
  const known = new Set(profile.styleRules.map((r) => r.key));
  const total = groups.reduce((s, g) => s + g.count, 0);
  if (total === 0) return 0;
  return groups.reduce((s, g) => s + (known.has(g.key) ? g.count : 0), 0) / total;
}

/** Podíl stylů profilu, které se na stránce vyskytují (profil „sedí“ na výkres). */
export function profileFit(profile: ImportProfile, groups: readonly StyleGroup[]): number {
  if (profile.styleRules.length === 0) return 0;
  const present = new Set(groups.map((g) => g.key));
  return profile.styleRules.filter((r) => present.has(r.key)).length / profile.styleRules.length;
}

/** Profil se nabídne sám, když se na stránce najde aspoň tato část jeho stylů. */
export const PROFILE_MIN_FIT = 0.5;

/**
 * Profil, který se k výkresu nabídne sám: program musí souhlasit (pokud ho znají oba),
 * většina stylů profilu musí být na stránce; mezi vhodnými vyhraje větší pokrytí stránky.
 */
export function pickProfile(
  profiles: readonly ImportProfile[],
  groups: readonly StyleGroup[],
  generator: string | null = null,
): ImportProfile | null {
  const sameGenerator = (p: ImportProfile) =>
    !p.generator || !generator || generator.toUpperCase().startsWith(p.generator.toUpperCase());
  let best: ImportProfile | null = null;
  let bestScore = -1;
  for (const p of profiles) {
    if (!sameGenerator(p) || profileFit(p, groups) < PROFILE_MIN_FIT) continue;
    const score = profileCoverage(p, groups);
    if (score > bestScore) {
      best = p;
      bestScore = score;
    }
  }
  return best;
}
