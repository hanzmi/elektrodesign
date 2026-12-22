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
import { useMemo } from 'react';
import { useCatalog } from '../catalog';
import { cableColors } from './cable-colors';
import { useProjectStore } from '../store';

/** Klíč kabelu: prvek, druh a port (slaboproud má kabel na každý port). */
export const cableKey = (deviceId: Id, kind: RoutedCable['kind'], port = 0) =>
  `${deviceId}#${kind}#${port}`;

export function useRoutingOptions() {
  const ledReservePct = useProjectStore((s) => s.settings.ledReservePct ?? 10);
  const maxRcdCircuits = useProjectStore((s) => s.settings.maxRcdCircuits ?? 6);
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  const profile = useMemo(() => loadBuiltinProfile(p.rulesProfile), [p.rulesProfile]);
  return useMemo(
    () => ({
      itemOf: (c: string) => byCode.get(c) ?? null,
      profile,
      ledReservePct,
      maxRcdCircuits,
    }),
    [byCode, profile, ledReservePct, maxRcdCircuits],
  );
}

/**
 * Kabely projektu vedené po trasách (M4). Výpočet je čistá funkce modelu s vlastní memoizací
 * (posun prvku přepočítá jen jeho kabely), tady jen pro React podle identity projektu.
 */
export function useCables(): { list: RoutedCable[]; byKey: Map<string, RoutedCable> } {
  const p = useProjectStore((s) => s.project);
  const opts = useRoutingOptions();
  return useMemo(() => {
    const list = routeAll(p, opts);
    return { list, byKey: new Map(list.map((c) => [cableKey(c.deviceId, c.kind, c.port), c])) };
  }, [p, opts]);
}

export function useCableTable(): CableTable {
  const p = useProjectStore((s) => s.project);
  const opts = useRoutingOptions();
  return useMemo(() => cableTable(p, opts), [p, opts]);
}

export const metres = (mm: number) =>
  (mm / 1000).toLocaleString('cs-CZ', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const routesOf = (project: Project, opts: RoutingOptions) => {
  const cables = routeAll(project, opts);
  return {
    project,
    cables: new Map(cables.map((c) => [cableKey(c.deviceId, c.kind, c.port), c])),
    routes: circuitRoutes(project, opts, cables),
    colors: cableColors(project, cables, 'circuit'),
  };
};
/** Poslední výsledek sdílí panel i výkres (výpočet je čistá funkce projektu). */
let last: { project: Project; opts: RoutingOptions; value: ReturnType<typeof routesOf> } | null =
  null;

/**
 * Trasy zásuvkových obvodů pro otevřený panel Kabelové trasy: rozpracovaný návrh, jinak současný
 * stav; null = panel je zavřený.
 */
export function useCircuitRoutes() {
  const project = useProjectStore((s) =>
    s.autoRouteOpen ? (s.routePlan?.preview ?? s.project) : null,
  );
  const opts = useRoutingOptions();
  return useMemo(() => {
    if (!project) return null;
    if (last?.project !== project || last.opts !== opts)
      last = { project, opts, value: routesOf(project, opts) };
    return last.value;
  }, [project, opts]);
}
