import type { Project } from '@ed/core';
import { type EarthCutProposal, proposeEarthCut } from '@ed/electrical';

/** Navrhne dělení vodiče mimo hlavní vlákno. Vrácená funkce výpočet zruší a výsledek nepřijde. */
export function startEarthCut(
  p: Project,
  material: string,
  done: (v: EarthCutProposal) => void,
): () => void {
  let worker: Worker | null = null;
  let open = true;
  const close = () => {
    open = false;
    worker?.terminate();
  };
  const finish = (v: EarthCutProposal) => {
    if (!open) return;
    close();
    done(v);
  };
  const here = () => open && finish(proposeEarthCut(p, material));
  try {
    worker = new Worker(new URL('./earthCut.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ proposal?: EarthCutProposal }>) =>
      e.data.proposal ? finish(e.data.proposal) : here();
    worker.onerror = here;
    worker.postMessage({ project: p, material });
  } catch {
    here();
  }
  return close;
}
