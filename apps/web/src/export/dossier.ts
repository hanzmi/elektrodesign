import type { Catalog } from '@ed/catalog';
import type { Id, Project } from '@ed/core';
import {
  type CircuitCell,
  type DocSheet,
  type FloorDrawingOptions,
  type RoutingOptions,
  cableSizing,
  circuitLabels,
  dossierSheets,
  tableSheets,
} from '@ed/electrical';
import type { TFunction } from 'i18next';
import { cableRows } from '../bom-export';
import { bomFor, bomRow } from '../bomView';
import { metres, tableFor } from '../editor/routing';
import { allFloorDrawings } from './floor-drawing';
import { allPanelDocs } from './panel-docs';
import { patchListOf, rackSheets } from './rack-docs';

/** Šířky sloupců na A4 na šířku, mm. */
const CABLE_COLS = [28, 15, 38, 44, 44, 24, 14, 60];
const BOM_COLS = [170, 30, 22, 16, 29];

/** Materiál silnoproudu a slaboproudu bez prací a cen. */
function materialCells(
  p: Project,
  catalog: Catalog,
  cables: ReturnType<typeof tableFor>,
  t: TFunction,
): CircuitCell[][] {
  const rows = bomFor(p, catalog, cables)
    .lines.filter(
      (l) => (l.trade === 'electrical' || l.trade === 'lowVoltage') && l.spec.group !== 'work',
    )
    .map((l) => bomRow(p, l, t));
  return [
    ['budget.item', 'discipline.title', 'budget.amount', 'budget.measure', 'dossier.missing'].map(
      (k) => t(k),
    ),
    ...rows.map((r): CircuitCell[] => [
      r.name,
      t(`discipline.${r.trade}`),
      Math.round(r.qty * 10) / 10,
      r.unit,
      r.missing || null,
    ]),
  ];
}

/**
 * Celá dokumentace pro elektrikáře: titulní strana, výkresy podlaží, rozvaděče, racky, kabelová
 * tabulka a soupis materiálu. Stejné listy pro Domů → Exporty i MCP.
 */
export function buildingDossier(
  p: Project,
  opts: RoutingOptions,
  catalog: Catalog,
  preferred: FloorDrawingOptions,
  t: TFunction,
): DocSheet[] {
  const tr = (k: string, params?: Record<string, unknown>) => t(k, params ?? {});
  const meta = { date: new Date().toLocaleDateString('cs-CZ') };
  const byCode = { get: (code: string) => opts.itemOf(code) ?? undefined };
  const table = tableFor(p, opts);
  const { rows } = table;
  const labels = circuitLabels(
    p,
    (id: Id) => opts.itemOf(p.devices[id]?.catalogCode ?? '')?.category ?? null,
  );
  const linked = Object.keys(p.portLinks).length + Object.keys(p.rackLinks).length > 0;
  const material = materialCells(p, catalog, table, t);
  const list = (title: string, cells: CircuitCell[][], cols: number[]) => ({
    title,
    sheets: cells.length > 1 ? tableSheets(p, { title, cells, cols, empty: '', tr, meta }) : [],
  });

  const noRoute = rows.filter((r) => r.lengthMm === null).length;
  const noType = rows.filter((r) => !r.cableType).length;
  const over = cableSizing(p, { ...opts, cables: rows }).rows.filter(
    (r) => r.load.status === 'over' || r.drop.status === 'over',
  ).length;
  const total = rows.reduce((n, r) => n + (r.lengthMm ?? 0), 0);
  return dossierSheets(
    p,
    [
      {
        title: t('dossier.floors'),
        sheets: allFloorDrawings(p, preferred, byCode, labels, t).map((d) => d.sheet),
      },
      {
        title: t('dossier.earthing'),
        sheets: allFloorDrawings(p, { ...preferred, trade: 'earthing' }, byCode, labels, t).map(
          (d) => d.sheet,
        ),
      },
      { title: t('dossier.panels'), sheets: allPanelDocs(p, opts, t) },
      {
        title: t('dossier.racks'),
        sheets: linked ? rackSheets(p, patchListOf(p, rows, byCode), t) : [],
      },
      list(t('cables.title'), cableRows(table, t), CABLE_COLS),
      list(t('dossier.material'), material, BOM_COLS),
    ],
    {
      facts: [
        t('dossier.counts', {
          floors: p.floorOrder.length,
          panels: Object.keys(p.panels).length,
          cables: rows.length,
        }),
        t('dossier.length', { m: metres(total) }),
      ],
      open: [
        ...(noRoute ? [t('dossier.noRoute', { count: noRoute })] : []),
        ...(noType ? [t('dossier.noType', { count: noType })] : []),
        ...(over ? [t('dossier.over', { count: over })] : []),
        t('dossier.scope'),
      ],
    },
    tr,
    meta,
  );
}
