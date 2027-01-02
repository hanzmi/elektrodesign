import fontkit from '@pdf-lib/fontkit';
import { LineCapStyle, PDFDocument, type PDFFont, type PDFPage, degrees, rgb } from 'pdf-lib';
import { VECTOR_FONT, VECTOR_STROKES, type VectorStroke } from './vector-style';

export * from './vector-style';

/**
 * Vektorové listy výkresů (mm, y dolů) a jejich zápis do SVG a PDF (M8a). Tvar odpovídá
 * geometrii výkresů z doménových balíčků (např. jednopólové schéma rozvaděče); io na nich
 * nezávisí – stačí shodná struktura.
 */

export type VectorItem =
  /** Lomená čára; `closed` = mnohoúhelník, `fill` = výplň barvou čáry (M8b). */
  | {
      kind: 'line';
      pts: [number, number][];
      stroke: VectorStroke;
      closed?: boolean;
      fill?: boolean;
    }
  | { kind: 'circle'; x: number; y: number; r: number; stroke: VectorStroke; fill?: boolean }
  | {
      kind: 'rect';
      x: number;
      y: number;
      w: number;
      h: number;
      stroke: VectorStroke;
      fill?: boolean;
    }
  | {
      kind: 'text';
      x: number;
      y: number;
      text: string;
      size: number;
      /** Stupně po směru hodin, −90 = zdola nahoru. */
      angle: number;
      anchor: 'start' | 'middle' | 'end';
      bold?: boolean;
    };

export interface VectorSheet {
  width: number;
  height: number;
  items: readonly VectorItem[];
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Barva čáry; v černobílém tisku zůstanou šedé jen výplně a podklady. */
const inkOf = (s: VectorStroke, mono: boolean) => {
  const { color } = VECTOR_STROKES[s];
  return mono && !['mask', 'shade', 'shadeDark'].includes(s) ? '#000000' : color;
};
const n = (v: number) => String(Math.round(v * 1000) / 1000);

function svgItem(i: VectorItem, mono: boolean): string {
  if (i.kind === 'text') {
    const anchor = i.anchor === 'start' ? '' : ` text-anchor="${i.anchor}"`;
    const rot = i.angle ? ` transform="rotate(${i.angle} ${n(i.x)} ${n(i.y)})"` : '';
    const bold = i.bold ? ' font-weight="700"' : '';
    return `<text x="${n(i.x)}" y="${n(i.y)}" font-size="${n(i.size)}"${anchor}${bold}${rot}>${esc(i.text)}</text>`;
  }
  const s = VECTOR_STROKES[i.stroke];
  const ink = inkOf(i.stroke, mono);
  const style =
    `stroke="${ink}" stroke-width="${n(s.width)}"` +
    (s.dash ? ` stroke-dasharray="${s.dash.join(' ')}"` : '');
  const fill = i.fill ? ink : 'none';
  if (i.kind === 'line')
    return `<${i.closed ? 'polygon' : 'polyline'} points="${i.pts.map(([x, y]) => `${n(x)},${n(y)}`).join(' ')}" fill="${fill}" stroke-linejoin="round" stroke-linecap="round" ${style}/>`;
  if (i.kind === 'circle')
    return `<circle cx="${n(i.x)}" cy="${n(i.y)}" r="${n(i.r)}" fill="${fill}" ${style}/>`;
  return `<rect x="${n(i.x)}" y="${n(i.y)}" width="${n(i.w)}" height="${n(i.h)}" fill="${fill}" ${style}/>`;
}

/** Listy pod sebou v jednom SVG (rozměry v mm). */
export function sheetsToSvg(sheets: readonly VectorSheet[], title: string, mono = false): string {
  const gap = 10;
  const w = Math.max(...sheets.map((s) => s.width));
  const h = sheets.reduce((a, s) => a + s.height, 0) + gap * (sheets.length - 1);
  let y = 0;
  const body = sheets
    .map((s) => {
      const g =
        `<g transform="translate(0 ${n(y)})"><rect width="${n(s.width)}" height="${n(s.height)}" fill="#fff"/>` +
        s.items.map((i) => svgItem(i, mono)).join('') +
        '</g>';
      y += s.height + gap;
      return g;
    })
    .join('');
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}mm" height="${n(h)}mm" viewBox="0 0 ${n(w)} ${n(h)}" font-family="${esc(VECTOR_FONT)}" fill="#101828">` +
    `<title>${esc(title)}</title>${body}</svg>\n`
  );
}

export interface PdfFonts {
  regular: Uint8Array;
  bold: Uint8Array;
}

