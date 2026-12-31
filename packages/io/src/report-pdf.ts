import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, type PDFFont, type PDFImage, rgb } from 'pdf-lib';
import type { PdfFonts } from './vector';

export { type QrLabel, labelsPdf } from './label-pdf';
export { qrMatrix } from './qr';

/** Textová sestava: nadpisy, odstavce a fotky pod sebou, s číslovanými stranami. */
export type ReportBlock =
  | { kind: 'title' | 'heading' | 'text' | 'small'; text: string }
  /** Dvě linky k podpisu vedle sebe s popiskem. */
  | { kind: 'signatures'; labels: [string, string] }
  | { kind: 'photos'; photos: { jpeg: Uint8Array | null; caption: string }[] };

const W = 595.28;
const H = 841.89;
const M = 45;
const BOTTOM = 55;
const STYLE = {
  title: { size: 18, bold: true, before: 0 },
  heading: { size: 12, bold: true, before: 14 },
  text: { size: 10, bold: false, before: 3 },
  small: { size: 8, bold: false, before: 2 },
} as const;

/** Zalomí text na šířku; slovo delší než řádek rozdělí. */
export function wrapText(text: string, width: number, measure: (s: string) => number): string[] {
  const out: string[] = [];
  const space = measure(' ');
  for (const para of text.replace(/\r/g, '').split('\n')) {
    let row = '';
    let used = 0;
    for (let word of para.split(/[ \t]+/)) {
      let size = measure(word);
      if (row && used + space + size <= width) {
        row += ` ${word}`;
        used += space + size;
        continue;
      }
      if (row) out.push(row);
      while (size > width && word.length > 1) {
        let n = word.length - 1;
        while (n > 1 && measure(word.slice(0, n)) > width) n--;
        out.push(word.slice(0, n));
        word = word.slice(n);
        size = measure(word);
      }
      row = word;
      used = size;
    }
    out.push(row);
  }
  return out;
}

export async function reportPdf(
  blocks: readonly ReportBlock[],
  fonts: PdfFonts,
  info: {
    title: string;
    date: Date;
    missingPhoto: string;
    page: (n: number, of: number) => string;
  },
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  // vložené celé písmo, viz sheetsToPdf
  const regular = await doc.embedFont(fonts.regular, { subset: false });
  const bold = await doc.embedFont(fonts.bold, { subset: false });
  doc.setTitle(info.title);
  doc.setCreator('Stavonaut');
  doc.setProducer('Stavonaut');
  doc.setCreationDate(info.date);
  doc.setModificationDate(info.date);
  let page = doc.addPage([W, H]);
  let y = H - M;
  const room = (need: number) => {
    if (y - need >= BOTTOM) return;
    page = doc.addPage([W, H]);
    y = H - M;
  };
  // písmo neumí každý znak (např. emoji z telefonu): nahradí se, export kvůli němu nespadne
  const known = new Set(regular.getCharacterSet());
  const clean = (s: string) =>
    [...s].map((c) => (c === '\n' || known.has(c.codePointAt(0)!) ? c : '?')).join('');
  // měření písma je pomalé a slova se v deníku opakují
  const widths = new Map<string, number>();
  const measure = (font: PDFFont, size: number) => (s: string) => {
    const key = (font === bold ? 'b' : 'r') + s;
    let w = widths.get(key);
    if (w === undefined) widths.set(key, (w = font.widthOfTextAtSize(s, 1)));
    return w * size;
  };
  const write = (text: string, x: number, width: number, size: number, font: PDFFont) => {
    for (const row of wrapText(clean(text), width, measure(font, size))) {
      room(size * 1.4);
      y -= size * 1.4;
      page.drawText(row, { x, y, size, font, color: rgb(0.06, 0.09, 0.16) });
    }
  };
  for (const [at, block] of blocks.entries()) {
    if (block.kind === 'signatures') {
      const gap = 40;
      const width = (W - 2 * M - gap) / 2;
      room(90);
      y -= 65;
      block.labels.forEach((label, n) => {
        const x = M + n * (width + gap);
        page.drawLine({ start: { x, y }, end: { x: x + width, y }, thickness: 0.6 });
        wrapText(clean(label), width, measure(regular, 8))
          .slice(0, 2)
          .forEach((row, r) =>
            page.drawText(row, { x, y: y - 12 - 11 * r, size: 8, font: regular }),
          );
      });
      y -= 25;
      continue;
    }
    if (block.kind !== 'photos') {
      const { size, bold: strong, before } = STYLE[block.kind];
      y -= before;
      // nadpis nezůstane sám dole na straně
      if (block.kind === 'heading' && blocks[at + 1]) room(size * 1.4 + 30);
      write(block.text, M, W - 2 * M, size, strong ? bold : regular);
      continue;
    }
    const gap = 12;
    const width = (W - 2 * M - gap) / 2;
    const max = 170;
    for (let i = 0; i < block.photos.length; i += 2) {
      const pair = await Promise.all(
        block.photos.slice(i, i + 2).map(async (p) => {
          let image: PDFImage | null = null;
          if (p.jpeg)
            try {
              image = await doc.embedJpg(p.jpeg);
            } catch {
              // poškozená fotka: v sestavě zůstane popis
            }
          const k = image ? Math.min(width / image.width, max / image.height) : 0;
          const caption = clean(image ? p.caption : `${info.missingPhoto} ${p.caption}`);
          const rows = wrapText(caption, width, measure(regular, 8)).slice(0, 8);
          return { image, w: (image?.width ?? 0) * k, h: (image?.height ?? 0) * k, rows };
        }),
      );
      const height = Math.max(...pair.map((p) => p.h + p.rows.length * 11)) + 10;
      room(height);
      pair.forEach((p, n) => {
        const x = M + n * (width + gap);
        if (p.image) page.drawImage(p.image, { x, y: y - 6 - p.h, width: p.w, height: p.h });
        p.rows.forEach((row, r) =>
          page.drawText(row, { x, y: y - 6 - p.h - 11 * (r + 1), size: 8, font: regular }),
        );
      });
      y -= height;
    }
  }
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const text = clean(info.page(i + 1, pages.length));
    p.drawText(clean(info.title).slice(0, 80), { x: M, y: 28, size: 8, font: regular });
    p.drawText(text, {
      x: W - M - regular.widthOfTextAtSize(text, 8),
      y: 28,
      size: 8,
      font: regular,
    });
  });
  return doc.save();
}
