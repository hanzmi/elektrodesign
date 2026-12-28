import type { CatalogItem } from '@ed/catalog';
import type { Id, Project } from '@ed/core';
import {
  type CableRow,
  type DocSheet,
  type PatchList,
  patchList,
  patchListCells,
  rackDocumentSheets,
} from '@ed/electrical';
import { writeXlsx } from '@ed/io';
import type { TFunction } from 'i18next';
import { XLSX_MIME, downloadBytes } from '../file';
import { deviceCaption } from '../proposalText';
import { safe } from './panel-drawing';

/** Dokumentace racků (v2 S4): patch list a štítky kabelů. Texty z i18n, geometrie v doméně. */

const tr = (t: TFunction) => (k: string, params?: Record<string, unknown>) => t(k, params ?? {});

export const patchListOf = (
  p: Project,
  cables: readonly CableRow[],
  byCode: Pick<ReadonlyMap<string, CatalogItem>, 'get'>,
  rackId?: Id,
): PatchList =>
  patchList(p, cables, (id) => deviceCaption(p, id, byCode, new Map<Id, string>()), rackId);

export const rackSheets = (p: Project, list: PatchList, t: TFunction): DocSheet[] =>
  rackDocumentSheets(p, list, tr(t), { date: new Date().toLocaleDateString('cs-CZ') });

export function exportPatchXlsx(list: PatchList, t: TFunction) {
  const name = t('patchList.title');
  downloadBytes(
    writeXlsx([
      {
        name,
        rows: patchListCells(list, tr(t)),
        columnWidths: [16, 34, 8, 16, 24, 20, 10, 12],
      },
    ]),
    safe(name) + '.xlsx',
    XLSX_MIME,
  );
}
