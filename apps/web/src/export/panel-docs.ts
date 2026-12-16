import type { Id, Project } from '@ed/core';
import {
  type CircuitRow,
  type DocSheet,
  type RoutingOptions,
  cableTable,
  circuitTable,
  circuitTableCells,
  circuitTableSheets,
  panelFrontDrawing,
  panelLabelSheets,
} from '@ed/electrical';
import { writeXlsx } from '@ed/io';
import type { TFunction } from 'i18next';
import { XLSX_MIME, downloadBytes } from '../file';
import { exportMetadataSheet } from '../bom-export';
import { drawingOf, loadFonts, safe } from './panel-drawing';

/**
 * Dokumentace rozvaděče k tisku (M8c): čelní pohled, štítky a tabulka obvodů; texty z i18n.
 * Geometrie je v `@ed/electrical`, tady se jen překládá a ukládá.
 */

const tr = (t: TFunction) => (k: string, params?: Record<string, unknown>) => t(k, params ?? {});
const metaOf = (now: Date) => ({ date: now.toLocaleDateString('cs-CZ') });

export function frontOf(p: Project, panelId: Id, t: TFunction, now = new Date()) {
  return panelFrontDrawing(p, panelId, tr(t), metaOf(now));
}
export function labelsOf(
  p: Project,
  panelId: Id,
  rows: readonly CircuitRow[],
  t: TFunction,
  now = new Date(),
): DocSheet[] {
  return panelLabelSheets(p, panelId, rows, tr(t), metaOf(now));
}
export function circuitSheetsOf(
  p: Project,
  panelId: Id,
  rows: readonly CircuitRow[],
  t: TFunction,
  now = new Date(),
): DocSheet[] {
  return circuitTableSheets(p, panelId, rows, tr(t), metaOf(now));
}

/** Tabulka obvodů jako XLSX (stejné buňky jako PDF). */
export function circuitWorkbook(
  project: Project,
  rows: readonly CircuitRow[],
  t: TFunction,
  sheet: string,
): Uint8Array {
  return writeXlsx([
    {
      name: sheet,
      rows: circuitTableCells(rows, tr(t)),
      columnWidths: [14, 12, 10, 7, 22, 9, 40, 8, 11, 8],
    },
    exportMetadataSheet(project, t),
  ]);
}

export function exportCircuitXlsx(
  project: Project,
  rows: readonly CircuitRow[],
  t: TFunction,
  fileBase: string,
) {
  downloadBytes(
    circuitWorkbook(project, rows, t, t('circuitTable.sheet')),
    `${safe(fileBase)}.xlsx`,
    XLSX_MIME,
  );
}

export function exportSheetsSvg(
  sheets: readonly DocSheet[],
  fileBase: string,
  title: string,
): void {
  void import('@ed/io/vector').then(({ sheetsToSvg }) =>
    downloadBytes(
      new TextEncoder().encode(sheetsToSvg(sheets, title)),
      `${safe(fileBase)}.svg`,
      'image/svg+xml',
    ),
  );
}

export async function exportSheetsPdf(
  sheets: readonly DocSheet[],
  fileBase: string,
  title: string,
): Promise<void> {
  const [{ sheetsToPdf }, fonts] = await Promise.all([import('@ed/io/vector'), loadFonts()]);
  const bytes = await sheetsToPdf(sheets, fonts, { title, date: new Date() });
  downloadBytes(bytes, `${safe(fileBase)}.pdf`, 'application/pdf');
}

/**
 * Dokumentace všech rozvaděčů (Domů, Q54): pro každý schéma, čelní pohled, tabulka obvodů
 * a štítky, rozvaděče podle označení.
 */
export function allPanelDocs(p: Project, opts: RoutingOptions, t: TFunction): DocSheet[] {
  const cables = cableTable(p, opts);
  const now = new Date();
  return Object.values(p.panels)
    .sort((a, b) => a.label.localeCompare(b.label, 'cs', { numeric: true }))
    .flatMap((panel) => {
      const rows = circuitTable(p, panel.id, {
        itemOf: opts.itemOf,
        voltageV: opts.profile.defaults.voltageV,
        cables: cables.rows,
      });
      return [
        ...drawingOf(p, panel.id, rows, t, now).sheets,
        frontOf(p, panel.id, t, now).sheet,
        ...circuitSheetsOf(p, panel.id, rows, t, now),
        ...labelsOf(p, panel.id, rows, t, now),
      ];
    });
}
