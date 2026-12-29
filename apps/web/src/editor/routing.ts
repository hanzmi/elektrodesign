import type { Project } from '@ed/core';
import {
  type CableTable,
  type CableRow,
  type RoutingOptions,
  cableChanges,
  cableDetail,
  cableSizing,
  cableTable,
  circuitRoutes,
  routeAll,
} from '@ed/electrical';
import { type Finding, loadBuiltinProfile } from '@ed/rules';
import { useEffect, useSyncExternalStore } from 'react';
import type { CatalogItem } from '@ed/catalog';
import { useCatalog } from '../catalog';
import { type AnalysisInput, createAnalysis } from '../compute/analysis';
import { type Cables, findingsOf, indexCables } from '../compute/engine';
import type { RoutePlanResult } from '../compute/routePlan';
import { lastResult } from '../lastResult';
import { cableColors } from './cable-colors';
import { useProjectStore } from '../store';

export { edgeOccupancy } from '@ed/electrical';
export { cableKey } from '../compute/engine';

const profileFor = lastResult(loadBuiltinProfile);
export const routingOptionsFor = lastResult(
  (
    byCode: ReadonlyMap<string, CatalogItem>,
    profileId: Project['rulesProfile'],
    ledReservePct: number,
    maxRcdCircuits: number,
  ) => ({
    itemOf: (c: string) => byCode.get(c) ?? null,
    profile: profileFor(profileId),
    ledReservePct,
    maxRcdCircuits,
  }),
);
export function useRoutingOptions() {
  const ledReservePct = useProjectStore((s) => s.settings.ledReservePct ?? 10);
  const maxRcdCircuits = useProjectStore((s) => s.settings.maxRcdCircuits ?? 6);
  const profileId = useProjectStore((s) => s.project.rulesProfile);
  const { byCode } = useCatalog();
  return routingOptionsFor(byCode, profileId, ledReservePct, maxRcdCircuits);
}

const computeRoutes = (p: Project, opts: RoutingOptions) => indexCables(routeAll(p, opts));
export const routedFor = lastResult(computeRoutes);
export const tableFor = lastResult((p: Project, opts: RoutingOptions) =>
  cableTable(p, opts, routedFor(p, opts).list),
);
const findingsFor = lastResult((p: Project, opts: RoutingOptions) =>
  findingsOf(p, opts, tableFor(p, opts).rows),
);

/**
 * Kabely a tabulka přesně pro současný stav. Pro pohledy a dialogy s čísly k exportu; je-li
 * výsledek z workeru hotový, vezme se odtud.
 */
export function useCables(): Cables {
  const p = useProjectStore((s) => s.project);
  const opts = useRoutingOptions();
  return routedFor(p, opts);
}
export function useCableTable(): CableTable {
  const p = useProjectStore((s) => s.project);
  const opts = useRoutingOptions();
  return tableFor(p, opts);
}

const analysis = createAnalysis(
  () => new Worker(new URL('../compute/analysis.worker.ts', import.meta.url), { type: 'module' }),
  (stage, { cables, table }) => {
    if (stage === 'cables' && cables) routedFor.prime(cables.value, cables.project, cables.opts);
    if (stage === 'table' && table) tableFor.prime(table.value, table.project, table.opts);
  },
);

/**
 * Projekt, jehož přepočet by zdržel kreslení (měření v README). Menší se počítá rovnou, takže se
 * výsledek ukáže zároveň se změnou.
 */
export const isLargeProject = lastResult((p: Project) => {
  const cables = Object.keys(p.connections).length + Object.keys(p.busMembers).length;
  return (
    cables > 400 ||
    cables * (Object.keys(p.routeEdges).length + Object.keys(p.walls).length) > 60_000
  );
});

const NO_CABLES = indexCables([]);
const NO_TABLE: CableTable = { rows: [], totals: [] };
const NO_FINDINGS: Finding[] = [];

/** Než dorazí nový přepočet, zůstanou vidět dosavadní kabely prvků, které v projektu ještě jsou. */
const staleCables = lastResult((p: Project, old: Cables) =>
  old.list.every((c) => p.devices[c.deviceId] && p.devices[c.toDeviceId])
    ? old
    : indexCables(old.list.filter((c) => p.devices[c.deviceId] && p.devices[c.toDeviceId])),
);
const staleRows = lastResult((p: Project, old: CableTable) => ({
  ...old,
  rows: old.rows.filter((r) => p.devices[r.deviceId]),
}));

export function useAnalysisInput(): AnalysisInput {
  const project = useProjectStore((s) => s.project);
  const opts = useRoutingOptions();
  const { byCode } = useCatalog();
  const { ledReservePct, maxRcdCircuits } = opts;
  return { project, opts, byCode, limits: { ledReservePct, maxRcdCircuits } };
}

