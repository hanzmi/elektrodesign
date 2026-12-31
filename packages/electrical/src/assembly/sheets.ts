import type { Point } from '@ed/core';
import type { DrawingItem, DrawingStroke, DrawingTranslate } from '../panel/drawing';
import { type Canvas, type Rect, createCanvas, wrap, wrapTo } from './canvas';

export const ASSEMBLY_PAPERS = ['A4', 'A3'] as const;
export interface AssemblyPaper {
  paper: (typeof ASSEMBLY_PAPERS)[number];
  landscape: boolean;
}
export interface AssemblyLegend {
  text: string;
  stroke: DrawingStroke;
  /** Výplň plochy; bez ní je vzorek čára nebo kroužek. */
  fill?: DrawingStroke;
  dot?: boolean;
}
export interface AssemblyDrawing {
  /** Rozsah v souřadnicích výkresu, mm. */
  extent: Rect;
  /** Nejmenší měřítko, ve kterém je výkres ještě čitelný. */
  maxScale: number;
  /** Největší měřítko; bez hodnoty 1:10, detail spoje snese 1:1. */
  minScale?: number;
  draw: (c: Canvas) => void;
  /** Výřez v celku je z půdorysu; u pohledu nebo řezu se v přehledu zvýrazní jen tyto osy. */
  plan: boolean;
  marks?: { a: Point; b: Point }[];
}
export interface AssemblyTable {
  title: string;
  /** Poměrné šířky sloupců; `right` = čísla vpravo, `box` = prázdné políčko k zaškrtnutí. */
  cols: { title: string; width: number; right?: boolean; box?: boolean }[];
  rows: string[][];
}
export interface AssemblyPart {
  id: string;
  title: string;
  drawing: AssemblyDrawing | null;
  legend: AssemblyLegend[];
  tables: AssemblyTable[];
  notes: string[];
  /** Co není dořešené; list je pak rozpracovaný. */
  open: string[];
}
export interface AssemblyHead {
  project: string;
  date: string;
  revision: string;
  stage: string;
  /** Výšková reference, například podlaha přízemí. */
  datum: string;
  disclaimer: string;
}
export interface AssemblySheet {
  width: number;
  height: number;
  items: DrawingItem[];
  partId: string;
}

const SIZE = { A4: [210, 297], A3: [297, 420] } as const;
const SCALES = [1, 2, 5, 10, 20, 25, 50, 75, 100, 200, 500];
const FRAME = 8;
const HEAD = 22;
const FOOT = 6;
/** Místo kolem obsahu na kóty a popisky. */
const PAD = 22;
/** O kolik se sousední listy překrývají. */
const LAP = 14;

interface Page {
  part: AssemblyPart;
  scale: number | null;
  items: DrawingItem[];
  /** Doplní odkazy na sousední listy, až budou známá čísla. */
  finish?: (numberOf: (key: string) => number | null) => DrawingItem[];
  key?: string;
}
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const text = (
  x: number,
  y: number,
  value: string,
  size: number,
  o: { bold?: boolean; anchor?: 'start' | 'middle' | 'end' } = {},
): DrawingItem => ({
  kind: 'text',
  ...{ x: r3(x), y: r3(y), text: value, size, angle: 0, anchor: o.anchor ?? 'start' },
  ...(o.bold ? { bold: true } : {}),
});
const line = (pts: [number, number][], stroke: DrawingStroke): DrawingItem => ({
  kind: 'line',
  pts: pts.map(([x, y]) => [r3(x), r3(y)]),
  stroke,
});
const rect = (r: Rect, stroke: DrawingStroke, fill = false): DrawingItem => ({
  kind: 'rect',
  ...{ x: r3(r.x0), y: r3(r.y0), w: r3(r.x1 - r.x0), h: r3(r.y1 - r.y0) },
  stroke,
  ...(fill ? { fill } : {}),
});

/** Kreslicí plocha a pruh s přehledem, legendou a kontrolní úsečkou. */
function layout(o: AssemblyPaper) {
  const [short, long] = SIZE[o.paper];
  const [width, height] = o.landscape ? [long, short] : [short, long];
  const body: Rect = {
    ...{ x0: FRAME, y0: FRAME + HEAD },
    ...{ x1: width - FRAME, y1: height - FRAME - FOOT },
  };
  const side = o.landscape ? 62 : 48;
  const area = o.landscape ? { ...body, x1: body.x1 - side } : { ...body, y1: body.y1 - side };
  const info = o.landscape ? { ...body, x0: area.x1 } : { ...body, y0: area.y1 };
  return { width, height, body, area, info };
}

