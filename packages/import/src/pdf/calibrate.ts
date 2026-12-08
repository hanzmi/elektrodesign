import { mmPerUnitFromReference } from '@ed/geometry';
import type { PdfPage, Pt } from './types';

/**
 * Kalibrace měřítka v průvodci importem: uživatel natáhne čáru přes známou vzdálenost
 * (kótu, stěnu) a zapíše její skutečnou délku. Jednotka je bod listu PDF, u obrázku pixel.
 */

/** mm na jednotku výkresu, nebo null pro nepoužitelný vstup (nulová čára, nekladná délka). */
export function calibrateFromLine(a: Pt, b: Pt, realMm: number): number | null {
  if (!(realMm > 0) || (a.x === b.x && a.y === b.y)) return null;
  return mmPerUnitFromReference(a, b, realMm);
}

/** Měřítko 1 : n pro mm na bod listu, zaokrouhlené na desetiny. */
export function scaleDenominator(mmPerPt: number): number {
  return Math.round((mmPerPt / (25.4 / 72)) * 10) / 10;
}

/** Nejbližší koncový bod čáry či oblouku výkresu do vzdálenosti `maxDist`, jinak null. */
export function nearestVertex(page: PdfPage, p: Pt, maxDist: number): Pt | null {
  let best: Pt | null = null;
  let bestD = maxDist;
  for (const path of page.paths) {
    for (const s of path.segments) {
      for (const q of [s.a, s.b]) {
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d <= bestD) {
          bestD = d;
          best = q;
        }
      }
    }
  }
  return best;
}
