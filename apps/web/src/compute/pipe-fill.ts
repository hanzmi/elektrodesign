import type { Project } from '@ed/core';
import { type PipeFill, proposePipeFill } from '@ed/geometry';
import { pipePrices } from '@ed/electrical';

export type PipeFillAsk = Parameters<typeof proposePipeFill>[1];

/**
 * Složí úsek potrubí mimo hlavní vlákno. Vrácená funkce výpočet zastaví a výsledek už nepřijde.
 * Kde worker není, spočítá se na místě.
 */
export function startPipeFill(
  p: Project,
  ask: PipeFillAsk,
  done: (v: PipeFill) => void,
  fail: (message: string) => void,
): () => void {
  let worker: Worker | null = null;
  let open = true;
  const close = () => {
    open = false;
    worker?.terminate();
  };
  const finish = (run: () => void) => {
    if (!open) return;
    close();
    run();
  };
  const here = () =>
    finish(() => {
      try {
        done(proposePipeFill(p, ask, pipePrices(p)));
      } catch (e) {
        fail((e as Error).message);
      }
    });
  try {
    worker = new Worker(new URL('./pipe-fill.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ fill?: PipeFill }>) => {
      const { fill } = e.data;
      if (fill) finish(() => done(fill));
      else here();
    };
    worker.onerror = here;
    worker.postMessage({ project: p, ask });
  } catch {
    here();
  }
  return close;
}
