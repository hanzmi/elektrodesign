import { type InvoiceFragment, invoiceLayout, scanHints } from '@ed/import';
import { createWorker, OEM, PSM } from 'tesseract.js';
import workerPath from 'tesseract.js/dist/worker.min.js?url';
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import model from '@tesseract.js-data/ces/4.0.0_best_int/ces.traineddata.gz?url';
import jsQR from 'jsqr';
import { renderPdfPage } from './pdf';

export async function scanInvoice(bytes: Uint8Array) {
  const { canvas } = await renderPdfPage(bytes, 1, 2300);
  const { width, height } = canvas;
  const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height);
  const qr = jsQR(pixels.data, width, height, { inversionAttempts: 'dontInvert' })?.data;
  return withReader(canvas, async (read) => {
    const layout = async (mode: PSM) => {
      const { words, text } = await read(mode);
      return words?.length ? invoiceLayout(words) : text;
    };
    const primary = await layout(PSM.AUTO);
    const hints = scanHints(primary, qr);
    if (Object.keys(hints).length === 4) return hints;
    // Rámečky a izolovaná pole může automatická segmentace přeskočit.
    try {
      const sparse = await layout(PSM.SPARSE_TEXT);
      return { ...scanHints(primary + '\n' + sparse, qr), ...hints };
    } catch {
      return hints;
    }
  });
}

export async function readSelection(canvas: HTMLCanvasElement) {
  return withReader(canvas, async (read) => (await read(PSM.SINGLE_BLOCK)).text.trim());
}

async function withReader<T>(
  canvas: HTMLCanvasElement,
  run: (
    read: (mode: PSM) => Promise<{ words: InvoiceFragment[] | undefined; text: string }>,
  ) => Promise<T>,
) {
  let timer = 0;
  let fail: (reason: unknown) => void;
  const failure = new Promise<never>((_, reject) => {
    fail = reject;
    timer = window.setTimeout(() => reject(Error('OCR timeout')), 90000);
  });
  const starting = createWorker('ces', OEM.LSTM_ONLY, {
    langPath: new URL('.', new URL(model, location.href)).href,
    workerPath,
    corePath,
    cacheMethod: 'none',
    workerBlobURL: false,
    errorHandler: fail!,
  });
  try {
    const worker = await Promise.race([starting, failure]);
    const read = async (mode: PSM) => {
      await Promise.race([worker.setParameters({ tessedit_pageseg_mode: mode }), failure]);
      const {
        data: { text, blocks },
      } = await Promise.race([worker.recognize(canvas, {}, { blocks: true, text: true }), failure]);
      const words = blocks?.flatMap((b) =>
        b.paragraphs.flatMap((p) =>
          p.lines.flatMap((l) =>
            l.words.map(({ bbox, text }) => ({
              text,
              x: bbox.x0,
              y: (bbox.y0 + bbox.y1) / 2,
              width: bbox.x1 - bbox.x0,
              height: bbox.y1 - bbox.y0,
            })),
          ),
        ),
      );
      return { words, text };
    };
    return await run(read);
  } finally {
    clearTimeout(timer);
    void starting.then((worker) => worker.terminate()).catch(() => {});
  }
}
