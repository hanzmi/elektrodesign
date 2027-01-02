import { FILM_CHANNELS, type TraceTile } from './path-tracer';

/**
 * Film kvalitního obrázku: součet vzorků, odšumění a převod na barvy obrazovky. Vše jde opakovat
 * nad stejným součtem, takže změna expozice nepotřebuje nový výpočet.
 */
export interface Film {
  width: number;
  height: number;
  /** Součty po `FILM_CHANNELS` číslech na bod. */
  sum: Float32Array;
  /** Počet vzorků v bodě; dlaždice končí v různou dobu. */
  samples: Uint16Array;
}
export const createFilm = (width: number, height: number): Film => ({
  ...{ width, height },
  sum: new Float32Array(width * height * FILM_CHANNELS),
  samples: new Uint16Array(width * height),
});
export function addTile(film: Film, tile: TraceTile, data: Float32Array): void {
  for (let j = 0; j < tile.height; j++) {
    const row = (tile.y + j) * film.width + tile.x;
    const from = j * tile.width * FILM_CHANNELS;
    const at = row * FILM_CHANNELS;
    for (let k = 0; k < tile.width * FILM_CHANNELS; k++) film.sum[at + k]! += data[from + k]!;
    for (let i = 0; i < tile.width; i++) film.samples[row + i]! += tile.samples;
  }
}
/** Dlaždice obrazu od středu, aby hlavní motiv byl vidět první. */
export function tilesOf(width: number, height: number, size = 64) {
  const out: { x: number; y: number; width: number; height: number }[] = [];
  for (let y = 0; y < height; y += size)
    for (let x = 0; x < width; x += size)
      out.push({ x, y, width: Math.min(size, width - x), height: Math.min(size, height - y) });
  const far = (t: (typeof out)[number]) =>
    Math.hypot(t.x + t.width / 2 - width / 2, t.y + t.height / 2 - height / 2);
  return out.sort((a, b) => far(a) - far(b));
}

const luminance = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** Jas, který v obraze vyjde jako střední šedá, cd/m²; 0 = film je prázdný nebo černý. */
export function filmKey(film: Film): number {
  // geometrický střed bez nejtmavších a nejsvětlejších bodů: okno ani roh snímek nepřebije
  const step = Math.max(1, Math.floor((film.width * film.height) / 40_000));
  const logs: number[] = [];
  for (let i = 0; i < film.samples.length; i += step) {
    const [n, o] = [film.samples[i]!, i * FILM_CHANNELS];
    if (!n) continue;
    const l = luminance(film.sum[o]!, film.sum[o + 1]!, film.sum[o + 2]!) / n;
    if (l > 0) logs.push(Math.log(l));
  }
  if (!logs.length) return 0;
  logs.sort((a, b) => a - b);
  const mid = logs.slice(Math.floor(logs.length * 0.1), Math.ceil(logs.length * 0.9));
  const middle = Math.exp(mid.reduce((a, b) => a + b, 0) / mid.length);
  // tmavé okolí nesmí přepálit světlou fasádu: nejsvětlejší dvacetina zůstane pod bílou
  const bright = Math.exp(logs[Math.floor(logs.length * 0.95)]!);
  return Math.max(middle, bright * 0.18);
}
/** Expoziční hodnota při ISO 100 pro měřený jas (konstanta měřidla 12,5). */
export const evOf = (key: number) => Math.log2((key * 100) / 12.5);
export const keyOf = (ev: number) => (2 ** ev * 12.5) / 100;

/**
 * Odšumění filtrem à-trous řízeným rozptylem (podle SVGF, Schied a kol. 2017): barva se vydělí
 * odrazivostí, takže textura zůstane ostrá, a průměruje se jen přes sousedy se stejnou normálou a
 * vzdáleností. Kde je bod už jistý, rozdíl jasu se bere jako skutečný stín a zůstane.
 */
