import type { CatalogItem } from '@ed/catalog';
import type { Presentation, Project } from '@ed/core';
import type { ClipReply, ClipRequest } from './presentation.worker';

export type ClipInfo = Extract<ClipReply, { kind: 'ready' }>;
export interface ClipInput {
  project: Project;
  presentation: Presentation;
  assets: Record<string, Uint8Array>;
  items: CatalogItem[];
}
export interface ClipJob {
  retime: (presentation: Presentation) => void;
  /** Vyžádá snímek; když vlákno kreslí, počká jen poslední vyžádaný. */
  frame: (index: number) => void;
  export: (as: 'video' | 'frames') => void;
  /** Ukončí vlákno a tím uvolní všechno, co drží. */
  close: () => void;
}
/** Prezentace běží ve vlastním vlákně nad jednou podobou projektu. */
export function openClip(
  { project, presentation, assets, items }: ClipInput,
  on: (r: ClipReply) => void,
): ClipJob {
  const worker = new Worker(new URL('./presentation.worker.ts', import.meta.url), {
    type: 'module',
  });
  const now = Date.now();
  const send = (m: ClipRequest) => worker.postMessage(m);
  let drawing = false;
  let wanted: number | null = null;
  const next = () => {
    if (drawing || wanted === null) return;
    drawing = true;
    send({ kind: 'frame', index: wanted });
    wanted = null;
  };
  worker.onmessage = (e: MessageEvent<ClipReply>) => {
    if (e.data.kind === 'frame') {
      drawing = false;
      next();
    }
    on(e.data);
  };
  worker.onerror = (e) => on({ kind: 'error', message: e.message });
  send({ kind: 'open', project, presentation, assets, items, now });
  return {
    retime: (v) => {
      wanted = null;
      send({ kind: 'retime', presentation: v, now });
    },
    frame: (index) => {
      wanted = index;
      next();
    },
    export: (as) => send({ kind: 'export', as }),
    close: () => worker.terminate(),
  };
}