/** Měřítko a rozložení na listy; obsah se dělí, až když se nevejde v čitelném měřítku. */
export function tilesOf(d: Pick<AssemblyDrawing, 'extent' | 'maxScale' | 'minScale'>, area: Rect) {
  const [w, h] = [area.x1 - area.x0, area.y1 - area.y0];
  const [mw, mh] = [d.extent.x1 - d.extent.x0, d.extent.y1 - d.extent.y0];
  const scale =
    SCALES.find(
      (s) =>
        s >= (d.minScale ?? 10) &&
        s <= d.maxScale &&
        mw / s + 2 * PAD <= w &&
        mh / s + 2 * PAD <= h,
    ) ?? d.maxScale;
  const count = (size: number, paper: number) => {
    const need = size / scale + 2 * PAD;
    return need <= paper + 1e-6 ? 1 : Math.ceil((need - LAP) / (paper - LAP) - 1e-9);
  };
  const [nx, ny] = [count(mw, w), count(mh, h)];
  const at = (from: number, to: number, paper: number, n: number, i: number) =>
    (from + to) / 2 + (i - (n - 1) / 2) * (paper - LAP) * scale;
  const tiles = Array.from({ length: nx * ny }, (_, k) => {
    const [col, row] = [k % nx, Math.floor(k / nx)];
    return {
      col,
      row,
      center: {
        x: at(d.extent.x0, d.extent.x1, w, nx, col),
        y: at(d.extent.y0, d.extent.y1, h, ny, row),
      },
    };
  });
  return { scale, tiles };
}

/** Kontrolní úsečka: po vytištění se přeměří pravítkem. */
function checkBar(x: number, y: number, scale: number, tr: DrawingTranslate): DrawingItem[] {
  const unit =
    [5000, 3000, 2000, 1500, 1000, 500, 200, 100].find(
      (v) => v / scale <= 40 && Number.isInteger(v / scale),
    ) ?? 100;
  const w = unit / scale;
  return [
    rect({ x0: x, x1: x + w / 2, y0: y, y1: y + 1.6 }, 'frame', true),
    rect({ x0: x + w / 2, x1: x + w, y0: y, y1: y + 1.6 }, 'frame'),
    text(x, y + 5, '0', 2.2),
    text(x + w, y + 5, `${unit / 1000} m`.replace('.', ','), 2.2, { anchor: 'middle' }),
    text(x, y + 8.6, tr('foundation.assembly.checkBar', { mm: r3(w) }), 2),
  ];
}

