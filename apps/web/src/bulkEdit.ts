import type { Id, Project } from '@ed/core';
import { type BulkField, type BulkValues, type ItemOf, bulkFits, bulkSource } from '@ed/electrical';
import { create } from 'zustand';
import { useProjectStore } from './store';

/** Prvek, ze kterého se kopírují vlastnosti, a rozepsaná hromadná úprava výběru. */
export const useBulkStore = create<{
  source: Id | null;
  draft: BulkValues;
  /** Zamčené prvky a rámečky, které výběr obdélníkem vynechal. */
  skipped: Id[];
  setDraft: (draft: BulkValues) => void;
}>((set) => ({ source: null, draft: {}, skipped: [], setDraft: (draft) => set({ draft }) }));

// úprava patří výběru: s jiným výběrem nebo jiným projektem zanikne, zúžení ji zachová
useProjectStore.subscribe((s, old) => {
  const { source, draft } = useBulkStore.getState();
  if (source && !s.project.devices[source]) useBulkStore.setState({ source: null });
  if (s.multi === old.multi) return;
  useBulkStore.setState({ skipped: [] });
  if (!Object.keys(draft).length) return;
  if (!s.multi.some((id) => old.multi.includes(id))) useBulkStore.setState({ draft: {} });
});

/** Vlastnosti zdroje, které mají smysl u všech cílů; výrobek se přenáší jen na výslovnou volbu. */
export function pasteFields(p: Project, itemOf: ItemOf, source: Id, ids: readonly Id[]) {
  const values = bulkSource(p, itemOf, source);
  const fits = (field: BulkField) =>
    field !== 'catalogCode' &&
    ids.every((id) => p.devices[id] && bulkFits(itemOf, p.devices[id], field));
  return Object.fromEntries(
    Object.entries(values).filter(([field]) => fits(field as BulkField)),
  ) as BulkValues;
}
/** Otevře pro cíle náhled vložených vlastností; nic nemění. */
export function pasteProperties(itemOf: ItemOf, ids: Id[]) {
  const { source } = useBulkStore.getState();
  if (!source) return;
  useProjectStore.setState({ multi: ids, selection: null, connectFor: null });
  const { project } = useProjectStore.getState();
  useBulkStore.setState({ draft: pasteFields(project, itemOf, source, ids) });
}
