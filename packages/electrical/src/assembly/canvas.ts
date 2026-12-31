import type { Point } from '@ed/core';
import type { DrawingItem, DrawingStroke } from '../panel/drawing';

/** Obdélník v mm papíru nebo modelu. */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
type XY = [number, number];
type Seg = [XY, XY];

const NARROW = new Set([...'iljtfrI.,:;|!()[]\'"- ·']);
const WIDE = new Set([...'mwMWOQGDHNU%@⌀×→']);
/** Odhad šířky textu v Noto Sans, spíš o něco větší. */
export function textWidth(s: string, size: number, bold = false): number {
  let em = 0;
  for (const c of s) em += NARROW.has(c) ? 0.36 : WIDE.has(c) ? 0.86 : 0.6;
  return em * size * (bold ? 1.08 : 1);
}
/** Zalomí text na šířku; slovo delší než řádek rozdělí. */
export function wrap(s: string, width: number, size: number, bold = false): string[] {
  const out: string[] = [];
  let row = '';
  const fits = (v: string) => textWidth(v, size, bold) <= width;
  for (let word of s.split(/ +/)) {
    if (row && fits(`${row} ${word}`)) {
      row += ` ${word}`;
      continue;
    }
    if (row) out.push(row);
    while (!fits(word) && word.length > 1) {
      let n = word.length - 1;
      while (n > 1 && !fits(word.slice(0, n))) n--;
      out.push(word.slice(0, n));
      word = word.slice(n);
    }
    row = word;
  }
  out.push(row);
  return out;
}
/** Nejvýš tolik řádků, zbytek s výpustkou. */
export function wrapTo(s: string, width: number, size: number, rows: number, bold = false) {
  const all = wrap(s, width, size, bold);
  if (all.length <= rows) return all;
  const last = all.slice(rows - 1).join(' ');
  let n = last.length;
  while (n > 1 && textWidth(`${last.slice(0, n)}…`, size, bold) > width) n--;
  return [...all.slice(0, rows - 1), `${last.slice(0, n).trimEnd()}…`];
}

const overlaps = (a: Rect, b: Rect) =>
  a.x0 < b.x1 - 1e-6 && b.x0 < a.x1 - 1e-6 && a.y0 < b.y1 - 1e-6 && b.y0 < a.y1 - 1e-6;
const within = (a: Rect, b: Rect) => a.x0 >= b.x0 && a.y0 >= b.y0 && a.x1 <= b.x1 && a.y1 <= b.y1;

