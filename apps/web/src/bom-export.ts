import type { Catalog } from '@ed/catalog';
import type { Project } from '@ed/core';
import { billOfMaterials } from '@ed/electrical';
import { type XlsxSheet, writeXlsx } from '@ed/io';
import type { TFunction } from 'i18next';

/**
 * Soupis prvků jako sešit XLSX (C8): list prvků, rámečků a krabic; hlavičky přes i18n,
 * poslední řádek s právní poznámkou (SPEC: každý výstup ji nese).
 */
export function bomWorkbook(project: Project, catalog: Catalog, t: TFunction): Uint8Array | null {
  const bom = billOfMaterials(project, catalog);
  if (bom.devices.length === 0) return null;
  const note = [t('bom.note')];
  const devices: XlsxSheet = {
    name: t('bom.sheetDevices'),
    columnWidths: [16, 22, 20, 14, 40, 18, 10, 8],
    rows: [
      [
        t('bom.code'),
        t('bom.category'),
        t('bom.manufacturer'),
        t('bom.series'),
        t('bom.name'),
        t('bom.orderCode'),
        t('bom.price'),
        t('bom.count'),
      ],
      ...bom.devices.map((r) => [
        r.code,
        r.item ? t(`catalog.category.${r.item.category}`) : null,
        r.item?.manufacturer ?? null,
        r.item?.series ?? null,
        r.item?.name ?? t('bom.unknown'),
        r.item?.orderCode ?? null,
        r.item?.priceCzk ?? null,
        r.count,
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
  return writeXlsx([devices, frames, boxes]);
}
