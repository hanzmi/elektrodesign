import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PDFName, type PDFFont } from 'pdf-lib';

/**
 * Výkres z DXF jako jednostránkové PDF: podklad podlaží se pak ukládá, sdílí a vykresluje stejně
 * jako podklad z PDF. Tvar odpovídá stránce importu (body listu, y dolů), io na něm nezávisí.
 */

interface XY {
  x: number;
  y: number;
}

export interface DrawingPage {
  widthPt: number;
  heightPt: number;
  paths: readonly {
    segments: readonly (
      { kind: 'line'; a: XY; b: XY } | { kind: 'curve'; a: XY; c1: XY; c2: XY; b: XY }
    )[];
    closed: boolean;
    style: { widthPt: number; stroke: string | null; fill: string | null; dash: readonly number[] };
  }[];
  texts: readonly { str: string; at: XY; angleDeg: number; sizePt: number }[];
}

const n = (v: number) => String(Math.round(v * 1000) / 1000);
const color = (hex: string) =>
  [1, 3, 5].map((i) => n(Number.parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ');

function content(page: DrawingPage, font: PDFFont): string {
  const Y = (y: number) => page.heightPt - y;
  const pt = (p: XY) => `${n(p.x)} ${n(Y(p.y))}`;
  const out: string[] = [];
  // výplně pod čáry, v DXF na pořadí nezáleží a zakryly by obrys
  const ordered = [...page.paths].sort((a, b) => Number(!a.style.fill) - Number(!b.style.fill));
  for (const { segments, closed, style } of ordered) {
    if (!style.stroke && !style.fill) continue;
    if (style.stroke) out.push(`${color(style.stroke)} RG ${n(style.widthPt)} w`);
    if (style.fill) out.push(`${color(style.fill)} rg`);
    out.push(`[${style.dash.map(n).join(' ')}] 0 d`);
    let end: XY | null = null;
    for (const s of segments) {
      if (!end || end.x !== s.a.x || end.y !== s.a.y) {
        if (end && closed) out.push('h');
        out.push(`${pt(s.a)} m`);
      }
      out.push(s.kind === 'line' ? `${pt(s.b)} l` : `${pt(s.c1)} ${pt(s.c2)} ${pt(s.b)} c`);
      end = s.b;
    }
    if (closed) out.push('h');
    out.push(style.fill ? (style.stroke ? 'B*' : 'f*') : 'S');
  }
  out.push('0 0 0 rg BT');
  for (const t of page.texts) {
    const a = (t.angleDeg * Math.PI) / 180;
    const [c, s] = [n(Math.cos(a)), n(Math.sin(a))];
    out.push(
      `/F1 ${n(t.sizePt)} Tf ${c} ${s} ${n(-Math.sin(a))} ${c} ${pt(t.at)} Tm ${font.encodeText(t.str).toString()} Tj`,
    );
  }
  out.push('ET');
  return out.join('\n');
}

export async function drawingPdf(page: DrawingPage, font: Uint8Array): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  // podmnožina z fontkitu v některých prohlížečích vynechává znaky (viz vector.ts)
  const embedded = await doc.embedFont(font, { subset: false });
  const sheet = doc.addPage([page.widthPt, page.heightPt]);
  sheet.node.setFontDictionary(PDFName.of('F1'), embedded.ref);
  const stream = doc.context.flateStream(content(page, embedded));
  sheet.node.set(PDFName.of('Contents'), doc.context.register(stream));
  return doc.save();
}