/** Část úsečky v obdélníku; null = mimo. */
export function clipLine([[x0, y0], [x1, y1]]: Seg, r: Rect): Seg | null {
  let [t0, t1] = [0, 1];
  const [dx, dy] = [x1 - x0, y1 - y0];
  for (const [p, q] of [
    [-dx, x0 - r.x0],
    [dx, r.x1 - x0],
    [-dy, y0 - r.y0],
    [dy, r.y1 - y0],
  ] as const) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return [
    [x0 + dx * t0, y0 + dy * t0],
    [x0 + dx * t1, y0 + dy * t1],
  ];
}
/** Mnohoúhelník oříznutý obdélníkem. */
export function clipPolygon(pts: readonly XY[], r: Rect): XY[] {
  let out = [...pts];
  const cut = (inside: (p: XY) => boolean, axis: 0 | 1, at: number) => {
    const src = out;
    out = [];
    src.forEach((b, i) => {
      const a = src[(i + src.length - 1) % src.length]!;
      const [ia, ib] = [inside(a), inside(b)];
      if (ia !== ib) {
        const t = (at - a[axis]) / (b[axis] - a[axis]);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
      if (ib) out.push(b);
    });
  };
  cut((p) => p[0] >= r.x0, 0, r.x0);
  cut((p) => p[0] <= r.x1, 0, r.x1);
  cut((p) => p[1] >= r.y0, 1, r.y0);
  cut((p) => p[1] <= r.y1, 1, r.y1);
  return out;
}

export interface LabelOptions {
  size?: number;
  bold?: boolean;
  /** Obrys v modelu, do kterého se text přednostně vejde bez odkazové čáry. */
  inside?: readonly Point[];
  /** Vynechat, když se nevejde na místo; bez toho dostane odkazovou čáru. */
  /** Přesný název do seznamu nevešlých popisků. */
  name?: string;
  optional?: boolean;
}
/** Kreslicí plocha listu: model v mm převádí na papír, ořezává a hlídá překryv popisků. */
export interface Canvas {
  scale: number;
  area: Rect;
  line: (pts: readonly Point[], stroke: DrawingStroke) => void;
  polygon: (pts: readonly Point[], stroke: DrawingStroke, fill?: DrawingStroke) => void;
  dot: (at: Point, radius: number, stroke: DrawingStroke, fill?: boolean) => void;
  /** Šipka v místě, délka v mm papíru. */
  arrow: (at: Point, dir: Point, length: number, stroke: DrawingStroke) => void;
  label: (at: Point, text: string, o?: LabelOptions) => void;
  /** Kóta mezi body; `side` je bod, od kterého se kóta odsune na opačnou stranu. */
  dim: (a: Point, b: Point, text: string, side: Point) => void;
  items: () => DrawingItem[];
  /** Kolik prvků výkresu na listu je a které popisky se nevešly. */
  drawn: () => number;
  missed: () => string[];
  /** Kolik nepovinných popisků (čísel celých tvárnic) zůstalo kvůli místu skrytých. */
  skipped: () => number;
  /** Místa obsazená texty a kótami. */
  taken: () => readonly Rect[];
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const xy = ([x, y]: XY): XY => [r3(x), r3(y)];
/** Do této šířky na papíře je vyplněný tvar díl, ne plocha. */
const SMALL = 12;
const boundsOf = (pts: readonly XY[]): Rect => ({
  x0: Math.min(...pts.map((v) => v[0])),
  x1: Math.max(...pts.map((v) => v[0])),
  y0: Math.min(...pts.map((v) => v[1])),
  y1: Math.max(...pts.map((v) => v[1])),
});
const RINGS = [4, 7, 10, 14, 19, 25, 32];
const DIRS: XY[] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
  [0.7, -0.7],
  [0.7, 0.7],
  [-0.7, 0.7],
  [-0.7, -0.7],
  [0.38, -0.92],
  [0.92, -0.38],
  [0.92, 0.38],
  [0.38, 0.92],
  [-0.38, 0.92],
  [-0.92, 0.38],
  [-0.92, -0.38],
  [-0.38, -0.92],
];

export function createCanvas(area: Rect, scale: number, center: Point): Canvas {
  const shapes: DrawingItem[] = [];
  const texts: DrawingItem[] = [];
  const taken: Rect[] = [];
  /** Značky spojů a prutů; popisek je nesmí zakrýt. */
  const dots: Rect[] = [];
  /** Malé vyplněné díly; popisek s odkazem je zakryje, jen když jinde není místo. */
  const solids: Rect[] = [];
  const segs: Seg[] = [];
  const missed: string[] = [];
  let skipped = 0;
  let count = 0;
  const [ox, oy] = [(area.x0 + area.x1) / 2, (area.y0 + area.y1) / 2];
  const P = (q: Point): XY => [ox + (q.x - center.x) / scale, oy + (q.y - center.y) / scale];
  const put = (seg: Seg, stroke: DrawingStroke, to = shapes) => {
    const s = clipLine(seg, area);
    if (s) to.push({ kind: 'line', pts: s.map(xy), stroke });
    return s;
  };
  const free = (r: Rect) =>
    within(r, area) &&
    ![...taken, ...dots].some((t) => overlaps(t, r)) &&
    !segs.some((s) => clipLine(s, r));
  const write = (
    r: Rect,
    text: string,
    size: number,
    bold: boolean,
    angle: 0 | -90,
    mask = true,
  ) => {
    taken.push(r);
    if (mask)
      texts.push({
        kind: 'rect',
        ...{ x: r3(r.x0), y: r3(r.y0), w: r3(r.x1 - r.x0), h: r3(r.y1 - r.y0) },
        stroke: 'mask',
        fill: true,
      });
    const [cx, cy] = [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2];
    texts.push({
      kind: 'text',
      ...{ x: r3(angle ? cx + size * 0.36 : cx), y: r3(angle ? cy : cy + size * 0.36) },
      ...{ text, size, angle, anchor: 'middle' as const },
      ...(bold ? { bold: true } : {}),
    });
  };
  const box = ([x, y]: XY, text: string, size: number, bold: boolean, turned = false): Rect => {
    const [w, h] = [textWidth(text, size, bold) / 2 + 0.4, size * 0.62];
    return turned
      ? { x0: x - h, x1: x + h, y0: y - w, y1: y + w }
      : { x0: x - w, x1: x + w, y0: y - h, y1: y + h };
  };
  const label: Canvas['label'] = (
    at,
    text,
    { size = 2.4, bold = false, inside, optional, name = text } = {},
  ) => {
    const q = P(at);
    if (q[0] < area.x0 || q[0] > area.x1 || q[1] < area.y0 || q[1] > area.y1) return;
    if (inside) {
      const own = boundsOf(inside.map(P));
      for (const turned of [false, true]) {
        const r = box(q, text, size, bold, turned);
        if (within(r, own) && free(r)) return write(r, text, size, bold, turned ? -90 : 0, false);
      }
      if (optional) return void skipped++;
    }
    const first = box(q, text, size, bold);
    if (!inside && free(first)) return write(first, text, size, bold, 0);
    if (optional) return void skipped++;
    for (const over of [false, true])
      for (const ring of RINGS)
        for (const [dx, dy] of DIRS) {
          const w = (first.x1 - first.x0) / 2;
          const r = box([q[0] + dx * (ring + w * 0.6), q[1] + dy * ring], text, size, bold);
          if (!free(r) || (!over && solids.some((t) => overlaps(t, r)))) continue;
          const near: XY = [
            Math.max(r.x0, Math.min(r.x1, q[0])),
            Math.max(r.y0, Math.min(r.y1, q[1])),
          ];
          const lead: Seg = [q, near];
          const at: Rect = { x0: q[0], x1: q[0], y0: q[1], y1: q[1] };
          const other = dots.filter((t) => !within(at, t));
          if ([...taken, ...other].some((t) => clipLine(lead, t))) continue;
          put(lead, 'thin');
          segs.push(lead);
          return write(r, text, size, bold, 0);
        }
    missed.push(name);
  };
  return {
    scale,
    area,
    line: (pts, stroke) => {
      for (let i = 1; i < pts.length; i++) if (put([P(pts[i - 1]!), P(pts[i]!)], stroke)) count++;
    },
    polygon: (pts, stroke, fill) => {
      const paper = pts.map(P);
      if (fill) {
        const part = clipPolygon(paper, area);
        if (part.length > 2) {
          const r = boundsOf(part);
          if (Math.min(r.x1 - r.x0, r.y1 - r.y0) < SMALL) solids.push(r);
          shapes.push({ kind: 'line', pts: part.map(xy), stroke: fill, closed: true, fill: true });
          count++;
        }
      }
      paper.forEach((a, i) => {
        if (put([a, paper[(i + 1) % paper.length]!], stroke)) count++;
      });
    },
    dot: (at, radius, stroke, fill = false) => {
      const [x, y] = P(at);
      const r = { x0: x - radius, x1: x + radius, y0: y - radius, y1: y + radius };
      if (!within(r, area)) return;
      dots.push(r);
      shapes.push({ kind: 'circle', x: r3(x), y: r3(y), r: radius, stroke, fill });
      count++;
    },
    arrow: (at, dir, length, stroke) => {
      const len = Math.hypot(dir.x, dir.y);
      if (!len) return;
      const [u, v] = [dir.x / len, dir.y / len];
      const a = P(at);
      const tip: XY = [a[0] + u * length, a[1] + v * length];
      put([a, tip], stroke);
      for (const s of [1, -1])
        put([tip, [tip[0] - u * 1.8 + s * v * 1.1, tip[1] - v * 1.8 - s * u * 1.1]], stroke);
    },
    label,
    dim: (a, b, text, side) => {
      const [p, q, away] = [P(a), P(b), P(side)];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < 0.5) return;
      const u: XY = [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
      let n: XY = [-u[1], u[0]];
      if ((p[0] - away[0]) * n[0] + (p[1] - away[1]) * n[1] < 0) n = [-n[0], -n[1]];
      const size = 2.4;
      const turned = Math.abs(u[1]) > Math.abs(u[0]) * 1.2;
      const width = textWidth(text, size);
      // napřed venku, pak na druhé straně, a přes díly až když jinak nejde
      for (const [sign, over] of [
        [1, false],
        [-1, false],
        [1, true],
        [-1, true],
      ] as const)
        for (const off of [6, 10, 14, 18, 22, 26]) {
          const move = ([x, y]: XY, d = off): XY => [x + n[0] * d * sign, y + n[1] * d * sign];
          const seen = clipLine([move(p), move(q)], area);
          // kótu, která na list zasahuje jen kouskem, nese sousední list
          if (!seen) continue;
          const own = Math.hypot(seen[1][0] - seen[0][0], seen[1][1] - seen[0][1]);
          if (own < Math.min(len, width + 4) - 1e-6) continue;
          if (taken.some((t) => clipLine(seen, t))) continue;
          const small = own < width + 2;
          const mid: XY = [(seen[0][0] + seen[1][0]) / 2, (seen[0][1] + seen[1][1]) / 2];
          const at: XY = small ? [mid[0] + n[0] * sign * 2.6, mid[1] + n[1] * sign * 2.6] : mid;
          const r = box(at, text, size, false, turned);
          if (!free(r) || (!over && solids.some((t) => overlaps(t, r)))) continue;
          put(seen, 'thin', texts);
          for (const [from, to] of [
            [p, move(p, off + 1.2)],
            [q, move(q, off + 1.2)],
          ] as Seg[])
            put([[from[0] + n[0] * sign, from[1] + n[1] * sign], to], 'thin');
          for (const end of [move(p), move(q)])
            put(
              [
                [end[0] - 0.9, end[1] + 0.9],
                [end[0] + 0.9, end[1] - 0.9],
              ],
              'wire',
            );
          write(r, text, size, false, turned ? -90 : 0);
          segs.push(seen);
          return;
        }
      // kóta, která se nikam nevejde, zůstane jako popisek s odkazem
      label({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, text);
    },
    items: () => [...shapes, ...texts],
    drawn: () => count,
    missed: () => missed,
    skipped: () => skipped,
    taken: () => taken,
  };
}
