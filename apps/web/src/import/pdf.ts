import { GlobalWorkerOptions, type RenderTask, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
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

/** Výřez stránky v bodech PDF. */
export interface PdfRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Otevřená stránka pro opakované ostré vykreslení výřezu (přiblížený náhled importu). */
export interface PdfRegionRenderer {
  /** Vykreslí výřez na plátno outW × outH; předchozí rozpracované vykreslení zruší (pak null). */
  render(region: PdfRegion, outW: number, outH: number): Promise<HTMLCanvasElement | null>;
  destroy(): void;
}

export async function openPdfRegionRenderer(
  bytes: Uint8Array,
  pageNumber: number,
): Promise<PdfRegionRenderer> {
  const task = getDocument({ data: bytes.slice(), verbosity: 0 });
  const doc = await task.promise;
  const page = await doc.getPage(pageNumber);
  let current: RenderTask | null = null;
  return {
    async render(r, outW, outH) {
      current?.cancel();
      const scale = outW / r.w;
      const viewport = page.getViewport({ scale, offsetX: -r.x * scale, offsetY: -r.y * scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(outW);
      canvas.height = Math.round(outH);
      const job = page.render({ canvas, viewport, background: '#ffffff' });
      current = job;
      try {
        await job.promise;
        return canvas;
      } catch {
        return null; // zrušeno novějším výřezem
      } finally {
        if (current === job) current = null;
      }
    },
    destroy() {
      current?.cancel();
      void task.destroy();
    },
  };
}

/** Text z hlavičky a konce faktury. PDF.js přebírá vlastnictví kopie bajtů. */
export async function invoiceText(bytes: Uint8Array) {
  const task = getDocument({ data: bytes.slice(), verbosity: 0 });
  try {
    const doc = await task.promise;
    const lines: string[] = [];
    for (const n of new Set([1, doc.numPages])) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      let line = '',
        y = 0,
        x = 0;
      for (const item of content.items) {
        if (!('str' in item)) continue;
        const top = item.transform[5],
          left = item.transform[4];
        if (line && (Math.abs(y - top) > 3 || left - x > 80)) {
          lines.push(line);
          line = '';
        }
        if (line && left - x > 1) line += ' ';
        line += item.str;
        x = left + item.width;
        y = top;
        if (item.hasEOL) {
          lines.push(line);
          line = '';
        }
      }
      if (line) lines.push(line);
    }
    return lines.join('\n');
  } finally {
    await task.destroy();
  }
}
