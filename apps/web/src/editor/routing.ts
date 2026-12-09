import type { Id } from '@ed/core';
import { type CableTable, type RoutedCable, cableTable, routeAll } from '@ed/electrical';

export { edgeOccupancy } from '@ed/electrical';
import { loadBuiltinProfile } from '@ed/rules';
import { useMemo } from 'react';
import { useCatalog } from '../catalog';
import { useProjectStore } from '../store';

/** Klíč kabelu: prvek a druh (silový / sběrnice). */
export const cableKey = (deviceId: Id, kind: RoutedCable['kind']) => `${deviceId}#${kind}`;

export function useRoutingOptions() {
  const p = useProjectStore((s) => s.project);
  const { byCode } = useCatalog();
  const profile = useMemo(() => loadBuiltinProfile(p.rulesProfile), [p.rulesProfile]);
  return useMemo(
    () => ({ itemOf: (c: string) => byCode.get(c) ?? null, profile }),
    [byCode, profile],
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
    return { list, byKey: new Map(list.map((c) => [cableKey(c.deviceId, c.kind), c])) };
  }, [p, opts]);
}

export function useCableTable(): CableTable {
  const p = useProjectStore((s) => s.project);
  const opts = useRoutingOptions();
  return useMemo(() => cableTable(p, opts), [p, opts]);
}

export const metres = (mm: number) =>
  (mm / 1000).toLocaleString('cs-CZ', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