export function denoise(film: Film, key = filmKey(film) || 1, passes = 5): Float32Array {
  const { width, height, sum, samples } = film;
  const n = width * height;
  let from = new Float32Array(n * 3);
  let to = new Float32Array(n * 3);
  let spread = new Float32Array(n);
  let next = new Float32Array(n);
  const soft = new Float32Array(n);
  const wide = new Float32Array(n);
  const guide = new Float32Array(n * 4);
  const albedo = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const o = i * FILM_CHANNELS;
    const count = Math.max(1, samples[i]!);
    let mean = 0;
    for (let c = 0; c < 3; c++) {
      const a = Math.max(0.02, sum[o + 3 + c]! / count);
      albedo[i * 3 + c] = a;
      const light = sum[o + c]! / count / a;
      mean += light / 3;
      from[i * 3 + c] = light / key;
      guide[i * 4 + c] = sum[o + 6 + c]! / count;
    }
    guide[i * 4 + 3] = sum[o + 9]! / count;
    // rozptyl průměru; z pár vzorků se odhadne jen hrubě, proto přirážka
    const v = Math.max(0, sum[o + 10]! / count - mean * mean) / count + (mean * mean) / count ** 2;
    spread[i] = v / key ** 2;
  }
  // bod na hraně dvou ploch nemá s kým průměrovat a zůstal by tečkou, proto převezme barvu okolí
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const g = i * 4;
      const around = [0, 0, 0];
      let alike = 0;
      let all = 0;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy++)
        for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx++) {
          const j = yy * width + xx;
          let turn = 0;
          for (let c = 0; c < 3; c++) {
            turn += (guide[g + c]! - guide[j * 4 + c]!) ** 2;
            around[c]! += from[j * 3 + c]! * albedo[j * 3 + c]!;
          }
          all++;
          const far = Math.abs(guide[g + 3]! - guide[j * 4 + 3]!);
          if (turn < 0.1 && far < 0.05 * guide[g + 3]!) alike++;
        }
      for (let c = 0; c < 3; c++)
        to[i * 3 + c] = alike > 3 ? from[i * 3 + c]! : around[c]! / all / albedo[i * 3 + c]!;
    }
  [from, to] = [to, from];
  const KERNEL = [3 / 8, 1 / 4, 1 / 16];
  for (let pass = 0; pass < passes; pass++) {
    const step = 1 << pass;
    // jas a rozptyl z okolí 5 × 5. Porovnávat přímo body by pod vzácným jasným bodem zahodilo
    // jeho světlo a obraz by ztmavl.
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        let l = 0;
        let v = 0;
        let k = 0;
        for (let yy = Math.max(0, y - 2); yy <= Math.min(height - 1, y + 2); yy++)
          for (let xx = Math.max(0, x - 2); xx <= Math.min(width - 1, x + 2); xx++) {
            const j = yy * width + xx;
            l += from[j * 3]! + from[j * 3 + 1]! + from[j * 3 + 2]!;
            v += spread[j]!;
            k++;
          }
        soft[y * width + x] = l / k;
        wide[y * width + x] = Math.sqrt(v / k);
      }
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const q = i * 3;
        const g = i * 4;
        const l = soft[i]!;
        const depth = guide[g + 3]!;
        const range = 1 / (1e-9 + 3 * (4 * wide[i]! + 0.002 * l));
        let r = 0;
        let gr = 0;
        let b = 0;
        let w = 0;
        let s = 0;
        for (let dy = -2; dy <= 2; dy++) {
          const yy = y + dy * step;
          if (yy < 0 || yy >= height) continue;
          for (let dx = -2; dx <= 2; dx++) {
            const xx = x + dx * step;
            if (xx < 0 || xx >= width) continue;
            const j = yy * width + xx;
            const jq = j * 3;
            const jg = j * 4;
            const n0 = guide[g]! - guide[jg]!;
            const n1 = guide[g + 1]! - guide[jg + 1]!;
            const n2 = guide[g + 2]! - guide[jg + 2]!;
            const e =
              (n0 * n0 + n1 * n1 + n2 * n2) * 30 +
              Math.abs(depth - guide[jg + 3]!) /
                (0.02 * depth * (1 + Math.sqrt(dx * dx + dy * dy) * step * 0.25)) +
              Math.abs(l - soft[j]!) * range;
            if (e > 12) continue;
            const k =
              KERNEL[dx < 0 ? -dx : dx]! * KERNEL[dy < 0 ? -dy : dy]! * (e ? Math.exp(-e) : 1);
            r += from[jq]! * k;
            gr += from[jq + 1]! * k;
            b += from[jq + 2]! * k;
            s += spread[j]! * k * k;
            w += k;
          }
        }
        to[q] = r / w;
        to[q + 1] = gr / w;
        to[q + 2] = b / w;
        next[i] = s / (w * w);
      }
    [from, to] = [to, from];
    [spread, next] = [next, spread];
  }
  for (let i = 0; i < n * 3; i++) from[i] = from[i]! * key * albedo[i]!;
  return from;
}

