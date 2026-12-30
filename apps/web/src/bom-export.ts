import { disciplineOf } from '@ed/lowvoltage';
import type { Catalog } from '@ed/catalog';
import type { Project } from '@ed/core';
import {
  FUSE_TERMINAL,
  type CableTable,
  billOfMaterials,
  cableTable,
  projectBom,
  projectPrice,
  projectCatalogItems,
} from '@ed/electrical';
import { loadBuiltinProfile } from '@ed/rules';
import { type XlsxSheet, writeXlsx } from '@ed/io';
import type { TFunction } from 'i18next';
import { XLSX_MIME, downloadBytes } from './file';
import { bomRow, budgetSheet, roomComparison, roomSheet, vatNote } from './bomView';

/**
 * Soupis prvků jako sešit XLSX (C8): list prvků, rámečků, krabic a přístrojů rozvaděčů; hlavičky přes i18n,
 * poslední řádek s právní poznámkou (SPEC: každý výstup ji nese).
 */
export function projectCableTable(project: Project, catalog: Catalog): CableTable {
  const items = projectCatalogItems(project, catalog);
  return cableTable(project, {
    itemOf: (c) => items.get(c) ?? null,
    profile: loadBuiltinProfile(project.rulesProfile),
  });
}

/** List součtů kabelů podle typu (soupis i kabelová tabulka). */
function cableTotalsSheet(table: CableTable, t: TFunction, name: string): XlsxSheet {
  const sleeveMm = Math.round(table.rows.reduce((sum, r) => sum + (r.sleeveMm ?? 0), 0));
  return {
    name,
    columnWidths: [24, 8, 10, 14],
    rows: [
      [t('bom.cableType'), t('bom.count'), t('bom.meters'), t('bom.cableMissing')],
      ...table.totals.map((r) => [
        r.cableType ?? t('cables.unknownType'),
        r.count,
        Math.round(r.lengthMm / 100) / 10,
        r.missing,
      ]),
      ...(sleeveMm ? [[t('budget.sleeve'), null, sleeveMm / 1000, null]] : []),
    ],
  };
}

/** Řádky kabelové tabulky, první je hlavička. Společné pro XLSX a PDF. */
export const cableRows = (table: CableTable, t: TFunction) => [
  ['id', 'kindCol', 'type', 'from', 'to', 'circuit', 'length', 'route'].map((k) =>
    t(`cables.${k}`),
  ),
  ...table.rows.map((r): (string | number | null)[] => [
    r.id,
    t(`cables.kind.${r.kind}`),
    r.cableType ?? t('cables.unknownType'),
    r.from,
    r.to,
    r.circuit,
    r.lengthMm === null ? null : Math.round(r.lengthMm / 100) / 10,
    [
      r.status === 'direct' ? t('laying.direct') : r.routes.join(' → '),
      r.layings.map((l) => t(`laying.${l}`)).join(', '),
    ]
      .filter(Boolean)
      .join(' · '),
  ]),
];

/** Kabelová tabulka (SPEC Výstupy): ID, typ, od–do, obvod, délka, trasa; list součtů. */
export function cableWorkbook(project: Project, catalog: Catalog, t: TFunction): Uint8Array | null {
  const table = projectCableTable(project, catalog);
  if (table.rows.length === 0) return null;
  const rows: XlsxSheet = {
    name: t('cables.sheet'),
    columnWidths: [16, 8, 22, 22, 22, 12, 10, 30, 40],
    rows: [
      ...cableRows(table, t).map((cells, i) => [
        ...cells,
        i
          ? table.rows[i - 1]!.findings.map((f) => t(`cable.finding.${f}`)).join(' ')
          : t('cables.findings'),
      ]),
      [],
      [t('bom.note')],
    ],
  };
  return writeXlsx([rows, cableTotalsSheet(table, t, t('cables.sheetTotals'))]);
}