export function layoutSheets(
  parts: readonly AssemblyPart[],
  outline: readonly (readonly Point[])[],
  paper: AssemblyPaper,
  head: AssemblyHead,
  tr: DrawingTranslate,
): AssemblySheet[] {
  const box = layout(paper);
  const pages: Page[] = [];
  for (const part of parts) {
    const { drawing } = part;
    if (drawing) {
      const { scale, tiles } = tilesOf(drawing, box.area);
      // krátké tabulky patří pod výkres, když tam zbývá místo ve stejném měřítku
      const { area } = box;
      const whole = tableBlock(part, { ...area, y0: 0, y1: Infinity }, [], tr);
      const content = (drawing.extent.y1 - drawing.extent.y0) / scale + 2 * PAD;
      const below =
        tiles.length === 1 && whole.pages.length && content + whole.end <= area.y1 - area.y0;
      const split = area.y1 - (below ? whole.end : 0);
      const drawArea = { ...area, y1: split };
      const made = tiles.flatMap((tile) => {
        const canvas = createCanvas(drawArea, scale, tile.center);
        drawing.draw(canvas);
        return canvas.drawn() ? [{ ...tile, canvas }] : [];
      });
      for (const tile of made) {
        const key = (col: number, row: number) => `${part.id}/${col}/${row}`;
        pages.push({
          ...{ part, scale, key: key(tile.col, tile.row) },
          items: [
            ...tile.canvas.items(),
            ...(below ? tableBlock(part, { ...area, y0: split }, [], tr).pages[0]!.items : []),
            ...infoItems(part, drawing, scale, tile.center, box, outline, tile.canvas, tr),
          ],
          finish: (numberOf) => {
            const { area } = box;
            const [mx, my] = [(area.x0 + area.x1) / 2, (area.y0 + area.y1) / 2];
            const out: DrawingItem[] = [];
            const near = (dc: number, dr: number, x: number, y: number) => {
              const n = numberOf(key(tile.col + dc, tile.row + dr));
              if (!n) return;
              const seam: [number, number][] = dc
                ? [
                    [x, area.y0 + 1],
                    [x, area.y1 - 1],
                  ]
                : [
                    [area.x0 + 1, y],
                    [area.x1 - 1, y],
                  ];
              const label = tr('foundation.assembly.next', { n });
              const w = 26;
              const tx = Math.max(area.x0 + w / 2, Math.min(area.x1 - w / 2, x));
              // ve spáře, mimo popisky výkresu
              const clash = (v: Rect) =>
                tile.canvas
                  .taken()
                  .some((r) => r.x0 < v.x1 && v.x0 < r.x1 && r.y0 < v.y1 && v.y0 < r.y1);
              const spots = dc
                ? Array.from({ length: 30 }, (_, i) => [tx, area.y0 + 5 + i * 5] as const)
                : Array.from({ length: 30 }, (_, i) => [area.x0 + 15 + i * 5, y] as const);
              const at =
                spots.find(
                  ([sx, sy]) =>
                    sx + w / 2 <= area.x1 &&
                    sy + 3 <= area.y1 &&
                    !clash({ x0: sx - w / 2, x1: sx + w / 2, y0: sy - 2.4, y1: sy + 2.4 }),
                ) ?? spots[0]!;
              const plate = {
                ...{ x0: at[0] - w / 2, x1: at[0] + w / 2 },
                ...{ y0: at[1] - 2.2, y1: at[1] + 2.2 },
              };
              out.push(line(seam, 'hidden'), rect(plate, 'mask', true), rect(plate, 'thin'));
              out.push(text(at[0], at[1] + 0.9, label, 2.4, { anchor: 'middle', bold: true }));
            };
            near(-1, 0, area.x0 + LAP / 2, my);
            near(1, 0, area.x1 - LAP / 2, my);
            near(0, -1, mx, area.y0 + LAP / 2);
            near(0, 1, mx, area.y1 - LAP / 2);
            return out;
          },
        });
      }
      const lost = [...new Set(made.flatMap((v) => v.canvas.missed()))];
      const rest = below ? { ...part, tables: [], open: [] } : part;
      pages.push(...tableBlock(rest, box.body, lost, tr).pages.map((x) => ({ ...x, part })));
    } else pages.push(...tableBlock(part, box.body, [], tr).pages);
  }
  const numbers = new Map(pages.flatMap((v, i) => (v.key ? [[v.key, i + 1]] : [])));
  return pages.map((page, i) => ({
    width: box.width,
    height: box.height,
    partId: page.part.id,
    items: [
      ...page.items,
      ...(page.finish?.((k) => numbers.get(k) ?? null) ?? []),
      ...frameItems(page, i + 1, pages.length, box, head, tr),
    ],
  }));
}

function frameItems(
  page: Page,
  n: number,
  of: number,
  { width, height }: ReturnType<typeof layout>,
  head: AssemblyHead,
  tr: DrawingTranslate,
): DrawingItem[] {
  const x0 = FRAME;
  const x1 = width - FRAME;
  const right = x1 - 74;
  const { part, scale } = page;
  const draft = part.open.length > 0;
  const t = (key: string, v = {}) => tr(`foundation.assembly.${key}`, v);
  const title = wrapTo(part.title, right - x0 - 6, 4.2, 2, true);
  const facts = [
    [t('sheet', { n, of }), scale ? `M 1:${scale}` : '', t('units')].filter(Boolean).join(' · '),
    t('revision', { v: head.revision, date: head.date }),
    head.stage,
    head.datum,
  ];
  return [
    rect({ x0, x1, y0: FRAME, y1: height - FRAME }, 'frame'),
    line(
      [
        [x0, FRAME + HEAD],
        [x1, FRAME + HEAD],
      ],
      'frame',
    ),
    line(
      [
        [right, FRAME],
        [right, FRAME + HEAD],
      ],
      'thin',
    ),
    ...title.map((v, i) => text(x0 + 3, FRAME + 6 + i * 5, v, 4.2, { bold: true })),
    text(x0 + 3, FRAME + 15.5, wrapTo(head.project, right - x0 - 6, 2.8, 1)[0]!, 2.8),
    ...(draft ? [text(x0 + 3, FRAME + 20, t('draft').toUpperCase(), 3.2, { bold: true })] : []),
    ...facts.map((v, i) =>
      text(right + 3, FRAME + 5 + i * 4.8, wrapTo(v, 69, 2.6, 1)[0]!, 2.6, { bold: i === 0 }),
    ),
    text(x0 + 3, height - FRAME - 2, head.disclaimer, 2.2),
  ];
}