/** Filmová křivka ACES (Stephen Hill), stejná jako v pracovním náhledu. */
function aces(r: number, g: number, b: number, out: Float64Array) {
  const f = (v: number) =>
    (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
  const x = f(0.59719 * r + 0.35458 * g + 0.04823 * b);
  const y = f(0.076 * r + 0.90834 * g + 0.01566 * b);
  const z = f(0.0284 * r + 0.13383 * g + 0.83777 * b);
  out[0] = 1.60475 * x - 0.53108 * y - 0.07367 * z;
  out[1] = -0.10208 * x + 1.10813 * y - 0.00605 * z;
  out[2] = -0.00327 * x - 0.07276 * y + 1.07602 * z;
}
const GAMMA = Uint8Array.from({ length: 4097 }, (_, i) => {
  const v = i / 4096;
  return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
});
/** Obrazové body RGBA. `colour` je výsledek `denoise`, bez něj se kreslí surový součet. */
export function develop(
  film: Film,
  key: number,
  colour: Float32Array | null,
  region = { x: 0, y: 0, width: film.width, height: film.height },
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(region.width * region.height * 4);
  // střední šedá 0,18 po křivce; 1/0,6 je předzesílení, které s ní používá i náhled
  const gain = key > 0 ? 0.18 / key / 0.6 : 0;
  const rgb = new Float64Array(3);
  for (let j = 0; j < region.height; j++)
    for (let i = 0; i < region.width; i++) {
      const at = (region.y + j) * film.width + region.x + i;
      const o = (j * region.width + i) * 4;
      const n = film.samples[at]!;
      out[o + 3] = 255;
      if (!n) continue;
      const [data, q, k] = colour
        ? [colour, at * 3, gain]
        : [film.sum, at * FILM_CHANNELS, gain / n];
      aces(data[q]! * k, data[q + 1]! * k, data[q + 2]! * k, rgb);
      for (let c = 0; c < 3; c++)
        out[o + c] = GAMMA[Math.round(Math.min(1, Math.max(0, rgb[c]!)) * 4096)]!;
    }
  return out;
}

/** Dosah filtru v řádcích: pět průchodů po 2 · 2ⁿ, okolí rozptylu a sousedi tečky. */
const REACH = 2 * 31 + 2 * 5 + 1;
/** Celý obraz po pásech, takže odšumění 4K nepotřebuje další kopie celého filmu. */
export function developFilm(film: Film, key: number, smooth: boolean) {
  const { width, height } = film;
  if (!smooth || !(key > 0)) return develop(film, key, null);
  const out = new Uint8ClampedArray(width * height * 4);
  const rows = 256;
  for (let y = 0; y < height; y += rows) {
    const top = Math.max(0, y - REACH);
    const bottom = Math.min(height, y + rows + REACH);
    const part: Film = {
      ...{ width, height: bottom - top },
      sum: film.sum.subarray(top * width * FILM_CHANNELS, bottom * width * FILM_CHANNELS),
      samples: film.samples.subarray(top * width, bottom * width),
    };
    const region = { x: 0, y: y - top, width, height: Math.min(rows, height - y) };
    out.set(develop(part, key, denoise(part, key), region), y * width * 4);
  }
  return out;
}

/** Rozpracovaný obraz zmenšený na nejvýš `side` bodů; prázdná místa zůstanou černá. */
export function previewFilm(film: Film, key: number, side: number) {
  const k = Math.min(1, side / Math.max(film.width, film.height));
  const small = createFilm(Math.round(film.width * k), Math.round(film.height * k));
  for (let y = 0; y < small.height; y++)
    for (let x = 0; x < small.width; x++) {
      const from = Math.floor((y + 0.5) / k) * film.width + Math.floor((x + 0.5) / k);
      const to = y * small.width + x;
      small.samples[to] = film.samples[from]!;
      for (let c = 0; c < 3; c++)
        small.sum[to * FILM_CHANNELS + c] = film.sum[from * FILM_CHANNELS + c]!;
    }
  return { width: small.width, height: small.height, data: develop(small, key, null) };
}
