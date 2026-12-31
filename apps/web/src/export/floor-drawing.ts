import type { CatalogItem } from '@ed/catalog';
import type { Id, Project } from '@ed/core';
import {
  isLowVoltageCable,
  type CableRow,
  type FloorDrawing,
  type FloorDrawingOptions,
  type FloorTrade,
  floorDrawing,
  floorDrawingDxf,
  floorDrawingFits,
  floorHasTrade,
} from '@ed/electrical';
import { writeDxf } from '@ed/io';
import type { TFunction } from 'i18next';
import { downloadBytes } from '../file';
import { loadFonts, safe } from './panel-drawing';

/** Volby výkresu v pořadí, v jakém se nabízejí, když se podlaží nevejde (Q47). */
export const FLOOR_OPTIONS: readonly FloorDrawingOptions[] = [
  { scale: 50, format: 'A3' },
  { scale: 50, format: 'A2' },
  { scale: 100, format: 'A3' },
  { scale: 100, format: 'A2' },
];

/** Výkres podlaží s českými texty (klíče `floorDrawing.*`, `panelDrawing.*`, `catalog.category.*`). */
export function floorDrawingOf(
  p: Project,
  floorId: Id,
  opts: Omit<FloorDrawingOptions, 'scale'> & { scale: number },
  byCode: Pick<ReadonlyMap<string, CatalogItem>, 'get'>,
  circuitLabels: ReadonlyMap<Id, string>,
  t: TFunction,
  now = new Date(),
): FloorDrawing {
  return floorDrawing(
    p,
    floorId,
    opts,
    (code) => byCode.get(code) ?? null,
    circuitLabels,
    (k, params) => t(k, params ?? {}),
    { date: now.toLocaleDateString('cs-CZ') },
  );
}

/** Štítky slaboproudu: porty racku, na které prvek vede (DR1/P1.05). */
export function portLabels(rows: readonly CableRow[]): Map<Id, string> {
  const out = new Map<Id, string>();
  for (const r of rows)
    if (isLowVoltageCable(r.kind))
      out.set(r.deviceId, [out.get(r.deviceId), r.id].filter(Boolean).join(', '));
  return out;
}

/** Popisky prvků podle obsahu výkresu: štítky obvodů, porty racku, na koordinačním obojí. */
export function deviceLabels(
  trade: FloorTrade | undefined,
  circuits: ReadonlyMap<Id, string>,
  rows: () => readonly CableRow[],
): ReadonlyMap<Id, string> {
  if (trade === 'lowVoltage') return portLabels(rows());
  return trade === 'all' ? new Map([...portLabels(rows()), ...circuits]) : circuits;
}

/** První volba, se kterou se podlaží vejde; jinak ta zadaná. */
export function fittingOptions(
  p: Project,
  floorId: Id,
  preferred: FloorDrawingOptions,
): FloorDrawingOptions {
  if (floorDrawingFits(p, floorId, preferred)) return preferred;
  const o = FLOOR_OPTIONS.find((x) => floorDrawingFits(p, floorId, x));
  return o ? { ...o, trade: preferred.trade } : preferred;
}

/**
 * List za každé podlaží v pořadí projektu, v prvním měřítku, do kterého se vejde. Podlaží, kde
 * zvolená profese TZB nic nemá, se vynechá.
 */
export function allFloorDrawings(
  p: Project,
  preferred: FloorDrawingOptions,
  ...rest: [
    byCode: Pick<ReadonlyMap<string, CatalogItem>, 'get'>,
    circuitLabels: ReadonlyMap<Id, string>,
    t: TFunction,
  ]
): FloorDrawing[] {
  return p.floorOrder
    .filter((id) => p.floors[id] && floorHasTrade(p, id, preferred.trade))
    .map((id) => floorDrawingOf(p, id, fittingOptions(p, id, preferred), ...rest));
}

export function exportFloorSvg(d: FloorDrawing, fileBase: string, title: string): void {
  void import('@ed/io/vector').then(({ sheetsToSvg }) =>
    downloadBytes(
      new TextEncoder().encode(sheetsToSvg([d.sheet], title)),
      `${safe(fileBase)}.svg`,
      'image/svg+xml',
    ),
  );
}

export async function exportFloorPdf(
  drawings: readonly FloorDrawing[],
  fileBase: string,
  title: string,
): Promise<void> {
  const [{ sheetsToPdf }, fonts] = await Promise.all([import('@ed/io/vector'), loadFonts()]);
  const bytes = await sheetsToPdf(
    drawings.map((d) => d.sheet),
    fonts,
    { title, date: new Date() },
  );
  downloadBytes(bytes, `${safe(fileBase)}.pdf`, 'application/pdf');
}

/** Výkres podlaží jako DXF R12 v souřadnicích modelu (M8d). */
export function exportFloorDxf(d: FloorDrawing, fileBase: string): void {
  downloadBytes(
    new TextEncoder().encode(writeDxf(floorDrawingDxf(d))),
    `${safe(fileBase)}.dxf`,
    'application/dxf',
  );
}
