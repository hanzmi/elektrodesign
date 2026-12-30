import {
  type Id,
  type Project,
  SITE_COST_KINDS,
  type SiteStage,
  contractPrice,
  contractSummary,
  diaryHours,
  stageSummaries,
} from '@ed/core';
import { type ActualRow, actualCosts, invoiceNet } from './cost';
import type { BomLine } from './project-bom';

/**
 * Skutečné výdaje stavby. Každá faktura se počítá jednou, ať na ni odkazuje kolik chce zápisů
 * a výdajů. Vlastní práce není peněžní výdaj, proto stojí zvlášť.
 */
export function siteSpending(p: Project) {
  const bills = p.invoices ?? [];
  const items = p.siteCosts?.items ?? [];
  const cash = items.filter((c) => !c.invoiceId);
  const sum = (list: { cents: number }[]) => list.reduce((n, c) => n + c.cents, 0);
  const invoiceCents = bills.reduce((n, i) => n + invoiceNet(p, i).net, 0);
  const cashCents = sum(cash);
  const hours = diaryHours(p.diary ?? []);
  const rate = p.siteCosts?.ownRateCents;
  return {
    invoiceCents,
    cashCents,
    totalCents: invoiceCents + cashCents,
    paidCents: bills.reduce((n, i) => n + i.paid, 0) + cashCents,
    /** Rozdělení podle druhu; výdaj z faktury je její část, ne peníze navíc. */
    kinds: SITE_COST_KINDS.flatMap((kind) => {
      const own = items.filter((c) => c.kind === kind);
      return own.length ? [{ kind, cents: sum(own) }] : [];
    }),
    ownHours: hours.own,
    paidHours: hours.paid,
    /** null = sazba není zadaná, hodiny se neoceňují. */
    ownWorkCents: rate === undefined ? null : Math.round(hours.own * rate),
  };
}

/**
 * Odhad dokončení: co je u položek rozpočtu ještě nevyfakturované. Překročená položka se
 * nepřičítá znovu, položka bez ceny se vypíše, protože odhad o ni nesmí mlčky zlevnit.
 */
export function costToFinish(p: Project, lines: readonly BomLine[]) {
  const { rows, unassignedCents, planCents } = actualCosts(p, lines, null, p.invoices ?? []);
  const spent = siteSpending(p);
  const planned = rows.filter((r) => r.line);
  const leftCents = planned.reduce((n, r) => n + Math.max(0, r.leftCents ?? 0), 0);
  return {
    planCents,
    leftCents,
    /** Vydáno i zbývající plán. */
    forecastCents: spent.totalCents + leftCents,
    overrun: planned.filter((r): r is ActualRow & { leftCents: number } => (r.leftCents ?? 0) < 0),
    unpriced: planned.filter((r) => r.leftCents === null),
    /** Částky faktur mimo rozpočet; mohou patřit k položkám, které odhad ještě počítá jako zbývající. */
    unassignedCents:
      unassignedCents + rows.filter((r) => !r.line).reduce((n, r) => n + r.billedCents, 0),
  };
}

export interface StageMoney {
  /** null = mimo etapy. */
  stage: SiteStage | null;
  planCents: number | null;
  contractedCents: number;
  billedCents: number;
  paidCents: number;
}
/**
 * Plán, smlouvy, faktury a placení po etapách v základu projektu. Faktura patří k etapě smlouvy,
 * jinak k jediné etapě, ve které ji uvádí deník. `unknown` = částky smluv bez sazby DPH.
 */
