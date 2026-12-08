import type { PdfText } from './types';

/**
 * Měřítko výkresu z textů stránky (razítko, popisek pod půdorysem). SPEC Modul 1, krok 2.
 * Když se nenajde, uživatel kalibruje dvěma body.
 */

/** Běžná měřítka stavebních výkresů; jiné poměry (sklony, časy) se ignorují. */
export const STANDARD_SCALES = [
  1, 2, 5, 10, 20, 25, 50, 75, 100, 150, 200, 250, 500, 1000, 2000, 2500, 5000,
] as const;

/** „1 : 50“ nepředchází číslice ani desetinná čárka (vyřadí 11:50, 21.1:50). */
const SCALE_RE = /(?<![\d.,])1\s*:\s*(\d+)(?![\d.,]*\d)/g;
const LABEL_RE = /m[ěe][řr][íi]tko|scale|ma(ß|ss)stab/i;
/** Popisek „MĚŘÍTKO“ patří k měřítku, je-li blíž než tolik výšek písma. */
const LABEL_REACH = 12;

/** Milimetry skutečnosti na jeden bod listu (1 pt = 25,4 / 72 mm papíru). */
export const mmPerPtForScale = (denominator: number) => (25.4 / 72) * denominator;

export interface ScaleCandidate {
  denominator: number;
  text: PdfText;
  /** U textu je popisek „Měřítko“ (v témž textu, nebo blízko). */
  labelled: boolean;
}

export interface DetectedScale extends ScaleCandidate {
  mmPerPt: number;
}

export function scaleCandidates(texts: readonly PdfText[]): ScaleCandidate[] {
  const labels = texts.filter((t) => LABEL_RE.test(t.str));
  const out: ScaleCandidate[] = [];
  for (const text of texts) {
    for (const m of text.str.matchAll(SCALE_RE)) {
      const denominator = Number(m[1]);
      if (!(STANDARD_SCALES as readonly number[]).includes(denominator)) continue;
      const labelled =
        LABEL_RE.test(text.str) ||
        labels.some(
          (l) =>
            Math.hypot(l.at.x - text.at.x, l.at.y - text.at.y) <
            LABEL_REACH * Math.max(l.sizePt, text.sizePt),
        );
      out.push({ denominator, text, labelled });
    }
  }
  return out;
}

/** Nejpravděpodobnější měřítko: s popiskem, pak nejčastější; null = nenalezeno. */
export function detectScale(texts: readonly PdfText[]): DetectedScale | null {
  const candidates = scaleCandidates(texts);
  if (candidates.length === 0) return null;
  const freq = new Map<number, number>();
  for (const c of candidates) freq.set(c.denominator, (freq.get(c.denominator) ?? 0) + 1);
  const best = [...candidates].sort(
    (a, b) =>
      Number(b.labelled) - Number(a.labelled) ||
      freq.get(b.denominator)! - freq.get(a.denominator)!,
  )[0]!;
  return { ...best, mmPerPt: mmPerPtForScale(best.denominator) };
}
