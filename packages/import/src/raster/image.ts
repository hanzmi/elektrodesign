/**
 * Základ zpracování rastru (M6, Q1: vlastní TS bez OpenCV): šedotón, práh a tloušťky tahů.
 * Obrázky jsou prosté pole pixelů, takže vše běží v Node (testy) i ve Web Workeru.
 */

/** Šedotón 0 (černá) – 255 (bílá), řádek po řádku. */
export interface GrayImage {
  width: number;
  height: number;
  data: Uint8Array;
}

/** Binární maska: 1 = tah (inkoust), 0 = papír. */
export interface Mask {
  width: number;
  height: number;
  data: Uint8Array;
}

/** RGBA (ImageData) → šedotón podle jasu (Rec. 709); průhledné pixely jsou papír. */
export function toGray(rgba: ArrayLike<number>, width: number, height: number): GrayImage {
  const data = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const a = rgba[i * 4 + 3]! / 255;
    const y = 0.2126 * rgba[i * 4]! + 0.7152 * rgba[i * 4 + 1]! + 0.0722 * rgba[i * 4 + 2]!;
    data[i] = Math.round(y * a + 255 * (1 - a));
  }
  return { width, height, data };
}

/** Práh metodou Otsu (maximální rozptyl mezi třídami). */
export function otsuThreshold(img: GrayImage): number {
  const hist = new Float64Array(256);
  for (const v of img.data) hist[v]!++;
  const total = img.data.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i]!;
  let wB = 0;
  let sumB = 0;
  let best = 0;
  let t = 127;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]!;
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += i * hist[i]!;
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      t = i;
    }
  }
  return t;
}

/** Maska tahů: pixely tmavší nebo rovné prahu. */
export function inkMask(img: GrayImage, threshold = otsuThreshold(img)): Mask {
  const data = new Uint8Array(img.data.length);
  for (let i = 0; i < data.length; i++) data[i] = img.data[i]! <= threshold ? 1 : 0;
  return { width: img.width, height: img.height, data };
}

/**
 * Tloušťka tahu v každém pixelu = nejkratší z běhů inkoustu přes pixel ve čtyřech směrech
 * (úhlopříčný běh přes pás tloušťky t má t kroků, takže rohy a T-styky neměří délku stěny). Histogram vážený
 * počtem pixelů dá tloušťku tenkých čar (nábytek, rámy, oblouky) a shluky tlouštěk stěn
 * (FINDINGS §4: plné stěny jsou výrazně tlustší než čáry).
 */
export function strokeHistogram(mask: Mask): Float64Array {
  const { width: w, height: h, data } = mask;
  const best = new Float64Array(w * h).fill(Infinity);
  const dirs: [number, number, number][] = [
    [1, 0, 1],
    [0, 1, 1],
    [1, 1, 1],
    [1, -1, 1],
  ];
  const ink = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && data[y * w + x] === 1;
  const seen = new Uint8Array(w * h);
  for (const [dx, dy, f] of dirs) {
    seen.fill(0);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!data[i] || seen[i]) continue;
        // začátek běhu: couvnout proti směru
        let sx = x;
        let sy = y;
        while (ink(sx - dx, sy - dy)) {
          sx -= dx;
          sy -= dy;
        }
        let n = 0;
        for (let cx = sx, cy = sy; ink(cx, cy); cx += dx, cy += dy) n++;
        const len = n * f;
        for (let k = 0, cx = sx, cy = sy; k < n; k++, cx += dx, cy += dy) {
          const j = cy * w + cx;
          seen[j] = 1;
          if (len < best[j]!) best[j] = len;
        }
      }
    }
  }
  const hist = new Float64Array(Math.max(w, h) + 1);
  for (let i = 0; i < w * h; i++) if (data[i]) hist[Math.max(1, Math.round(best[i]!))]!++;
  return hist;
}

export interface StrokeWidths {
  /** Nejčastější tloušťka tenkých čar (px). */
  linePx: number;
  /** Tloušťky stěn (px), vzestupně – vážené mediány shluků. */
  wallsPx: number[];
}

/** Nejmenší podíl pixelů inkoustu, aby se shluk tloušťky počítal jako stěny. */
const WALL_SHARE = 0.01;

export function strokeWidths(mask: Mask): StrokeWidths {
  const hist = strokeHistogram(mask);
  let linePx = 1;
  for (let t = 1; t <= 4; t++) if (hist[t]! > hist[linePx]!) linePx = t;
  const total = hist.reduce((s, v) => s + v, 0);
  const minWall = Math.max(5, Math.ceil(2.5 * linePx));
  // vrcholy histogramu: nejvyšší hodnota v okolí ±r, dost pixelů v okolí a výrazné
  const reach = (t: number) => Math.max(2, Math.round(0.15 * t));
  const wallsPx: number[] = [];
  for (let t = minWall; t < hist.length; t++) {
    const r = reach(t);
    let isPeak = hist[t]! > 0;
    let mass = 0;
    for (let u = t - r; u <= t + r && isPeak; u++) {
      if (u < 0 || u >= hist.length) continue;
      if (hist[u]! > hist[t]! || (hist[u] === hist[t] && u < t)) isPeak = false;
      mass += hist[u]!;
    }
    // výrazný vrchol: aspoň 3× nad průměrem ramen (rampy z konců stěn a oken vrcholy netvoří)
    let shoulder = 0;
    let k = 0;
    for (const u of [t - 2 * r - 1, t - r - 1, t + r + 1, t + 2 * r + 1]) {
      if (u < 1 || u >= hist.length) continue;
      shoulder += hist[u]!;
      k++;
    }
    const prominent = hist[t]! >= 3 * (k ? shoulder / k : 0);
    if (isPeak && prominent && mass >= WALL_SHARE * total) wallsPx.push(t);
  }
  return { linePx, wallsPx };
}

/**
 * Tloušťka tahu v bodě (vzorová stěna, M6.md §4.6): nejkratší běh inkoustu přes bod ve
 * čtyřech směrech. Mimo inkoust se vezme nejbližší pixel inkoustu do `reach` px; jinak null.
 */
export function strokeWidthAt(mask: Mask, x: number, y: number, reach = 3): number | null {
  const { width: w, height: h, data } = mask;
  const ink = (px: number, py: number) =>
    px >= 0 && py >= 0 && px < w && py < h && data[py * w + px] === 1;
  let p: [number, number] | null = null;
  let bestD = Infinity;
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const d = dx * dx + dy * dy;
      if (d < bestD && ink(x + dx, y + dy)) {
        bestD = d;
        p = [x + dx, y + dy];
      }
    }
  }
  if (!p) return null;
  let min = Infinity;
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ] as const) {
    let n = 1;
    for (let k = 1; ink(p[0] + k * dx, p[1] + k * dy); k++) n++;
    for (let k = 1; ink(p[0] - k * dx, p[1] - k * dy); k++) n++;
    min = Math.min(min, n);
  }
  return min;
}
