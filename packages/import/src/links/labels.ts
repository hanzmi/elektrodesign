/**
 * Popisky obvodů z výkresu elektroinstalace podlaží (M7b): `RP/FA20.1` = rozvaděč RP, vývod FA20,
 * první prvek na vývodu. Bez AI – jen tvar textu; poloha a úhel zůstanou pro proklik a pro
 * připojení k prvku v půdorysu (Q41).
 */
import type { PdfPage, Pt } from '../pdf/types';

export interface CircuitLabelText {
  text: string;
  /** Označení rozvaděče (RP, RG, R2). */
  panel: string;
  /** Označení přístroje v rozvaděči (FA20, FARB, FI01). */
  device: string;
  /** Pořadí prvku na vývodu (`.1`, `.2`); null, když ho popisek nemá. */
  order: number | null;
}

export interface CircuitLabel extends CircuitLabelText {
  /** Poloha textu ve výkresu (pt, osa y dolů). */
  at: Pt;
  angleDeg: number;
}

/** Za tečkou pořadí (`.1`) nebo jiná přípona z výkresu (`.TL`); pořadí jen u čísla. */
const LABEL_RE = /^(R[A-Z0-9]{0,5})\/([A-Z]{1,4}[A-Z0-9]{0,6})(?:\.([A-Z0-9]{1,4}))?$/;

export function parseCircuitLabel(str: string): CircuitLabelText | null {
  const text = str.trim();
  const m = LABEL_RE.exec(text);
  if (!m) return null;
  const suffix = m[3];
  return {
    text,
    panel: m[1]!,
    device: m[2]!,
    order: suffix && /^\d+$/.test(suffix) ? Number(suffix) : null,
  };
}

export function parseCircuitLabels(page: PdfPage): CircuitLabel[] {
  const out: CircuitLabel[] = [];
  for (const t of page.texts) {
    const l = parseCircuitLabel(t.str);
    if (l) out.push({ ...l, at: t.at, angleDeg: t.angleDeg });
  }
  return out;
}