const PT = 72 / 25.4;
const color = (hex: string) =>
  rgb(
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255,
  );

function pdfItem(
  page: PDFPage,
  h: number,
  i: VectorItem,
  fonts: { r: PDFFont; b: PDFFont },
  mono: boolean,
) {
  const X = (x: number) => x * PT;
  const Y = (y: number) => (h - y) * PT;
  if (i.kind === 'text') {
    const font = i.bold ? fonts.b : fonts.r;
    const size = i.size * PT;
    // Noto Sans šipku nemá, čtečka by ukázala prázdný čtvereček
    const text = i.text.replaceAll('→', '–');
    const w = font.widthOfTextAtSize(text, size);
    const shift = i.anchor === 'start' ? 0 : i.anchor === 'middle' ? w / 2 : w;
    // v PDF jde osa y nahoru, kladný úhel se proto obrací
    const turn = (-i.angle * Math.PI) / 180;
    const [dx, dy] = [-shift * Math.cos(turn), -shift * Math.sin(turn)];
    page.drawText(text, {
      x: X(i.x) + dx,
      y: Y(i.y) + dy,
      size,
      font,
      color: color('#101828'),
      ...(i.angle ? { rotate: degrees(-i.angle) } : {}),
    });
    return;
  }
  const s = VECTOR_STROKES[i.stroke];
  const ink = color(inkOf(i.stroke, mono));
  const stroke = {
    borderColor: ink,
    borderWidth: s.width * PT,
    ...(s.dash ? { borderDashArray: s.dash.map((d) => d * PT) } : {}),
  };
  if (i.kind === 'line' && (i.closed || i.fill)) {
    // mnohoúhelník jako cesta SVG (pdf-lib ji převrátí do souřadnic stránky: y nahoru)
    const d =
      i.pts.map(([x, y], k) => `${k ? 'L' : 'M'}${n(x * PT)} ${n(y * PT)}`).join(' ') +
      (i.closed ? ' Z' : '');
    page.drawSvgPath(d, {
      x: 0,
      y: h * PT,
      ...stroke,
      ...(i.fill ? { color: ink } : {}),
    });
  } else if (i.kind === 'line') {
    for (let k = 1; k < i.pts.length; k++) {
      const [x1, y1] = i.pts[k - 1]!;
      const [x2, y2] = i.pts[k]!;
      page.drawLine({
        start: { x: X(x1), y: Y(y1) },
        end: { x: X(x2), y: Y(y2) },
        thickness: s.width * PT,
        color: ink,
        lineCap: LineCapStyle.Round,
        ...(s.dash ? { dashArray: s.dash.map((d) => d * PT) } : {}),
      });
    }
  } else if (i.kind === 'circle') {
    page.drawCircle({
      x: X(i.x),
      y: Y(i.y),
      size: i.r * PT,
      ...stroke,
      ...(i.fill ? { color: ink } : {}),
    });
  } else {
    page.drawRectangle({
      x: X(i.x),
      y: Y(i.y + i.h),
      width: i.w * PT,
      height: i.h * PT,
      ...stroke,
      ...(i.fill ? { color: ink } : {}),
    });
  }
}

/** Listy jako stránky PDF (vektorově, s vloženou podmnožinou písma kvůli češtině). */
export async function sheetsToPdf(
  sheets: readonly VectorSheet[],
  fonts: PdfFonts,
  info: { title: string; date?: Date; mono?: boolean; onSheet?: (done: number) => void },
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  // Subsetting Noto Sans with fontkit drops visible glyphs in some PDF readers.
  const r = await doc.embedFont(fonts.regular, { subset: false });
  const b = await doc.embedFont(fonts.bold, { subset: false });
  doc.setTitle(info.title);
  doc.setCreator('Stavonaut');
  doc.setProducer('Stavonaut');
  if (info.date) {
    doc.setCreationDate(info.date);
    doc.setModificationDate(info.date);
  }
  for (const [k, s] of sheets.entries()) {
    const page = doc.addPage([s.width * PT, s.height * PT]);
    for (const i of s.items) pdfItem(page, s.height, i, { r, b }, !!info.mono);
    info.onSheet?.(k + 1);
  }
  return doc.save();
}

/** Jednostránková fotografická příloha ve stejném formátu jako ostatní doklady projektu. */
export async function jpegToPdf(bytes: Uint8Array) {
  const pdf = await PDFDocument.create();
  const image = await pdf.embedJpg(bytes);
  const scale = 842 / Math.max(image.width, image.height);
  const { width, height } = image.scale(scale);
  pdf.addPage([width, height]).drawImage(image, { width, height });
  return pdf.save();
}
