import type { Id, Project } from '@ed/core';
import {
  type CableTable,
  type RoutedCable,
  type RoutingOptions,
  cableTable,
  circuitRoutes,
  routeAll,
} from '@ed/electrical';

export { edgeOccupancy } from '@ed/electrical';
import { loadBuiltinProfile } from '@ed/rules';
import { lastResult } from '../lastResult';
import type { CatalogItem } from '@ed/catalog';
import { useCatalog } from '../catalog';
import { cableColors } from './cable-colors';
import { useProjectStore } from '../store';

/** Klíč kabelu: prvek, druh a port (slaboproud má kabel na každý port). */
export const cableKey = (deviceId: Id, kind: RoutedCable['kind'], port = 0) =>
  `${deviceId}#${kind}#${port}`;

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

function computeRoutes(p: Project, opts: RoutingOptions) {
  const list = routeAll(p, opts);
  return { list, byKey: new Map(list.map((c) => [cableKey(c.deviceId, c.kind, c.port), c])) };
}
export const routedFor = lastResult(computeRoutes);
export const tableFor = lastResult((p: Project, opts: RoutingOptions) =>
  cableTable(p, opts, routedFor(p, opts).list),
);

export function useCables(): { list: RoutedCable[]; byKey: Map<string, RoutedCable> } {
  const p = useProjectStore((s) => s.project);
  const opts = useRoutingOptions();
  return routedFor(p, opts);
}
export function useCableTable(): CableTable {
  const p = useProjectStore((s) => s.project);
  const opts = useRoutingOptions();
  return tableFor(p, opts);
}

export const metres = (mm: number) =>
  (mm / 1000).toLocaleString('cs-CZ', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const routesOf = lastResult((project: Project, opts: RoutingOptions, preview: boolean) => {
  const { list: cables, byKey } = (preview ? computeRoutes : routedFor)(project, opts);
  return {
    project,
    cables: byKey,
    routes: circuitRoutes(project, opts, cables),
    colors: cableColors(project, cables, 'circuit'),
  };
});
/**
 * Trasy zásuvkových obvodů pro otevřený panel Kabelové trasy: rozpracovaný návrh, jinak současný
 * stav; null = panel je zavřený.
 */
export function useCircuitRoutes() {
  const project = useProjectStore((s) =>
    s.autoRouteOpen ? (s.routePlan?.preview ?? s.project) : null,
  );
  const opts = useRoutingOptions();
  const preview = useProjectStore((s) => !!s.routePlan?.preview);
  return project ? routesOf(project, opts, preview) : null;
}
