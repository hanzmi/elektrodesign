import type { Project } from '@ed/core';
import {
  type AssemblyFilter,
  type AssemblyPaper,
  type AssemblySheet,
  assemblyOutline,
  assemblyParts,
  foundationRevision,
  layoutSheets,
} from '@ed/electrical';
import { foundationTakeoff } from '@ed/geometry';
import type { TFunction } from 'i18next';
import { downloadBytes } from '../file';
import { stageText } from './foundation-xlsx';
import { loadFonts, safe } from './panel-drawing';

export interface AssemblyExport extends AssemblyFilter, AssemblyPaper {}

/** Montážní listy základů: kreslení i čísla počítá @ed/electrical, tady jsou jen texty. */
export function foundationAssembly(
  p: Project,
  o: AssemblyExport,
  t: TFunction,
  now = new Date(),
): { title: string; sheets: AssemblySheet[] } {
  const tr = (key: string, v?: Record<string, unknown>) => t(key, v ?? {});
  const parts = assemblyParts(p, o, tr);
  const { floorId } = foundationTakeoff(p);
  const draft = parts.some((x) => x.open.length);
  return {
    title: `${t('foundation.assembly.fileName')}${draft ? ` – ${t('foundation.sheet.draft')}` : ''}`,
    sheets: layoutSheets(
      parts,
      assemblyOutline(p),
      o,
      {
        project: p.name,
        date: now.toLocaleDateString('cs-CZ'),
        revision: foundationRevision(p),
        stage: t('foundation.assembly.stage', { v: stageText(o.stage, t) }),
        datum: t('foundation.assembly.datum', {
          floor: floorId ? p.floors[floorId]!.name : '–',
        }),
        disclaimer: t('bom.note'),
      },
      tr,
    ),
  };
}

/** Stáhne PDF a vrátí počet listů; prázdný výběr soubor nevytvoří. */
export async function exportAssemblyPdf(p: Project, o: AssemblyExport, t: TFunction) {
  const { title, sheets } = foundationAssembly(p, o, t);
  if (!sheets.length) return 0;
  const [{ sheetsToPdf }, fonts] = await Promise.all([import('@ed/io/vector'), loadFonts()]);
  const bytes = await sheetsToPdf(sheets, fonts, { title, date: new Date() });
  downloadBytes(bytes, `${safe(title)}.pdf`, 'application/pdf');
  return sheets.length;
}
