import type { CatalogItem } from '@ed/catalog';
import { type Id, type Project, freezeState } from '@ed/core';
import {
  type CableTable,
  type RoutedCable,
  type RoutingOptions,
  cableTable,
  collectFindings,
  routeAll,
} from '@ed/electrical';
import { type Finding, loadBuiltinProfile } from '@ed/rules';
import { cableIssues } from '../findingText';
import { lastResult } from '../lastResult';

/** Výpočty editoru společné pro hlavní vlákno a Web Worker. Bez DOM a bez stavu aplikace. */

export interface Cables {
  list: RoutedCable[];
  byKey: Map<string, RoutedCable>;
}

/** Klíč kabelu: prvek, druh a port (slaboproud má kabel na každý port). */
export const cableKey = (deviceId: Id, kind: RoutedCable['kind'], port = 0) =>
  `${deviceId}#${kind}#${port}`;

export const indexCables = (list: RoutedCable[]): Cables => ({
  list,
  byKey: new Map(list.map((c) => [cableKey(c.deviceId, c.kind, c.port), c])),
});

/** Nálezy projektu včetně nálezů jednotlivých kabelů. */
export function findingsOf(p: Project, opts: RoutingOptions, rows: CableTable['rows']): Finding[] {
  const all = collectFindings(p, { ...opts, cables: rows });
  for (const c of rows)
    for (const { code, severity } of cableIssues(c))
      all.push({
        ruleId: 'CABLE',
        code,
        params: { label: c.id },
        entity: { kind: 'device', id: c.deviceId },
        severity,
      });
  return all;
}

export interface Limits {
  ledReservePct: number;
  maxRcdCircuits: number;
}
export type ComputeOptions = RoutingOptions & Limits;

export interface Snapshot {
  project: Project;
  byCode: ReadonlyMap<string, CatalogItem>;
  limits: Limits;
}

/** Rozdíl proti předchozímu stavu: jen kolekce s jinou identitou. */
export interface Delta {
  changed: Partial<Project>;
  removed: (keyof Project)[];
  items: CatalogItem[] | null;
  limits: Limits;
}

export function deltaOf(previous: Snapshot | null, next: Snapshot): Delta {
  const before = previous?.project;
  const keys = Object.keys(next.project) as (keyof Project)[];
  return {
    changed: Object.fromEntries(
      keys.filter((k) => !before || before[k] !== next.project[k]).map((k) => [k, next.project[k]]),
    ),
    removed: before
      ? (Object.keys(before) as (keyof Project)[]).filter((k) => !Object.hasOwn(next.project, k))
      : [],
    items: previous?.byCode === next.byCode ? null : [...next.byCode.values()],
    limits: next.limits,
  };
}

const profileFor = lastResult(loadBuiltinProfile);

/**
 * Kopie projektu ve workeru. Nezměněné kolekce si nechávají identitu, takže platí i mezipaměť
 * grafu tras; po posunu prvku se nepočítá celý znovu.
 */
export class Mirror {
  #project = {} as Project;
  #byCode: ReadonlyMap<string, CatalogItem> = new Map();

  apply(delta: Delta): { project: Project; opts: ComputeOptions } {
    const project = { ...this.#project, ...delta.changed };
    for (const key of delta.removed) delete project[key];
    this.#project = freezeState(project);
    if (delta.items) this.#byCode = new Map(delta.items.map((i) => [i.code, i]));
    const byCode = this.#byCode;
    return {
      project,
      opts: {
        itemOf: (code) => byCode.get(code) ?? null,
        profile: profileFor(project.rulesProfile),
        ...delta.limits,
      },
    };
  }
}

export interface AnalysisRequest {
  id: number;
  delta: Delta;
}
export type AnalysisResponse =
  | { id: number; stage: 'cables'; value: RoutedCable[] }
  | { id: number; stage: 'table'; value: CableTable }
  | { id: number; stage: 'findings'; value: Finding[] }
  | { id: number; stage: 'error'; message: string };

/**
 * Přepočet po stupních. Mezi stupni pustí ke slovu další zprávy; přišel-li mezitím novější stav,
 * zbytek starého přepočtu se zahodí.
 */
export function createAnalyzer(
  post: (response: AnalysisResponse) => void,
  pause: () => Promise<void> = () => new Promise((done) => setTimeout(done)),
) {
  const mirror = new Mirror();
  let latest = 0;
  return async ({ id, delta }: AnalysisRequest): Promise<void> => {
    latest = id;
    try {
      const { project, opts } = mirror.apply(delta);
      await pause();
      if (id !== latest) return;
      const cables = routeAll(project, opts);
      post({ id, stage: 'cables', value: cables });
      await pause();
      if (id !== latest) return;
      const table = cableTable(project, opts, cables);
      post({ id, stage: 'table', value: table });
      await pause();
      if (id !== latest) return;
      post({ id, stage: 'findings', value: findingsOf(project, opts, table.rows) });
    } catch (error) {
      post({ id, stage: 'error', message: String(error) });
    }
  };
}
