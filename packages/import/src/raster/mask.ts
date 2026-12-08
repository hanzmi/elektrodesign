import { type GrayImage, type Mask, inkMask, otsuThreshold, strokeWidths } from './image';

/**
 * Maska stěn z rastru (SPEC Modul 1, „Rastrový podklad“): práh, morfologické otevření
 * čtvercem o něco menším než nejtenčí stěna (smaže tenké čáry, text, nábytek) a odstranění
 * malých či neprodloužených zbytků.
 */

/** Posuvné okno [x - before, x + after] v jednom směru: eroze = vše inkoust, dilatace = něco. */
function pass(m: Mask, before: number, after: number, horizontal: boolean, erode: boolean): Mask {
  const { width: w, height: h, data } = m;
  const out = new Uint8Array(w * h);
  const lines = horizontal ? h : w;
  const len = horizontal ? w : h;
  const idx = horizontal
    ? (l: number, i: number) => l * w + i
    : (l: number, i: number) => i * w + l;
  const size = before + after + 1;
  for (let l = 0; l < lines; l++) {
    // součet inkoustu v okně, okraj obrázku je papír
    let sum = 0;
    for (let i = -before; i <= after; i++) if (i >= 0 && i < len) sum += data[idx(l, i)]!;
    for (let i = 0; i < len; i++) {
      out[idx(l, i)] = erode ? (sum === size ? 1 : 0) : sum > 0 ? 1 : 0;
      const drop = i - before;
      const add = i + after + 1;
      if (drop >= 0 && drop < len) sum -= data[idx(l, drop)]!;
      if (add >= 0 && add < len) sum += data[idx(l, add)]!;
    }
  }
  return { width: w, height: h, data: out };
}

/** Morfologické otevření čtvercem k × k (eroze, pak dilatace zrcadleným oknem). */
export function openMask(m: Mask, k: number): Mask {
  const a = (k - 1) >> 1;
  const b = k - 1 - a;
  const eroded = pass(pass(m, a, b, true, true), a, b, false, true);
  return pass(pass(eroded, b, a, true, false), b, a, false, false);
}

export interface ComponentStats {
  area: number;
  x0: number;
  y0: number;
  /** Výlučné meze (x1 = poslední sloupec + 1). */
  x1: number;
  y1: number;
}

/** Souvislé oblasti (4-sousedství): štítek každého pixelu (0 = papír, i + 1 = komponenta i). */
export function maskComponents(m: Mask): { labels: Int32Array; stats: ComponentStats[] } {
  const { width: w, height: h, data } = m;
  const labels = new Int32Array(w * h);
  const stats: ComponentStats[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (!data[start] || labels[start]) continue;
    const id = stats.length + 1;
    const s: ComponentStats = { area: 0, x0: w, y0: h, x1: 0, y1: 0 };
    labels[start] = id;
    stack.push(start);
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p - x) / w;
      s.area++;
      if (x < s.x0) s.x0 = x;
      if (y < s.y0) s.y0 = y;
      if (x + 1 > s.x1) s.x1 = x + 1;
      if (y + 1 > s.y1) s.y1 = y + 1;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
        if (q >= 0 && q < w * h && data[q] && !labels[q]) {
          labels[q] = id;
          stack.push(q);
        }
      }
    }
    stats.push(s);
  }
  return { labels, stats };
}

export interface WallMask {
  mask: Mask;
  /** Velikost jádra otevření (px). */
  kernelPx: number;
  /** Tloušťky stěn naměřené v obrázku (px). */
  wallsPx: number[];
  threshold: number;
  /** Veškerý inkoust po prahu (tenké čáry včetně oblouků dveří). */
  ink: Mask;
}

/** Jádro jako podíl nejtenčí stěny: dost malé, aby stěna přežila, dost velké na čáry. */
const KERNEL_SHARE = 0.6;

/** Jádro otevření pro nejtenčí stěnu dané tloušťky (px), např. ze vzorové stěny. */
export const kernelForWallPx = (wallPx: number) => Math.max(3, Math.round(KERNEL_SHARE * wallPx));
/**
 * Zbytek se zahodí, je-li jeho delší strana kratší než tolik tlouštěk nejtenčí stěny
 * (nožky patkového písma, kusy nábytku; sonda hero-floorplan: nožky 30 px při stěně 8 px).
 */
const MIN_LENGTH_WALLS = 5;
/** Krátký zbytek se ponechá jako sloup, je-li i jeho kratší strana aspoň tolik tlouštěk stěny. */
const MIN_PILLAR_WALLS = 2;

export function wallMask(img: GrayImage, opts: { kernelPx?: number } = {}): WallMask {
  const threshold = otsuThreshold(img);
  const ink = inkMask(img, threshold);
  const widths = strokeWidths(ink);
  const thinnest = widths.wallsPx[0];
  const kernelPx =
    opts.kernelPx ?? (thinnest ? kernelForWallPx(thinnest) : Math.max(3, 2 * widths.linePx + 1));
  const opened = openMask(ink, kernelPx);
  const { labels, stats } = maskComponents(opened);
  const wallPx = opts.kernelPx !== undefined || !thinnest ? kernelPx / KERNEL_SHARE : thinnest;
  const minLength = MIN_LENGTH_WALLS * wallPx;
  // dlouhé zbytky jsou stěny; krátké jen tehdy, když jsou tlusté v obou směrech (sloup, pilíř)
  const keep = stats.map(
    (s) =>
      Math.max(s.x1 - s.x0, s.y1 - s.y0) >= minLength ||
      Math.min(s.x1 - s.x0, s.y1 - s.y0) >= MIN_PILLAR_WALLS * wallPx,
  );
  const data = new Uint8Array(opened.data.length);
  for (let i = 0; i < data.length; i++) if (labels[i] && keep[labels[i]! - 1]) data[i] = 1;
  return {
    mask: { width: img.width, height: img.height, data },
    kernelPx,
    wallsPx: widths.wallsPx,
    threshold,
    ink,
  };
}
