import {
  type AutoRoutePlan,
  type AutoRouteOptions,
  type RoutedCable,
  proposeRoutes,
  routeAll,
} from '@ed/electrical';
import { freezeState } from '@ed/core';
import type { AnalysisInput } from './analysis';
import { deltaOf } from './engine';
import { ids } from '../store';

export interface RoutePlanResult {
  plan: AutoRoutePlan;
  cables: RoutedCable[];
}
export type Phase = Parameters<NonNullable<AutoRouteOptions['progress']>>[0];
export type RoutePlanResponse = { phase: Phase } | RoutePlanResult | { error: string };

type PlanWorker = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;
const start = (): PlanWorker =>
  new Worker(new URL('./routePlan.worker.ts', import.meta.url), { type: 'module' });

/**
 * Návrh tras ve Web Workeru. Vrácená funkce výpočet zruší: worker se ukončí a výsledek už
 * nepřijde. Nejde-li worker spustit, spočítá se návrh v hlavním vlákně.
 */
export function startRoutePlan(
  input: AnalysisInput,
  done: (result: RoutePlanResult) => void,
  startWorker: () => PlanWorker = start,
  manualSocketCircuit?: string,
  progress?: (phase: Phase) => void,
  routesOnly = false,
): () => void {
  let worker: PlanWorker | null = null;
  let open = true;
  const close = () => {
    open = false;
    worker?.terminate();
  };
  const here = () => {
    if (!open) return;
    close();
    const plan = proposeRoutes(input.project, {
      ...input.opts,
      ids,
      manualSocketCircuit,
      routesOnly,
    });
    done({ plan, cables: routeAll(plan.preview, input.opts) });
  };
  try {
    worker = startWorker();
    worker.onmessage = (e: MessageEvent<RoutePlanResponse>) => {
      if (!open) return;
      if ('phase' in e.data) {
        progress?.(e.data.phase);
        return;
      }
      if ('error' in e.data) return here();
      close();
      freezeState(e.data.plan.preview);
      done(e.data);
    };
    worker.onerror = here;
    worker.postMessage({ ...deltaOf(null, input), manualSocketCircuit, routesOnly });
  } catch {
    here();
  }
  return close;
}
