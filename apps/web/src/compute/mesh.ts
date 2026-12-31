import type { Id, Project } from '@ed/core';
import { type MeshProposal, proposeLayer } from '@ed/geometry';

/** Navrhne pokládku mimo hlavní vlákno. Vrácená funkce výpočet zruší a výsledek už nepřijde. */
export function startMeshPlan(
  p: Project,
  layerId: Id,
  done: (v: MeshProposal) => void,
): () => void {
  let worker: Worker | null = null;
  let open = true;
  const finish = (v: MeshProposal) => {
    if (!open) return;
    close();
    done(v);
  };
  const close = () => {
    open = false;
    worker?.terminate();
  };
  const here = () => open && finish(proposeLayer(p, layerId));
  try {
    worker = new Worker(new URL('./mesh.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ proposal?: MeshProposal }>) =>
      e.data.proposal ? finish(e.data.proposal) : here();
    worker.onerror = here;
    // základy závisejí jen na těchto částech projektu, zbytek se do workeru nekopíruje
    const { foundation, floors, floorOrder, walls, wallNodes, rooms } = p;
    worker.postMessage({
      project: { foundation, floors, floorOrder, walls, wallNodes, rooms },
      layerId,
    });
  } catch {
    here();
  }
  return close;
}