/** Přehled výřezu, legenda, poznámky a kontrolní úsečka. */
function infoItems(
  part: AssemblyPart,
  drawing: AssemblyDrawing,
  scale: number,
  center: Point,
  { area, info }: ReturnType<typeof layout>,
  outline: readonly (readonly Point[])[],
  canvas: Canvas,
  tr: DrawingTranslate,
): DrawingItem[] {
  const wide = info.x1 - info.x0 > info.y1 - info.y0;
  const out: DrawingItem[] = [
    line(
      wide
        ? [
            [info.x0, info.y0],
            [info.x1, info.y0],
          ]
        : [
            [info.x0, info.y0],
            [info.x0, info.y1],
          ],
      'frame',
    ),
  ];
  const pad = 3;
  const mini: Rect = {
    ...{ x0: info.x0 + pad, y0: info.y0 + 6 },
    x1: info.x0 + (wide ? 52 : info.x1 - info.x0 - pad),
    y1: info.y0 + (wide ? 34 : 44),
  };
  out.push(text(mini.x0, info.y0 + 4.4, tr('foundation.assembly.overview'), 2.4, { bold: true }));
  const pts = outline.flat();
  if (pts.length) {
    const xs = pts.map((v) => v.x);
    const ys = pts.map((v) => v.y);
    const own: Rect = {
      ...{ x0: Math.min(...xs), y0: Math.min(...ys) },
      ...{ x1: Math.max(...xs), y1: Math.max(...ys) },
    };
    const small = Math.max(
      (own.x1 - own.x0) / (mini.x1 - mini.x0 - 4),
      (own.y1 - own.y0) / (mini.y1 - mini.y0 - 4),
      1,
    );
    const c = createCanvas(mini, small, { x: (own.x0 + own.x1) / 2, y: (own.y0 + own.y1) / 2 });
    for (const poly of outline) c.polygon(poly, 'thin', 'shade');
    for (const { a, b } of drawing.marks ?? []) c.line([a, b], 'bus');
    if (drawing.plan) {
      const [w, h] = [((area.x1 - area.x0) * scale) / 2, ((area.y1 - area.y0) * scale) / 2];
      const view = [
        { x: Math.max(own.x0, center.x - w), y: Math.max(own.y0, center.y - h) },
        { x: Math.min(own.x1, center.x + w), y: Math.max(own.y0, center.y - h) },
        { x: Math.min(own.x1, center.x + w), y: Math.min(own.y1, center.y + h) },
        { x: Math.max(own.x0, center.x - w), y: Math.min(own.y1, center.y + h) },
      ];
      c.polygon(view, 'bus');
    }
    out.push(...c.items());
  }
  const foot = 12;
  // sloupce: vedle přehledu, nebo pod ním
  let x = wide ? mini.x1 + 14 : info.x0 + pad;
  let y = wide ? info.y0 + 4.4 : mini.y1 + 6;
  const colW = wide ? (info.x1 - x - 2 * pad) / 2 : info.x1 - info.x0 - 2 * pad;
  const bottom = info.y1 - (wide ? 3 : foot);
  let full = false;
  const row = (need: number) => {
    if (full) return false;
    if (y + need <= bottom) return true;
    if (wide && x < info.x0 + 68) {
      x += colW + pad;
      y = info.y0 + 4.4;
      return true;
    }
    full = true;
    return false;
  };
  if (part.legend.length) {
    out.push(text(x, y, tr('foundation.assembly.legendTitle'), 2.4, { bold: true }));
    y += 4.4;
  }
  for (const v of part.legend) {
    const rows = wrapTo(v.text, colW - 11, 2.3, 2);
    if (!row(rows.length * 3.2)) break;
    if (v.dot)
      out.push({ kind: 'circle', x: x + 4, y: y - 0.8, r: 1.3, stroke: v.stroke, fill: true });
    else if (v.fill) {
      out.push(rect({ x0: x, x1: x + 8, y0: y - 2.4, y1: y + 0.6 }, v.fill, true));
      out.push(rect({ x0: x, x1: x + 8, y0: y - 2.4, y1: y + 0.6 }, v.stroke));
    } else
      out.push(
        line(
          [
            [x, y - 0.8],
            [x + 8, y - 0.8],
          ],
          v.stroke,
        ),
      );
    rows.forEach((s, i) => out.push(text(x + 10, y + i * 3.1, s, 2.3)));
    y += rows.length * 3.1 + 1.2;
  }
  const missed = canvas.missed().length;
  for (const v of [...(missed ? [tr('foundation.assembly.missed')] : []), ...part.notes]) {
    const rows = wrapTo(v, colW, 2.3, 4);
    if (!row(rows.length * 3.1 + 1)) break;
    rows.forEach((s, i) => out.push(text(x, y + 1 + i * 3.1, s, 2.3)));
    y += rows.length * 3.1 + 1.6;
  }
  out.push(...checkBar(info.x0 + pad, wide ? mini.y1 + 3 : info.y1 - 10, scale, tr));
  // směr os; nahoře je horní okraj půdorysu v aplikaci
  if (drawing.plan) {
    const [ax, ay] = wide ? [mini.x1 - 2, mini.y1 + 3] : [info.x1 - 16, info.y1 - 11];
    out.push(
      line(
        [
          [ax, ay],
          [ax + 8, ay],
        ],
        'wire',
      ),
      line(
        [
          [ax, ay],
          [ax, ay + 7],
        ],
        'wire',
      ),
      text(ax + 9, ay + 0.8, 'X', 2.2),
      text(ax - 0.8, ay + 9.4, 'Y', 2.2),
    );
  }
  return out;
}

