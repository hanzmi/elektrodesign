import type { CatalogCategory, CatalogItem } from '@ed/catalog';
import { type Id, type Project, connectionOfDevice, defineCommand, sameAssembly } from '@ed/core';
import { applyBridge } from './connection-commands';
import { isPowered } from './connections';

/**
 * Zásuvky sloučené v jednom rámečku se připojují jednou: vedoucí člen nese připojení k obvodu,
 * ostatní zásuvky téhož druhu jsou na něj propojené uvnitř krabice (bez kabelu). Spínač nebo jiný
 * druh prvku v témže rámečku zůstává samostatně (jiný obvod).
 */
const BRIDGED: ReadonlySet<CatalogCategory> = new Set<CatalogCategory>(['socket', 'socket400']);

export interface AssemblyGroup {
  assemblyId: Id;
  leadId: Id;
  /** Ostatní členové skupiny (propojení na vedoucího). */
  memberIds: Id[];
  /** Členové, kteří propojení zatím nemají. */
  missing: Id[];
}

type ItemOf = (code: string) => CatalogItem | null;

/** Druh prvku pro propojení v rámečku: kategorie zásuvky s napájením, jinak null. */
export function bridgeCategory(item: CatalogItem | null): string | null {
  return item && BRIDGED.has(item.category) && isPowered(item) ? item.category : null;
}

/**
 * Skupiny zásuvek v rámečcích. Vedoucí je první člen (v pořadí rámečku) připojený mimo skupinu,
 * jinak první člen. `assemblyIds` omezí výpočet na dané rámečky.
 */
export function assemblyGroups(
  p: Project,
  itemOf: ItemOf,
  assemblyIds?: readonly Id[],
): AssemblyGroup[] {
  return groupsBy(
    p,
    (id) => {
      const d = p.devices[id];
      return bridgeCategory(d ? itemOf(d.catalogCode) : null);
    },
    assemblyIds,
  );
}

function groupsBy(
  p: Project,
  categoryOf: (id: Id) => string | null,
  assemblyIds?: readonly Id[],
): AssemblyGroup[] {
  const out: AssemblyGroup[] = [];
  const asms = Object.values(p.assemblies)
    .filter((a) => !assemblyIds || assemblyIds.includes(a.id))
    .sort((a, b) => a.id.localeCompare(b.id));
  for (const a of asms) {
    const byCat = new Map<string, Id[]>();
    for (const m of a.members) {
      const cat = categoryOf(m);
      if (cat) byCat.set(cat, [...(byCat.get(cat) ?? []), m]);
    }
    for (const group of byCat.values()) {
      if (group.length < 2) continue;
      const inGroup = (id: Id) => {
        const c = connectionOfDevice(p, id);
        return c?.to.kind === 'device' && group.includes(c.to.deviceId);
      };
      const lead = group.find((id) => connectionOfDevice(p, id) && !inGroup(id)) ?? group[0]!;
      const memberIds = group.filter((id) => id !== lead);
      out.push({
        assemblyId: a.id,
        leadId: lead,
        memberIds,
        missing: memberIds.filter((id) => !inGroup(id) || !sameAssembly(p, id, lead)),
      });
    }
  }
  return out;
}

/**
 * Propojí zásuvky rámečku, ve kterém je prvek (po sloučení do rámečku). Druhy prvků dodá volající
 * z katalogu (`bridgeCategory`); příkaz sám katalog nezná.
 */
export const syncAssemblyBridges = defineCommand<{
  deviceId: Id;
  categories: Record<string, string | null>;
}>('connection.syncAssemblyBridges', (d, p, ctx) => {
  const pl = d.devices[p.deviceId]?.placement;
  if (pl?.kind !== 'assembly') return;
  const groups = groupsBy(d as Project, (id) => p.categories[id] ?? null, [pl.assemblyId]);
  for (const g of groups) if (g.missing.length) applyBridge(d, ctx, g.leadId, g.missing);
});
