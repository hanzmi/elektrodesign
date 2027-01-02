import type { CatalogItem } from '@ed/catalog';
import type { Id, Project } from '@ed/core';
import {
  type BuildingSet,
  FLOOR_SHEETS,
  type FloorDrawing,
  type FloorTrade,
  type SetSheet,
  buildingSet,
  buildingSetDxf,
  circuitLabels,
  floorHasTrade,
} from '@ed/electrical';
import { VECTOR_STROKES, writeDxfLayouts } from '@ed/io';
import type { TFunction } from 'i18next';
import { allFloorDrawings } from './floor-drawing';
import { loadFonts } from './panel-drawing';

/** Sada stavebních výkresů ke stažení. Stejná funkce slouží pracovní ploše i MCP. */
export interface SetExportOptions {
  format: 'pdf' | 'svg' | 'dxf';
  /** Čísla listů; bez nich celá sada. */
  sheets?: readonly string[] | undefined;
  /** Půdorysy profesí navíc. */
  trades?: readonly FloorTrade[] | undefined;
  mono?: boolean | undefined;
  anonymous?: boolean | undefined;
}
export interface SetExport {
  title: string;
  bytes: Uint8Array;
  /** Čísla listů v souboru. */
  sheets: string[];
  /** Co v souboru není nebo není úplné a proč. */
  omitted: string[];
}
const LETTER: Record<FloorTrade, string> = {
  ...{ electrical: 'E', lowVoltage: 'S', water: 'Z', heating: 'T', ventilation: 'V' },
  ...{ earthing: 'U', all: 'K' },
};
const dateOf = (d: Date) => d.toLocaleDateString('cs-CZ');

export const drawSet = (p: Project, t: TFunction, anonymous = false, now = new Date()) =>
  buildingSet(p, (k, v) => t(k, v ?? {}), { date: dateOf(now), anonymous });

/** Poznámky k sadě: chybějící podklady, osiřelé poznámky a listy, kam se obsah nevešel. */
export function setWarnings(s: BuildingSet, t: TFunction): string[] {
  return [
    // osiřelé poznámky a přetečení mají vlastní řádek s názvem
    ...s.gaps
      .filter((g) => g.code !== 'notes' && g.code !== 'scale')
      .map((g) =>
        t('drawingSet.gap.' + (g.code === 'openings' && !g.n ? 'noOpenings' : g.code), { n: g.n }),
      ),
    ...s.orphans.map((o) => t('drawingSet.orphan', { text: o.text })),
    ...s.sheets
      .filter((x) => !x.fits)
      .map((x) => t('drawingSet.overflow', { sheet: `${x.number} ${x.title}` })),
  ];
}

/** Výkres profese jako list sady: kresba jde do modelu, nadpis, legenda a razítko na papír. */
function tradeSheet(d: FloorDrawing, number: string, title: string, format: 'A3' | 'A2'): SetSheet {
  const { width, height } = FLOOR_SHEETS[format];
  const drawn = d.sheet.items.filter((i) => i.layer && i.layer !== 'sheet');
  return {
    ...{ number, title, width, height, kind: 'floor', hits: [], fingerprint: '', state: 'draft' },
    items: d.sheet.items,
    fits: d.fits,
    views: [
      {
        ...{ title, scale: d.toModel.scale, toModel: d.toModel, items: drawn },
        box: { x: 11, y: 24, w: width - 117, h: height - 42 },
      },
    ],
  };
}

export async function exportDrawingSet(
  p: Project,
  o: SetExportOptions,
  itemOf: (code: string) => CatalogItem | null,
  /** Porty racku podle prvku; potřebují spočítané trasy. */
  ports: ReadonlyMap<Id, string>,
  t: TFunction,
  onProgress: (done: number, total: number) => void = () => {},
): Promise<SetExport> {
  const now = new Date();
  const set = drawSet(p, t, o.anonymous, now);
  const unknown = o.sheets?.filter((n) => !set.sheets.some((s) => s.number === n)) ?? [];
  if (unknown.length) throw Error(t('drawingSet.unknownSheet', { sheets: unknown.join(', ') }));
  const wanted = new Set(o.sheets ?? set.sheets.map((s) => s.number));
  const sheets = set.sheets.filter((s) => wanted.has(s.number));
  const omitted = set.sheets
    .filter((s) => !wanted.has(s.number))
    .map((s) => t('drawingSet.omittedSheet', { sheet: `${s.number} ${s.title}` }));
  omitted.push(...setWarnings({ ...set, sheets }, t));

  // výkresy profesí mají v razítku jen název stavby
  const named = o.anonymous ? { ...p, name: t('drawingSet.stamp.anonymous') } : p;
  const circuits = circuitLabels(
    p,
    (id) => itemOf(p.devices[id]?.catalogCode ?? '')?.category ?? null,
  );
  const paper = p.drawings?.format === 'A2' || p.drawings?.format === 'A1' ? 'A2' : 'A3';
  for (const trade of o.trades ?? []) {
    const labels =
      trade === 'lowVoltage'
        ? ports
        : trade === 'all'
          ? new Map([...ports, ...circuits])
          : circuits;
    const floors = p.floorOrder.filter((id) => p.floors[id] && floorHasTrade(p, id, trade));
    const preferred = { scale: 50, format: paper, trade } as const;
    const byCode = { get: (c: string) => itemOf(c) ?? undefined };
    const drawings = allFloorDrawings(named, preferred, byCode, labels, t);
    if (!drawings.length)
      omitted.push(t('drawingSet.omittedTrade', { trade: t('floorDrawing.trade.' + trade) }));
    drawings.forEach((d, i) => {
      const floor = p.floors[floors[i]!]!.name;
      const number = LETTER[trade] + (101 + p.floorOrder.indexOf(floors[i]!));
      const title = t('floorDrawing.title.' + trade, { floor });
      const format = d.sheet.width === FLOOR_SHEETS.A2.width ? 'A2' : 'A3';
      if (!d.fits) omitted.push(t('drawingSet.overflow', { sheet: `${number} ${title}` }));
      sheets.push(tradeSheet(d, number, title, format));
    });
  }
  if (!sheets.length) throw Error(t('drawingSet.nothing'));
  const title = o.anonymous ? t('drawingSet.title') : t('drawingSet.fileName', { name: p.name });
  const text = (s: string) => new TextEncoder().encode(s);
  const total = sheets.length;
  onProgress(0, total);
  let bytes: Uint8Array;
  if (o.format === 'dxf') {
    bytes = text(writeDxfLayouts(buildingSetDxf(sheets, VECTOR_STROKES, o.mono)));
  } else {
    const { sheetsToPdf, sheetsToSvg } = await import('@ed/io/vector');
    bytes =
      o.format === 'svg'
        ? text(sheetsToSvg(sheets, title, o.mono))
        : await sheetsToPdf(sheets, await loadFonts(), {
            ...{ title, date: now, mono: !!o.mono },
            onSheet: (done) => onProgress(done, total),
          });
  }
  onProgress(total, total);
  return { title, bytes, sheets: sheets.map((s) => s.number), omitted };
}
