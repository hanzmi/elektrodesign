import type { Project } from '@ed/core';
import { lineCost } from './cost';
import { foundationRows } from './foundation-report';
import type { BomLine } from './project-bom';

/** Změna jednoho řádku výkazu základů, uzemnění a potrubí; null = řádek v tom stavu není. */
export interface PurchaseChange {
  key: string;
  line: BomLine;
  before: PurchaseFigures | null;
  after: PurchaseFigures | null;
  buyDelta: number;
  /** null = v některém stavu chybí cena. */
  costDeltaCents: number | null;
}
export interface PurchaseFigures {
  qty: number;
  buyQty: number;
  costCents: number | null;
}

const PARTS = [
  ...['foundation', 'earthwork', 'pipework', 'routes', 'routeEdges', 'routeNodes', 'units'],
  ...['walls', 'wallNodes', 'floors', 'materialPricesCzk', 'costItems', 'costSettings'],
] as const;

type Rows = Map<string, { line: BomLine; figures: PurchaseFigures }>;
/** Projekt se po změně nepřepisuje, proto jde výkaz jednoho stavu použít znovu. */
const known = new WeakMap<Project, Rows>();
function read(p: Project): Rows {
  const old = known.get(p);
  if (old) return old;
  const rows: Rows = new Map(
    foundationRows(p).map((line) => {
      const { qty, buyQty, costCents } = lineCost(p, line);
      return [line.key, { line, figures: { qty, buyQty, costCents } }];
    }),
  );
  known.set(p, rows);
  return rows;
}

/** Co se změní na nákupu mezi dvěma stavy projektu; počítá stejný výkaz jako obrazovka. */
export function purchaseDiff(a: Project, b: Project): PurchaseChange[] {
  if (PARTS.every((k) => a[k as keyof Project] === b[k as keyof Project])) return [];
  const [from, to] = [read(a), read(b)];
  return [...new Set([...from.keys(), ...to.keys()])].sort().flatMap((key) => {
    const before = from.get(key)?.figures ?? null;
    const after = to.get(key)?.figures ?? null;
    if (JSON.stringify(before) === JSON.stringify(after)) return [];
    const cents = [before ? before.costCents : 0, after ? after.costCents : 0];
    return [
      {
        ...{ key, line: (to.get(key) ?? from.get(key))!.line, before, after },
        buyDelta: Math.round(((after?.buyQty ?? 0) - (before?.buyQty ?? 0)) * 1000) / 1000,
        costDeltaCents: cents.includes(null) ? null : cents[1]! - cents[0]!,
      },
    ];
  });
}
