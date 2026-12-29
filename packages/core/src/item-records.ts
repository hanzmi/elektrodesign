import type { Id } from './ids';
import type { Invoice, Project } from './model';
import type { DiaryEntry } from './site';

export interface ItemRecords {
  invoices: Invoice[];
  entries: DiaryEntry[];
}

/** Doklady a zápisy deníku ke každé položce rozpočtu (klíč řádku výkazu). Každý právě jednou. */
export function itemRecords(p: Project): Map<string, ItemRecords> {
  const out = new Map<string, ItemRecords>();
  const at = (key: string) => {
    const found = out.get(key) ?? { invoices: [], entries: [] };
    out.set(key, found);
    return found;
  };
  for (const invoice of p.invoices ?? [])
    for (const key of new Set(invoice.allocations?.map((a) => a.key)))
      at(key).invoices.push(invoice);
  for (const entry of p.diary ?? []) {
    const keys = [...(entry.jobs ?? []), ...(entry.goods ?? [])].flatMap((x) => x.itemKey ?? []);
    for (const key of new Set(keys)) at(key).entries.push(entry);
  }
  return out;
}

/** Zápisy, které na doklad odkazují. */
export const invoiceEntries = (p: Project, invoiceId: Id): DiaryEntry[] =>
  (p.diary ?? []).filter(
    (e) => e.invoiceIds.includes(invoiceId) || e.goods?.some((g) => g.invoiceId === invoiceId),
  );
