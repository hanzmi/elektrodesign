import { type Catalog, DEFAULT_CATALOG_CZ } from '@ed/catalog';
import type { Project } from '@ed/core';
import { type RoutingOptions, bomTotals, cableTable, projectBom } from '@ed/electrical';
import { detail } from './mcpData';
import { scopedOptions } from './mcpProducts';

/** Nálezy, délky a náklady jednoho stavu projektu. */
type Finding = {
  code: string;
  severity: string;
  description: string;
  recommendation?: string | undefined;
  [key: string]: unknown;
};
interface Evaluation {
  findings: Map<string, Finding>;
  cables: { count: number; unknown: number; totalMm: number };
  cost: { materialCzk: number; workCzk: number; totalCzk: number; unpriced: number };
}

/** Shodný nález před změnou a po ní má stejný klíč. */
export const findingKey = (f: Record<string, unknown>) =>
  JSON.stringify([
    f['code'],
    f['severity'],
    f['entity'],
    f['deviceId'],
    f['panelDeviceId'],
    f['kind'],
    f['port'],
    f['ruleId'],
    f['params'],
  ]);

function evaluate(p: Project, opts: RoutingOptions, items: Catalog['items']): Evaluation {
  const report = detail(p, 'validate_project', {}, opts, true) as unknown as {
    findings: Finding[];
  };
  const table = cableTable(p, opts);
  const totals = bomTotals(p, projectBom(p, { ...DEFAULT_CATALOG_CZ, items }, table).lines);
  return {
    findings: new Map(report.findings.map((f) => [findingKey(f), f])),
    cables: {
      count: table.rows.length,
      unknown: table.rows.filter((c) => c.lengthMm === null).length,
      totalMm: table.rows.reduce((sum, c) => sum + (c.lengthMm ?? 0), 0),
    },
    cost: {
      materialCzk: totals.materialCents / 100,
      workCzk: totals.workCents / 100,
      totalCzk: totals.totalCents / 100,
      unpriced: totals.unpriced,
    },
  };
}

const counts = ({ findings }: Evaluation) => {
  const of = (severity: string) =>
    [...findings.values()].filter((f) => f.severity === severity).length;
  return { error: of('error'), warning: of('warning'), info: of('info') };
};
const figures = (e: Evaluation) => ({ findings: counts(e), cables: e.cables, cost: e.cost });
export type Figures = ReturnType<typeof figures>;

export interface Comparison {
  before: Figures;
  after: Figures;
}

/** Nálezů může být v jedné alternativě hodně, zbytek ukáže validate_project po schválení. */
const LIST = 20;
const listed = (rows: Finding[]) => ({
  total: rows.length,
  items: rows.slice(0, LIST).map(({ description, recommendation, ...place }) => ({
    ...place,
    cause: description,
    // chybějící oprava je přiznaná, nic se nedomýšlí
    fix: recommendation ?? null,
  })),
});

/** Porovná výsledky s výchozím stavem; ten se počítá jen jednou. */
export function comparator(base: Project, opts: RoutingOptions, items: Catalog['items']) {
  const before = evaluate(base, opts, items);
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    base: figures(before),
    result(state: Project) {
      const after = evaluate(state, scopedOptions(opts, base, state), items);
      const only = (a: Evaluation, b: Evaluation) =>
        [...a.findings].filter(([key]) => !b.findings.has(key)).map(([, f]) => f);
      return {
        ...figures(after),
        change: {
          cablesMm: after.cables.totalMm - before.cables.totalMm,
          materialCzk: round(after.cost.materialCzk - before.cost.materialCzk),
          workCzk: round(after.cost.workCzk - before.cost.workCzk),
          totalCzk: round(after.cost.totalCzk - before.cost.totalCzk),
        },
        introduced: listed(only(after, before)),
        resolved: listed(only(before, after)),
      };
    },
  };
}
