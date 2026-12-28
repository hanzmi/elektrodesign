import { type Id, type Project, SOCKET_LOADS } from '@ed/core';
import type { ItemOf } from './led';

/**
 * Odhad zatížení zásuvky podle zvoleného typu; null = není to zásuvka nebo typ chybí. Stejný typ
 * na více zásuvkách jednoho hnízda je jedna zátěž, dělí se mezi ně rovným dílem.
 */
export function socketLoad(
  p: Project,
  itemOf: ItemOf,
  id: Id,
): { watts: number; demandFactor: number } | null {
  const d = p.devices[id];
  if (!d?.socketLoad || itemOf(d.catalogCode)?.category !== 'socket') return null;
  const frame = d.placement.kind === 'assembly' ? p.assemblies[d.placement.assemblyId] : undefined;
  const same = frame?.members.filter((m) => {
    const x = p.devices[m];
    return x && x.socketLoad === d.socketLoad && itemOf(x.catalogCode)?.category === 'socket';
  }).length;
  const { powerW, demandFactor } = SOCKET_LOADS[d.socketLoad];
  return { watts: powerW / (same || 1), demandFactor };
}
