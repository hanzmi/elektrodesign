import type { ImportProposal } from '@ed/import';

/** Požadavek na rozpoznání obrázku ve Web Workeru (raster.worker.ts). */
export interface RasterRequest {
  id: number;
  /** RGBA pixely obrázku (předává se, nekopíruje). */
  rgba: ArrayBuffer;
  width: number;
  height: number;
  /** Bez měřítka jen maska stěn (náhled v px). */
  mmPerPx: number | null;
  kernelPx?: number;
  thicknessesMm?: number[];
}

export interface RasterInfo {
  /** Tloušťky stěn v mm (zaokrouhlené na 5 mm) nebo zadané skladby; bez měřítka prázdné. */
  thicknessesMm: number[];
  kernelPx: number;
  wallsPx: number[];
}

export type RasterResponse =
  | { id: number; mask: Uint8Array; info: RasterInfo; proposal: ImportProposal | null }
  | { id: number; error: string };

let worker: Worker | null = null;
let seq = 0;

/**
 * Rozpozná stěny v obrázku (plátno) ve sdíleném Web Workeru. Starší nedokončené požadavky
 * se neruší, jen se jejich výsledek zahodí – volající bere jen poslední odpověď.
 */
export function analyzeRaster(
  canvas: HTMLCanvasElement,
  opts: { mmPerPx: number | null; kernelPx?: number; thicknessesMm?: number[] },
): Promise<RasterResponse> {
  worker ??= new Worker(new URL('./raster.worker.ts', import.meta.url), { type: 'module' });
  const w = worker;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const id = ++seq;
  const req: RasterRequest = {
    id,
    rgba: img.data.buffer,
    width: canvas.width,
    height: canvas.height,
    mmPerPx: opts.mmPerPx,
    ...(opts.kernelPx ? { kernelPx: opts.kernelPx } : {}),
    ...(opts.thicknessesMm?.length ? { thicknessesMm: opts.thicknessesMm } : {}),
  };
  return new Promise((resolve) => {
    const onMessage = (e: MessageEvent<RasterResponse>) => {
      if (e.data.id !== id) return;
      w.removeEventListener('message', onMessage);
      resolve(e.data);
    };
    w.addEventListener('message', onMessage);
    w.postMessage(req, [req.rgba]);
  });
}

/** Je výsledek ten poslední vyžádaný? (ostatní jsou zastaralé) */
export const isLatestRaster = (id: number) => id === seq;
