import type { Project } from '@ed/core';
import type { CableTable, RoutingOptions } from '@ed/electrical';
import type { Finding } from '@ed/rules';
import {
  type AnalysisRequest,
  type AnalysisResponse,
  type Cables,
  type Snapshot,
  deltaOf,
  indexCables,
} from './engine';

export interface AnalysisInput extends Snapshot {
  opts: RoutingOptions;
}
interface Computed<T> {
  project: Project;
  opts: RoutingOptions;
  value: T;
}
export interface AnalysisState {
  /** Worker nejde spustit nebo selhal; počítá se v hlavním vlákně. */
  failed: boolean;
  cables: Computed<Cables> | null;
  table: Computed<CableTable> | null;
  findings: Computed<Finding[]> | null;
}

export type AnalysisWorker = Pick<Worker, 'postMessage' | 'terminate'> & {
  onmessage: ((e: MessageEvent<AnalysisResponse>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  onmessageerror: ((e: MessageEvent) => void) | null;
};

/** Strana editoru: posílá změny, drží poslední výsledky a zahazuje odpovědi na starší stav. */
export function createAnalysis(
  start: () => AnalysisWorker,
  /** Hotový výsledek pro současný stav (naplní mezipaměť synchronních výpočtů). */
  onResult: (stage: 'cables' | 'table', state: AnalysisState) => void = () => {},
) {
  let state: AnalysisState = { failed: false, cables: null, table: null, findings: null };
  let worker: AnalysisWorker | null = null;
  let last: AnalysisInput | null = null;
  let id = 0;
  const listeners = new Set<() => void>();
  const set = (next: Partial<AnalysisState>) => {
    state = { ...state, ...next };
    for (const l of listeners) l();
  };
  const fail = () => {
    worker?.terminate();
    worker = null;
    set({ failed: true });
  };
  const receive = (r: AnalysisResponse) => {
    if (r.id !== id || !last) return;
    const { project, opts } = last;
    if (r.stage === 'error') return fail();
    if (r.stage === 'cables') set({ cables: { project, opts, value: indexCables(r.value) } });
    else if (r.stage === 'table') set({ table: { project, opts, value: r.value } });
    else return set({ findings: { project, opts, value: r.value } });
    onResult(r.stage, state);
  };
  return {
    state: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    request(input: AnalysisInput) {
      if (state.failed || (last?.project === input.project && last.opts === input.opts)) return;
      try {
        if (!worker) {
          worker = start();
          worker.onmessage = (e) => receive(e.data);
          worker.onerror = fail;
          worker.onmessageerror = fail;
        }
        const request: AnalysisRequest = { id: ++id, delta: deltaOf(last, input) };
        last = input;
        worker.postMessage(request);
      } catch {
        fail();
      }
    },
  };
}