const CELL = 2.4;
const ROW = 3.4;
/** Tabulky, nálezy a poznámky pod sebou; dlouhá tabulka pokračuje s hlavičkou na dalším listu. */
function tableBlock(
  part: AssemblyPart,
  body: Rect,
  missed: readonly string[],
  tr: DrawingTranslate,
): { pages: Page[]; end: number } {
  const pages: Page[] = [];
  let items: DrawingItem[] = [];
  const top = body.y0 + 6;
  let y = top;
  const x0 = body.x0 + 3;
  const width = body.x1 - body.x0 - 6;
  const flush = () => {
    if (items.length) pages.push({ part, scale: null, items });
    items = [];
    y = top;
  };
  const para = (title: string, rows: readonly string[]) => {
    if (!rows.length) return;
    if (y + 12 > body.y1) flush();
    items.push(text(x0, y, title, 3, { bold: true }));
    y += 5;
    for (const v of rows)
      for (const s of wrap(v, width - 4, 2.6)) {
        if (y > body.y1 - 2) flush();
        items.push(text(x0 + 2, y, s, 2.6));
        y += 4;
      }
    y += 4;
  };
  para(tr('foundation.assembly.open'), part.open);
  if (!part.drawing) para(tr('foundation.assembly.notes'), part.notes);
  for (const t of part.tables) {
    if (!t.rows.length) continue;
    const sum = t.cols.reduce((n, c) => n + c.width, 0);
    const widths = t.cols.map((c) => (c.width / sum) * width);
    const lefts = widths.map((_, i) => x0 + widths.slice(0, i).reduce((a, b) => a + b, 0));
    const cells = (row: readonly string[], bold: boolean) => {
      const lines = row.map((v, i) => wrap(v, widths[i]! - 2, CELL, bold));
      return { lines, h: Math.max(...lines.map((v) => v.length)) * ROW + 1.6 };
    };
    const put = ({ lines, h }: ReturnType<typeof cells>, bold: boolean) => {
      lines.forEach((rows, i) => {
        const c = t.cols[i]!;
        if (c.box && !bold) {
          const at = lefts[i]! + 1;
          items.push(rect({ x0: at, x1: at + 3, y0: y + 0.8, y1: y + 3.8 }, 'wire'));
          return;
        }
        rows.forEach((v, k) =>
          items.push(
            text(c.right ? lefts[i]! + widths[i]! - 1 : lefts[i]! + 1, y + 3.2 + k * ROW, v, CELL, {
              bold,
              ...(c.right ? { anchor: 'end' as const } : {}),
            }),
          ),
        );
      });
      y += h;
      items.push(
        line(
          [
            [x0, y],
            [x0 + width, y],
          ],
          bold ? 'frame' : 'thin',
        ),
      );
    };
    const header = cells(
      t.cols.map((c) => c.title),
      true,
    );
    const start = (again: boolean) => {
      const title = again ? `${t.title} – ${tr('foundation.assembly.again')}` : t.title;
      items.push(text(x0, y, wrapTo(title, width, 3, 1, true)[0]!, 3, { bold: true }));
      y += 2;
      put(header, true);
    };
    if (y + header.h + 12 > body.y1) flush();
    start(false);
    for (const row of t.rows) {
      const c = cells(row, false);
      if (y + c.h > body.y1 - 1) {
        flush();
        start(true);
      }
      put(c, false);
    }
    y += 8;
  }
  para(tr('foundation.assembly.missedList'), missed.length ? [missed.join(', ')] : []);
  const end = y;
  flush();
  return { pages, end };
}
