import type { Project } from '@ed/core';
import { type DocSheet, MARGIN, STAMP_H, Sheet, fitText } from './panel/documents';
import type { DrawingMeta, DrawingTranslate } from './panel/drawing';

/** Část společné dokumentace: název do obsahu a její listy. */
export interface DossierPart {
  title: string;
  sheets: readonly DocSheet[];
}

/**
 * Titulní strana a za ní listy všech částí. Obsah uvádí stranu, na které část začíná; prázdné
 * části vynechá. `facts` jsou údaje o stavbě, `open` co v projektu chybí nebo nevyhovuje.
 */
export function dossierSheets(
  p: Project,
  parts: readonly DossierPart[],
  notes: { facts: readonly string[]; open: readonly string[] },
  tr: DrawingTranslate,
  meta: DrawingMeta,
): DocSheet[] {
  const used = parts.filter((x) => x.sheets.length);
  const s = new Sheet(210, 297);
  s.frame();
  const left = MARGIN + 10;
  const right = 210 - MARGIN - 10;
  const bottom = 297 - MARGIN - STAMP_H - 6;
  let y = MARGIN + 28;
  s.text(left, y, tr('dossier.title'), 8, { bold: true });
  y += 11;
  s.text(left, y, fitText(p.name, right - left, 5), 5);
  const heading = (text: string) => {
    y += 16;
    s.text(left, y, text, 4, { bold: true });
    s.line('thin', [
      [left, y + 2.5],
      [right, y + 2.5],
    ]);
    y += 2;
  };
  const line = (text: string, size = 3.2) => {
    y += 7;
    s.text(left, y, fitText(text, right - left - 15, size), size);
  };
  heading(tr('dossier.contents'));
  let page = 2;
  for (const part of used) {
    line(part.title);
    s.text(right, y, String(page), 3.2, { anchor: 'end' });
    page += part.sheets.length;
  }
  if (notes.facts.length) {
    heading(tr('dossier.facts'));
    for (const f of notes.facts) line(f);
  }
  if (notes.open.length) {
    heading(tr('dossier.open'));
    for (const f of notes.open) if (y + 7 < bottom) line(f);
  }
  s.stamp(p, tr('dossier.title'), 1, 1, tr, meta);
  return [s, ...used.flatMap((x) => x.sheets)];
}
