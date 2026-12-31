import { type AccessRights, type SharePart, onlyWritable } from '@ed/core';
import { create } from 'zustand';
import type { SiteTab } from './navigate';
import { useProjectStore } from './store';

/** Práva k otevřené stavbě; null = není sdílená, nebo je uživatel její správce. */
export const useAccess = create<{
  rights: AccessRights | null;
  /** Proč poslední krok neprošel; ukáže se v pruhu nad stavbou ve všech pohledech. */
  refused: string | null;
}>(() => ({ rights: null, refused: null }));
export function setAccess(rights: AccessRights | null) {
  const limited = rights?.admin ? null : rights;
  const check = limited && onlyWritable(limited);
  useProjectStore.getState().history.guard =
    check &&
    ((before, after) => {
      let refused: string | null = null;
      try {
        check(before, after);
      } catch (e) {
        refused = (e as Error).message;
        throw e;
      } finally {
        useAccess.setState({ refused });
      }
    });
  useAccess.setState({ rights: limited, refused: null });
}
export const useCanSee = (part: SharePart) => useAccess((s) => s.rights?.[part] !== 'none');

const TAB_PART: Record<SiteTab, SharePart> = {
  overview: 'records',
  tenders: 'money',
  contracts: 'money',
  contacts: 'records',
  stages: 'records',
  budget: 'money',
  costs: 'money',
  entries: 'records',
  photos: 'records',
  inspections: 'records',
  defects: 'records',
  care: 'records',
  labels: 'plan',
};
/** Části Řízení, které uživatel smí vidět. */
export function useSiteTabs<T extends SiteTab>(tabs: readonly T[]): readonly T[] {
  const rights = useAccess((s) => s.rights);
  return rights ? tabs.filter((k) => rights[TAB_PART[k]] !== 'none') : tabs;
}
