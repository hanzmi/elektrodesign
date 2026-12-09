import type { Id, Project } from '@ed/core';
import type { RoutedCable } from './route';

/** Kolik kabelů vede každou hranou trasy (i částečně); kabel se na hraně počítá jednou. */
export function edgeOccupancy(cables: readonly RoutedCable[]): Map<Id, number> {
  const out = new Map<Id, number>();
  for (const c of cables) for (const e of new Set(c.edgeIds)) out.set(e, (out.get(e) ?? 0) + 1);
  return out;
}

/** Hrany, kterými vede víc kabelů, než je jejich zadaná kapacita (bez kapacity nikdy). */
export function overfullEdges(p: Project, cables: readonly RoutedCable[]): Set<Id> {
  const out = new Set<Id>();
  for (const [id, used] of edgeOccupancy(cables)) {
    const max = p.routeEdges[id]?.maxCables ?? null;
    if (max !== null && used > max) out.add(id);
  }
  return out;
}