/** Velký projekt: vyžádá přepočet ve workeru a vrátí jeho stav. Null = počítat rovnou. */
function useWorkerAnalysis<K extends 'cables' | 'table' | 'findings'>(kind: K) {
  const input = useAnalysisInput();
  const failed = useSyncExternalStore(analysis.subscribe, () => analysis.state().failed);
  // jen vlastní část výsledku, ať tabulka a nálezy nepřekreslují celý půdorys
  const result = useSyncExternalStore(analysis.subscribe, () => analysis.state()[kind]);
  const large = !failed && isLargeProject(input.project);
  useEffect(() => {
    if (large) analysis.request(input);
  });
  const { project, opts } = input;
  /** Výsledky jiného projektu se nepoužijou ani jako dočasné. */
  const last = result?.project.id === project.id ? result : null;
  const settled = last?.project === project && last.opts === opts;
  return { project, opts, worker: large ? { last, settled } : null };
}

/** Kabely pro půdorys a vlastnosti; u velkého projektu chvíli dosavadní. */
export function useLiveCables(): Cables {
  const { project, opts, worker } = useWorkerAnalysis('cables');
  if (!worker) return routedFor(project, opts);
  const r = worker.last;
  if (!r) return NO_CABLES;
  return worker.settled ? r.value : staleCables(project, r.value);
}

export function useLiveCableTable(): CableTable {
  const { project, opts, worker } = useWorkerAnalysis('table');
  if (!worker) return tableFor(project, opts);
  const r = worker.last;
  if (!r) return NO_TABLE;
  return worker.settled ? r.value : staleRows(project, r.value);
}

/** Nálezy kontrol; `pending` = platí pro předchozí stav a nové se počítají. */
export function useFindingsState(): { findings: Finding[]; pending: boolean; ready: boolean } {
  const { project, opts, worker } = useWorkerAnalysis('findings');
  if (!worker) return { findings: findingsFor(project, opts), pending: false, ready: true };
  const r = worker.last;
  return { findings: r?.value ?? NO_FINDINGS, pending: !worker.settled, ready: !!r };
}
/** Nálezy kontrol projektu (M5c), přepočítané při každé změně modelu. */
export const useFindings = (): Finding[] => useFindingsState().findings;

export const metres = (mm: number) =>
  (mm / 1000).toLocaleString('cs-CZ', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const previewCables = lastResult(computeRoutes);
/** Kabely náhledu spočítal worker spolu s návrhem. */
export const primePreview = ({ plan, cables }: RoutePlanResult, opts: RoutingOptions) =>
  previewCables.prime(indexCables(cables), plan.preview, opts);

const sizingFor = lastResult((p: Project, opts: RoutingOptions, cables: CableRow[]) =>
  cableSizing(p, { itemOf: opts.itemOf, profile: opts.profile, cables }),
);
/** Podrobnosti kabelu; `rows` je tabulka, ze které řádek pochází. */
export function useCableDetail(row: CableRow, rows: CableRow[]) {
  const p = useProjectStore((s) => s.project);
  const opts = useRoutingOptions();
  const { itemOf, profile } = opts;
  return cableDetail(
    p,
    row,
    { itemOf, voltageV: profile.defaults.voltageV, cables: rows },
    sizingFor(p, opts, rows),
  );
}

const changesOf = lastResult(cableChanges);
/** Co rozpracovaný návrh tras udělá s délkami; null = návrh není. */
export function useRouteChanges() {
  const now = useLiveCables();
  const preview = useProjectStore((s) => s.routePlan?.preview);
  const opts = useRoutingOptions();
  return preview ? changesOf(now.list, previewCables(preview, opts).list) : null;
}

const routesOf = lastResult((project: Project, opts: RoutingOptions, cables: Cables) => ({
  project,
  cables: cables.byKey,
  routes: circuitRoutes(project, opts, cables.list),
  colors: cableColors(project, cables.list, 'circuit'),
}));
/**
 * Trasy zásuvkových obvodů pro otevřený panel Kabelové trasy: rozpracovaný návrh, jinak současný
 * stav; null = panel je zavřený.
 */
export function useCircuitRoutes() {
  const open = useProjectStore((s) => s.autoRouteOpen);
  const preview = useProjectStore((s) => s.routePlan?.preview);
  const { project, opts, worker } = useWorkerAnalysis('cables');
  if (!open) return null;
  if (preview) return routesOf(preview, opts, previewCables(preview, opts));
  if (!worker) return routesOf(project, opts, routedFor(project, opts));
  // kabely a projekt musí být ze stejného stavu, jinak by délky nesouhlasily
  const r = worker.last;
  return r ? routesOf(r.project, r.opts, r.value) : routesOf(project, opts, NO_CABLES);
}
