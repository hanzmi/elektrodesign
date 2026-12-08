const { createWorker } = require('tesseract.js');
const path = require('path');
(async () => {
  const [lang, ...files] = process.argv.slice(2);
  const worker = await createWorker(lang.split('+'), 1, {
    langPath: path.join(__dirname, 'tessdata'),
    cacheMethod: 'none', gzip: true,
  });
  // language data lives in node_modules/@tesseract.js-data/<lang>/4.0.0_best_int
  await worker.setParameters({ tessedit_pageseg_mode: '11' });
  for (const f of files) {
    const t0 = Date.now();
    const { data } = await worker.recognize(f, {}, { blocks: true });
    const words = [];
    for (const b of data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) for (const w of l.words) words.push({ t: w.text, c: Math.round(w.confidence) });
    require('fs').writeFileSync(f + '.psm11.json', JSON.stringify({ text: data.text, words, ms: Date.now() - t0 }));
    console.log(f, 'words', words.length, 'ms', Date.now() - t0);
  }
  await worker.terminate();
})();
