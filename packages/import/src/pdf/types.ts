/**
 * Čistý model obsahu stránky PDF, nezávislý na pdf.js. Souřadnice jsou v bodech (pt)
 * listu s počátkem vlevo nahoře a osou y dolů (stejně jako editor).
 */

export interface Pt {
  x: number;
  y: number;
}

export type PdfSegment =
  { kind: 'line'; a: Pt; b: Pt } | { kind: 'curve'; a: Pt; c1: Pt; c2: Pt; b: Pt };

/** Styl kreslení, podle kterého se objekty třídí (SPEC Modul 1, krok 3). */
export interface PdfStyle {
  /** Tloušťka čáry v pt listu (0 = vlasová). */
  widthPt: number;
  /** Barva obrysu jako #rrggbb; null = cesta se neobtahuje. */
  stroke: string | null;
  /** Barva výplně jako #rrggbb; null = cesta se nevyplňuje. */
  fill: string | null;
  /** Čárkování v pt; prázdné = plná čára. */
  dash: number[];
  /** Název vrstvy (OCG), pokud ji výkres má. */
  layer: string | null;
}

export interface PdfPath {
  /** Pořadí cesty ve stránce (stabilní, pro odkazy z UI). */
  index: number;
  segments: PdfSegment[];
  /** Podcesty uzavřené operátorem closePath. */
  closed: boolean;
  style: PdfStyle;
}

export interface PdfText {
  str: string;
  /** Počátek účaří textu. */
  at: Pt;
  /** Natočení textu ve stupních (0 = vodorovně, 90 = zdola nahoru). */
  angleDeg: number;
  sizePt: number;
}

export interface PdfPage {
  widthPt: number;
  heightPt: number;
  /** Program, který PDF vytvořil (metadata Creator, jinak Producer). */
  generator: string | null;
  paths: PdfPath[];
  texts: PdfText[];
}