export function stageMoney(p: Project): { rows: StageMoney[]; unknown: number } {
  const row = (stage: SiteStage | null): StageMoney => ({
    stage,
    planCents: stage?.budgetCents ?? null,
    contractedCents: 0,
    billedCents: 0,
    paidCents: 0,
  });
  const rows = new Map<string | null, StageMoney>([[null, row(null)]]);
  const homes = new Map<Id, string>();
  for (const s of stageSummaries(p).stages) {
    rows.set(s.stage.id, row(s.stage));
    for (const bill of s.billIds) homes.set(bill, s.stage.id);
  }
  const at = (stageId: string | null | undefined) => rows.get(stageId ?? null) ?? rows.get(null)!;
  let unknown = 0;
  const known = (cents: number | null) => {
    if (cents === null) unknown += 1;
    return cents ?? 0;
  };
  for (const c of p.contracts ?? []) {
    if (!c.signedOn) continue;
    const own = at(c.stageId);
    own.contractedCents += known(contractPrice(p, c, contractSummary(p, c, '').totalCents));
    for (const x of c.payments) {
      if (x.paidOn) own.paidCents += known(contractPrice(p, c, x.cents));
      if (x.invoiceId && c.stageId) homes.set(x.invoiceId, c.stageId);
    }
  }
  for (const i of p.invoices ?? []) {
    const own = at(homes.get(i.id));
    const { net } = invoiceNet(p, i);
    own.billedCents += net;
    own.paidCents += Math.round((i.paid * net) / i.amount);
  }
  const [none, ...stages] = [...rows.values()];
  const empty = !none!.contractedCents && !none!.billedCents && !none!.paidCents;
  return { rows: empty ? stages : [...stages, none!], unknown };
}

export interface MaterialRow {
  key: string;
  name: string;
  unit: string;
  delivered: number;
  used: number;
  /** Záporný zůstatek = chybí zápis dodávky. */
  left: number;
  /** Naposledy zapsané uskladnění. */
  stored: string;
  /** Řádek bez množství, součet proto není úplný. */
  incomplete: boolean;
  /** Stejné množství ze stejné faktury ve více zápisech: možná zapsané dvakrát. */
  repeated: boolean;
}
const norm = (s: string) => s.trim().toLowerCase();
/** Nákup, spotřeba a zůstatek z denních zápisů, bez konceptů. Různé jednotky se nesčítají. */
export function materialBalance(p: Project): MaterialRow[] {
  const rows = new Map<string, MaterialRow>();
  const seen = new Set<string>();
  const entries = (p.diary ?? [])
    .filter((e) => !e.draft)
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const e of entries)
    for (const g of e.goods ?? []) {
      const key = JSON.stringify([g.itemKey ?? norm(g.name), norm(g.unit)]);
      let row = rows.get(key);
      if (!row) {
        row = {
          key,
          name: g.name,
          unit: g.unit,
          delivered: 0,
          used: 0,
          left: 0,
          stored: '',
          incomplete: false,
          repeated: false,
        };
        rows.set(key, row);
      }
      if (g.kind === 'stored') {
        row.stored = g.note || row.stored;
        continue;
      }
      if (g.qty === null) {
        row.incomplete = true;
        continue;
      }
      row[g.kind] += Math.round(g.qty * 1000);
      if (g.kind === 'delivered' && g.invoiceId) {
        const same = JSON.stringify([key, g.invoiceId, g.qty]);
        if (seen.has(same)) row.repeated = true;
        seen.add(same);
      }
    }
  return [...rows.values()].map((r) => ({
    ...r,
    delivered: r.delivered / 1000,
    used: r.used / 1000,
    left: (r.delivered - r.used) / 1000,
  }));
}

/** Položky faktury jako návrh dodávek; množství doklad v projektu nemá, doplní ho uživatel. */
export function invoiceDeliveries(p: Project, invoiceId: Id, lines: readonly BomLine[]) {
  const units = new Map(lines.map((l) => [l.key, l.unit]));
  const bill = p.invoices?.find((i) => i.id === invoiceId);
  const items = new Map((bill?.allocations ?? []).map((a) => [a.key, a.name]));
  return [...items]
    .filter(([key]) => !key.startsWith('work:'))
    .map(([itemKey, name]) => ({
      kind: 'delivered' as const,
      name,
      qty: null,
      unit: units.get(itemKey) ?? '',
      note: '',
      itemKey,
      invoiceId,
    }));
}
