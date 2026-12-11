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

const LABEL_RE = /^(R[A-Z0-9]{0,5})\/([A-Z]{1,4}[A-Z0-9]{0,6})(?:\.(\d{1,3}))?$/;

export function parseCircuitLabel(str: string): CircuitLabelText | null {
  const text = str.trim();
  const m = LABEL_RE.exec(text);
  if (!m) return null;
  return { text, panel: m[1]!, device: m[2]!, order: m[3] ? Number(m[3]) : null };
}

export function parseCircuitLabels(page: PdfPage): CircuitLabel[] {
  const out: CircuitLabel[] = [];
  for (const t of page.texts) {
    const l = parseCircuitLabel(t.str);
    if (l) out.push({ ...l, at: t.at, angleDeg: t.angleDeg });
  }
  return out;
}