export function bomWorkbook(project: Project, catalog: Catalog, t: TFunction): Uint8Array | null {
  const cables = projectCableTable(project, catalog);
  const bom = billOfMaterials(project, catalog, undefined, cables);
  const { lines } = projectBom(project, catalog, cables);
  if (lines.length === 0) return null;
  const note = [t('bom.note')];
  const devices: XlsxSheet = {
    name: t('bom.sheetDevices'),
    columnWidths: [16, 12, 22, 20, 14, 40, 18, 10, 8, 10],
    rows: [
      [
        t('bom.code'),
        t('discipline.title'),
        t('bom.category'),
        t('bom.manufacturer'),
        t('bom.series'),
        t('bom.name'),
        t('bom.orderCode'),
        t('bom.price'),
        t('bom.count'),
        t('bom.unitTitle'),
      ],
      ...bom.devices.map((r) => [
        r.code,
        r.item ? t(`discipline.${disciplineOf(r.item.category)}`) : null,
        r.item ? t(`catalog.category.${r.item.category}`) : null,
        r.item?.manufacturer ?? null,
        r.item?.series ?? null,
        (r.item?.name ?? t('bom.unknown')) +
          (r.missingLength ? ` (${t('bom.stripMissing')}: ${r.missingLength})` : ''),
        r.item?.orderCode ?? null,
        projectPrice(project, `device:${r.code}`) ?? r.item?.priceCzk ?? null,
        r.lengthM ?? r.count,
        r.lengthM === null ? t('bom.unit') : 'm',
      ]),
      [],
      note,
    ],
  };
  const frames: XlsxSheet = {
    name: t('bom.sheetFrames'),
    columnWidths: [8, 14, 20, 14, 8],
    rows: [
      [
        t('bom.slots'),
        t('bom.orientation'),
        t('bom.manufacturer'),
        t('bom.series'),
        t('bom.count'),
      ],
      ...bom.frames.map((r) => [
        r.slots,
        t(`assembly.${r.orientation}`),
        r.manufacturer,
        r.series,
        r.count,
      ]),
    ],
  };
  const boxes: XlsxSheet = {
    name: t('bom.sheetBoxes'),
    columnWidths: [20, 8],
    rows: [[t('bom.box'), t('bom.count')], ...bom.boxes.map((r) => [r.boxType ?? '—', r.count])],
  };
  const panel: XlsxSheet = {
    name: t('bom.sheetPanel'),
    columnWidths: [20, 10, 8, 6, 10, 8, 16, 30, 8],
    rows: [
      [
        t('bom.pdKind'),
        t('panelDevice.characteristic'),
        t('bom.pdRated'),
        t('panelDevice.poles'),
        t('bom.pdResidual'),
        t('panelDevice.rcdType'),
        t('panelDevice.channels'),
        t('bom.pdLabels'),
        t('bom.count'),
      ],
      ...bom.panelDevices.map((r) => [
        [
          r.fuseTerminal
            ? t(
                (r.ratedCurrentA ?? 0) > FUSE_TERMINAL.maxA
                  ? 'bom.fuseTerminalOver'
                  : 'bom.fuseTerminal',
              )
            : t(`panelDevice.kind.${r.kind}`),
          r.dcVoltageV && `${r.dcVoltageV} V`,
          r.dcPowerW && `${r.dcPowerW} W`,
        ]
          .filter(Boolean)
          .join(' · '),
        r.characteristic,
        r.ratedCurrentA,
        r.poles,
        r.residualMa,
        r.rcdType,
        r.channels === null && r.channelType === null
          ? null
          : `${r.channels ?? '?'}× ${r.channelType ? t(`panelDevice.channelType.${r.channelType}`) : ''}`.trim(),
        r.labels.join(', '),
        r.count,
      ]),
    ],
  };
  const sheets = [devices, frames, boxes];
  if (bom.panelDevices.length > 0) sheets.push(panel);
  if (bom.cables.length > 0) sheets.push(cableTotalsSheet(cables, t, t('bom.sheetCables')));
  const totals = roomComparison(project, lines, t);
  sheets.push(
    budgetSheet(
      t('budget.sheetAll'),
      lines.map((l) => bomRow(project, l, t)),
      t,
      [
        [t('budget.checkTotal'), null, null, null, null, totals.totalCents / 100],
        [vatNote(project, t)],
        [t('budget.missing', { n: totals.unpriced, m: totals.missing })],
        [t('budget.masonryNote')],
        note,
      ],
    ),
    roomSheet(project, lines, t),
  );
  return writeXlsx(sheets);
}

/** Stáhne soupis prvků; bez prvků nevznikne nic a vrátí false. */
export function downloadBom(project: Project, catalog: Catalog, t: TFunction): boolean {
  const bytes = bomWorkbook(project, catalog, t);
  if (bytes) downloadBytes(bytes, `${t('bom.fileName')}.xlsx`, XLSX_MIME);
  return !!bytes;
}
