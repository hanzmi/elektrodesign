import { scanHints } from '@ed/import';
import { createWorker, OEM, PSM } from 'tesseract.js';
import workerPath from 'tesseract.js/dist/worker.min.js?url';
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import model from '@tesseract.js-data/ces/4.0.0_best_int/ces.traineddata.gz?url';
import jsQR from 'jsqr';
import { renderPdfPage } from './pdf';

export async function scanInvoice(bytes: Uint8Array) {
  const { canvas } = await renderPdfPage(bytes, 1, 2300);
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
    await Promise.race([worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO }), failure]);
    const {
      data: { text },
    } = await Promise.race([worker.recognize(canvas), failure]);
    const { width, height } = canvas;
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height);
    const qr = jsQR(pixels.data, width, height, { inversionAttempts: 'dontInvert' })?.data;
    return scanHints(text, qr);
  } finally {
    clearTimeout(timer);
    void starting.then((worker) => worker.terminate()).catch(() => {});
  }
}
