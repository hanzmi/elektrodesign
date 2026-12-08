import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

/**
 * pdf.js v prohlížeči: rozbor PDF běží v jeho vlastním Web Workeru. Stejnou instanci
 * používá i @ed/import (extrakce), proto se worker nastaví při prvním importu tohoto modulu.
 */
GlobalWorkerOptions.workerSrc = workerUrl;

/** Nejdelší strana vykreslené stránky v px (paměť plátna vs. ostrost podkladu). */
const MAX_SIDE_PX = 4096;

export interface RenderedPage {
  canvas: HTMLCanvasElement;
  /** Pixelů plátna na bod PDF. */
  pxPerPt: number;
  widthPt: number;
  heightPt: number;
}

export async function renderPdfPage(
  bytes: Uint8Array,
  pageNumber: number,
  maxSidePx = MAX_SIDE_PX,
): Promise<RenderedPage> {
  const task = getDocument({ data: bytes.slice(), verbosity: 0 });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    const pxPerPt = Math.min(4, maxSidePx / Math.max(base.width, base.height));
    const viewport = page.getViewport({ scale: pxPerPt });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvas, viewport, background: '#ffffff' }).promise;
    return { canvas, pxPerPt, widthPt: base.width, heightPt: base.height };
  } finally {
    await task.destroy();
  }
}
