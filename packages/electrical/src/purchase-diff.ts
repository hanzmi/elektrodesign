import type { Project } from '@ed/core';
import { lineCost } from './cost';
import { foundationRows } from './foundation-report';
import { type BomLine, finishLines, roofLines } from './project-bom';

/** Změna jednoho řádku výkazu základů, uzemnění, potrubí, povrchů a střechy; null = řádek v tom stavu není. */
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

const MONEY = ['materialPricesCzk', 'costItems', 'costSettings', 'priceInfo'] as const;
/** Skupiny výkazu s údaji, na kterých závisí; beze změny údajů se skupina nepočítá. */
const GROUPS: { parts: readonly (keyof Project)[]; lines: (p: Project) => BomLine[] }[] = [
  {
    parts: [
      ...(['foundation', 'earthwork', 'pipework', 'routes', 'routeEdges'] as const),
      ...(['routeNodes', 'units', 'walls', 'wallNodes', 'floors', ...MONEY] as const),
    ],
    lines: foundationRows,
  },
  {
    parts: ['rooms', 'walls', 'wallNodes', 'openings', 'floors', 'visual', ...MONEY],
    lines: finishLines,
  },
  { parts: ['roofs', 'walls', 'wallNodes', 'floors', ...MONEY], lines: roofLines },
];

type Rows = Map<string, { line: BomLine; figures: PurchaseFigures }>;
/** Projekt se po změně nepřepisuje, proto jde výkaz jednoho stavu použít znovu. */
const known = GROUPS.map(() => new WeakMap<Project, Rows>());
function read(p: Project, group: number): Rows {
  const old = known[group]!.get(p);
  if (old) return old;
  const rows: Rows = new Map(
    GROUPS[group]!.lines(p).map((line) => {
      const { qty, buyQty, costCents } = lineCost(p, line);
      return [line.key, { line, figures: { qty, buyQty, costCents } }];
    }),
  );
  known[group]!.set(p, rows);
  return rows;
}

/** Co se změní na nákupu mezi dvěma stavy projektu; počítá stejný výkaz jako obrazovka. */
export function purchaseDiff(a: Project, b: Project): PurchaseChange[] {
  return GROUPS.flatMap(({ parts }, i) =>
    parts.every((k) => a[k] === b[k]) ? [] : changes(read(a, i), read(b, i)),
  );
}
function changes(from: Rows, to: Rows): PurchaseChange[] {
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
