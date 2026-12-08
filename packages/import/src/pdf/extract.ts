import { OPS, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PdfPage, PdfPath, PdfSegment, PdfStyle, PdfText, Pt } from './types';

/**
 * Adaptér nad pdf.js: jediné místo, které zná jeho operátory. Z operátorů stránky
 * vytáhne cesty se stylem a z textové vrstvy texty s polohou a natočením.
 * Běží v Node (testy) i ve Web Workeru (aplikace).
 */

/** Kreslicí příkazy uvnitř `constructPath` (pdf.js DrawOPS). */
const DRAW = { moveTo: 0, lineTo: 1, curveTo: 2, quadraticCurveTo: 3, closePath: 4 } as const;

type Matrix = [number, number, number, number, number, number];

const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

const apply = (m: Matrix, x: number, y: number): Pt => ({
  x: m[0] * x + m[2] * y + m[4],
  y: m[1] * x + m[3] * y + m[5],
});

/** Průměrné měřítko matice (pro tloušťku čáry a čárkování). */
const scaleOf = (m: Matrix) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

interface GState {
  ctm: Matrix;
  lineWidth: number;
  stroke: string;
  fill: string;
  dash: number[];
}

const toHex = (args: unknown[]): string => {
  const v = args[0];
  if (typeof v === 'string') return v.toLowerCase();
  const rgb = (args as number[]).slice(0, 3).map((c) => Math.round(c <= 1 ? c * 255 : c));
  return `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
};

// + 0 převede −0 na 0
const round = (n: number, digits = 4) => Math.round(n * 10 ** digits) / 10 ** digits + 0;

export interface ExtractOptions {
  /** Index stránky od 0. */
  pageIndex?: number;
}

export async function pdfPageCount(data: Uint8Array): Promise<number> {
  const task = getDocument({ data: data.slice(), verbosity: 0 });
  try {
    return (await task.promise).numPages;
  } finally {
    await task.destroy();
  }
}

export async function extractPdfPage(
  data: Uint8Array,
  opts: ExtractOptions = {},
): Promise<PdfPage> {
  // pdf.js si buffer převezme (detach), proto kopie
  const task = getDocument({ data: data.slice(), verbosity: 0 });
  try {
    const doc = await task.promise;
    const page = await doc.getPage((opts.pageIndex ?? 0) + 1);
    const viewport = page.getViewport({ scale: 1 });
    const base = viewport.transform as Matrix;
    const ocg = await doc.getOptionalContentConfig();
    const layerName = (id: unknown): string | null => {
      if (typeof id !== 'string') return null;
      return ocg.getGroup(id)?.name ?? null;
    };

    const ops = await page.getOperatorList();
    const paths: PdfPath[] = [];
    let gs: GState = { ctm: base, lineWidth: 1, stroke: '#000000', fill: '#000000', dash: [] };
    const stack: GState[] = [];
    const layers: (string | null)[] = [];
    /** Nejvnitřnější vrstva OCG z vnořených značek obsahu. */
    const currentLayer = (): string | null => {
      for (let i = layers.length - 1; i >= 0; i--) if (layers[i]) return layers[i]!;
      return null;
    };

    const emit = (paintOp: number, data: Float32Array | number[]) => {
      const stroke =
        paintOp === OPS.stroke ||
        paintOp === OPS.closeStroke ||
        paintOp === OPS.fillStroke ||
        paintOp === OPS.eoFillStroke ||
        paintOp === OPS.closeFillStroke ||
        paintOp === OPS.closeEOFillStroke;
      const fill =
        paintOp === OPS.fill ||
        paintOp === OPS.eoFill ||
        paintOp === OPS.fillStroke ||
        paintOp === OPS.eoFillStroke ||
        paintOp === OPS.closeFillStroke ||
        paintOp === OPS.closeEOFillStroke;
      if (!stroke && !fill) return; // endPath, ořez
      const segments: PdfSegment[] = [];
      let closed = paintOp === OPS.closeStroke || paintOp === OPS.closeFillStroke;
      let start: Pt | null = null;
      let cur: Pt | null = null;
      for (let i = 0; i < data.length;) {
        const op = data[i++];
        if (op === DRAW.moveTo) {
          cur = apply(gs.ctm, data[i]!, data[i + 1]!);
          start = cur;
          i += 2;
        } else if (op === DRAW.lineTo) {
          const b = apply(gs.ctm, data[i]!, data[i + 1]!);
          if (cur) segments.push({ kind: 'line', a: cur, b });
          cur = b;
          i += 2;
        } else if (op === DRAW.curveTo) {
          const c1 = apply(gs.ctm, data[i]!, data[i + 1]!);
          const c2 = apply(gs.ctm, data[i + 2]!, data[i + 3]!);
          const b = apply(gs.ctm, data[i + 4]!, data[i + 5]!);
          if (cur) segments.push({ kind: 'curve', a: cur, c1, c2, b });
          cur = b;
          i += 6;
        } else if (op === DRAW.quadraticCurveTo) {
          // kvadratickou křivku převedeme na kubickou
          const q = apply(gs.ctm, data[i]!, data[i + 1]!);
          const b = apply(gs.ctm, data[i + 2]!, data[i + 3]!);
          if (cur) {
            const c1 = { x: cur.x + (2 / 3) * (q.x - cur.x), y: cur.y + (2 / 3) * (q.y - cur.y) };
            const c2 = { x: b.x + (2 / 3) * (q.x - b.x), y: b.y + (2 / 3) * (q.y - b.y) };
            segments.push({ kind: 'curve', a: cur, c1, c2, b });
          }
          cur = b;
          i += 4;
        } else if (op === DRAW.closePath) {
          if (cur && start && (cur.x !== start.x || cur.y !== start.y)) {
            segments.push({ kind: 'line', a: cur, b: start });
          }
          cur = start;
          closed = true;
        } else {
          break; // neznámý příkaz – zbytek cesty nečteme
        }
      }
      if (segments.length === 0) return;
      const s = scaleOf(gs.ctm);
      const style: PdfStyle = {
        widthPt: stroke ? round(gs.lineWidth * s) : 0,
        stroke: stroke ? gs.stroke : null,
        fill: fill ? gs.fill : null,
        dash: stroke ? gs.dash.map((d) => round(d * s)) : [],
        layer: currentLayer(),
      };
      paths.push({ index: paths.length, segments, closed, style });
    };

    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = (ops.argsArray[i] ?? []) as unknown[];
      switch (fn) {
        case OPS.save:
          stack.push({ ...gs, dash: [...gs.dash] });
          break;
        case OPS.restore:
          gs = stack.pop() ?? gs;
          break;
        case OPS.transform:
          gs = { ...gs, ctm: multiply(gs.ctm, args as unknown as Matrix) };
          break;
        case OPS.paintFormXObjectBegin: {
          stack.push({ ...gs, dash: [...gs.dash] });
          const m = args[0] as Matrix | null;
          if (m) gs = { ...gs, ctm: multiply(gs.ctm, m) };
          break;
        }
        case OPS.paintFormXObjectEnd:
          gs = stack.pop() ?? gs;
          break;
        case OPS.setLineWidth:
          gs = { ...gs, lineWidth: args[0] as number };
          break;
        case OPS.setDash:
          gs = { ...gs, dash: [...((args[0] as number[]) ?? [])] };
          break;
        case OPS.setGState:
          for (const [key, value] of (args[0] as [string, unknown][]) ?? []) {
            if (key === 'LW') gs = { ...gs, lineWidth: value as number };
            if (key === 'D')
              gs = { ...gs, dash: [...(((value as unknown[])[0] as number[]) ?? [])] };
          }
          break;
        case OPS.setStrokeRGBColor:
        case OPS.setStrokeColor:
        case OPS.setStrokeGray:
        case OPS.setStrokeCMYKColor:
          gs = { ...gs, stroke: toHex(args) };
          break;
        case OPS.setFillRGBColor:
        case OPS.setFillColor:
        case OPS.setFillGray:
        case OPS.setFillCMYKColor:
          gs = { ...gs, fill: toHex(args) };
          break;
        case OPS.beginMarkedContent:
          layers.push(null);
          break;
        case OPS.beginMarkedContentProps: {
          const props = args[1] as { type?: string; id?: string } | null;
          layers.push(args[0] === 'OC' && props?.type === 'OCG' ? layerName(props.id) : null);
          break;
        }
        case OPS.endMarkedContent:
          layers.pop();
          break;
        case OPS.constructPath: {
          const paint = args[0] as number;
          const data = (args[1] as (Float32Array | number[])[] | undefined)?.[0];
          if (data) emit(paint, data);
          break;
        }
        default:
          break;
      }
    }

    const content = await page.getTextContent();
    const texts: PdfText[] = [];
    for (const item of content.items) {
      if (!('str' in item) || item.str.trim() === '') continue;
      const m = multiply(base, item.transform as Matrix);
      const at = { x: round(m[4]), y: round(m[5]) };
      // osa y listu míří dolů: kladný úhel = text zdola nahoru
      const angleDeg = round((Math.atan2(-m[1], m[0]) * 180) / Math.PI, 2);
      const sizePt = round(Math.hypot(m[2], m[3]));
      texts.push({ str: item.str, at, angleDeg, sizePt });
    }

    const { info } = (await doc.getMetadata()) as { info?: Record<string, unknown> };
    const pick = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    const generator = pick(info?.Creator) ?? pick(info?.Producer);

    return {
      widthPt: round(viewport.width),
      heightPt: round(viewport.height),
      generator,
      paths,
      texts,
    };
  } finally {
    await task.destroy();
  }
}
