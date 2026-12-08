/// <reference lib="webworker" />
import { proposeRasterImport, toGray, wallMask } from '@ed/import/raster';
import type { RasterRequest, RasterResponse } from './raster';

/**
 * Rozpoznání stěn z obrázku mimo hlavní vlákno (M6 B6): UI během zpracování nezamrzne.
 * Bez měřítka vrátí jen masku stěn (náhled v pixelech, Q6), s měřítkem celý návrh.
 */
self.onmessage = (e: MessageEvent<RasterRequest>) => {
  const { id, rgba, width, height, mmPerPx, kernelPx, thicknessesMm } = e.data;
  try {
    const gray = toGray(new Uint8ClampedArray(rgba), width, height);
    const opts = {
      ...(kernelPx ? { kernelPx } : {}),
      ...(thicknessesMm?.length ? { thicknessesMm } : {}),
    };
    let res: RasterResponse;
    if (mmPerPx) {
      const p = proposeRasterImport(gray, { mmPerPx, ...opts });
      const { mask, thicknessesMm, kernelPx: kernel, wallsPx } = p.raster;
      res = {
        id,
        mask: mask.data,
        info: { thicknessesMm, kernelPx: kernel, wallsPx },
        proposal: { walls: p.walls, openings: p.openings, rooms: p.rooms, warnings: p.warnings },
      };
    } else {
      const m = wallMask(gray, opts);
      res = {
        id,
        mask: m.mask.data,
        info: { thicknessesMm: [], kernelPx: m.kernelPx, wallsPx: m.wallsPx },
        proposal: null,
      };
    }
    (self as unknown as DedicatedWorkerGlobalScope).postMessage(res, [res.mask.buffer]);
  } catch (err) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, error: String(err) });
  }
};
