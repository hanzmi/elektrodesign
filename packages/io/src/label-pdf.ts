import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';
import { qrMatrix } from './qr';
import { wrapText } from './report-pdf';
import type { PdfFonts } from './vector';

export interface QrLabel {
  url: string;
  title: string;
  lines: readonly string[];
}
const MM = 72 / 25.4;
/** Štítek 63 × 34 mm, tři vedle sebe a osm pod sebou na A4; vystřihuje se podle čar. */
const [LW, LH, COLS, ROWS, QR] = [63, 34, 3, 8, 24];
const [LEFT, TOP] = [(210 - LW * COLS) / 2, (297 - LH * ROWS) / 2];

export async function labelsPdf(
  labels: readonly QrLabel[],
  fonts: PdfFonts,
  info: { title: string; date: Date },
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(fonts.regular, { subset: false });
  const bold = await doc.embedFont(fonts.bold, { subset: false });
  doc.setTitle(info.title);
  doc.setCreator('ElektroDesign');
  doc.setProducer('ElektroDesign');
  doc.setCreationDate(info.date);
  doc.setModificationDate(info.date);
  const known = new Set(regular.getCharacterSet());
  const clean = (s: string) => [...s].map((c) => (known.has(c.codePointAt(0)!) ? c : '?')).join('');
  let page = doc.addPage([210 * MM, 297 * MM]);
  labels.forEach((label, i) => {
    const slot = i % (COLS * ROWS);
    if (i && !slot) page = doc.addPage([210 * MM, 297 * MM]);
    const x = (LEFT + (slot % COLS) * LW) * MM;
    const top = (297 - TOP - Math.floor(slot / COLS) * LH) * MM;
    page.drawRectangle({
      x,
      y: top - LH * MM,
      width: LW * MM,
      height: LH * MM,
      borderColor: rgb(0.8, 0.8, 0.8),
      borderWidth: 0.4,
    });
    const code = qrMatrix(label.url);
    // 4 body prázdného místa kolem kódu, jinak ho čtečky nenajdou
    const dot = (QR * MM) / (code.length + 8);
    const left = x + 2 * MM;
    const above = top - ((LH - QR) / 2) * MM;
    code.forEach((row, r) => {
      for (let c = 0; c < row.length; c++) {
        if (!row[c]) continue;
        const start = c;
        while (row[c + 1]) c++;
        page.drawRectangle({
          x: left + (start + 4) * dot,
          y: above - (r + 5) * dot,
          width: (c - start + 1) * dot,
          height: dot,
          color: rgb(0, 0, 0),
        });
      }
    });
    const textX = left + (QR + 1) * MM;
    const width = (LW - QR - 5) * MM;
    let y = above - 2 * MM;
    const write = (text: string, size: number, font: typeof bold, max: number) => {
      const rows = wrapText(clean(text), width, (s) => font.widthOfTextAtSize(s, size));
      for (const row of rows.slice(0, max)) {
        y -= size * 1.25;
        page.drawText(row, { x: textX, y, size, font });
      }
    };
    write(label.title, 9, bold, 2);
    for (const l of label.lines) if (l) write(l, 7, regular, 2);
  });
  return doc.save();
}
