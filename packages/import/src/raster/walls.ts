import { type OutlineSegment, type WallsFromOutlines, wallsFromOutlines } from '@ed/geometry';
import type { GrayImage, Mask } from './image';
import { wallMask } from './mask';

/**
 * Stěny z rastru (docs/plan/M6.md §2, „klíčový nápad“): okraj masky stěn se rozloží na
 * vodorovné a svislé hrany mezi pixely, sloučí do úseček a v mm pošle do stejného
 * `wallsFromOutlines` jako líce z PDF (párování, rohy, T-styky, mezery = otvory).
 */

/** Hrana obrysu v px: souřadnice `c` (y u vodorovné, x u svislé), rozsah s0..s1, strana inkoustu. */
interface Run {
  c: number;
  s0: number;
  s1: number;
  side: number;
}

/**
 * Schody o 1 px v jednom líci (vyhlazení, mírné natočení) se spojí do jedné úsečky
 * s váženým průměrem souřadnice; jinak by se líc rozpadl a nespároval s protějším.
 */
function mergeSteps(runs: Run[]): Run[] {
  const sorted = [...runs].sort((a, b) => a.s0 - b.s0 || a.c - b.c);
  const used = new Set<number>();
  const out: Run[] = [];
  sorted.forEach((r, i) => {
    if (used.has(i)) return;
    used.add(i);
    let s0 = r.s0;
    let s1 = r.s1;
    let sum = r.c * (r.s1 - r.s0);
    let len = r.s1 - r.s0;
    for (let grew = true; grew;) {
      grew = false;
      const mean = sum / len;
      sorted.forEach((q, j) => {
        if (used.has(j) || q.side !== r.side || Math.abs(q.c - mean) > 1) return;
        if (q.s0 !== s1 && q.s1 !== s0) return;
        used.add(j);
        s0 = Math.min(s0, q.s0);
        s1 = Math.max(s1, q.s1);
        sum += q.c * (q.s1 - q.s0);
        len += q.s1 - q.s0;
        grew = true;
      });
    }
    out.push({ c: sum / len, s0, s1, side: r.side });
  });
  return out;
}

/**
 * Hrany obrysu masky v mm (souřadnice = okraje pixelů × měřítko, osa y dolů).
 * Hrana se dělí tam, kde se mění strana inkoustu; schody o 1 px se srovnají (`mergeSteps`)
 * a úsečky kratší než `minLengthPx` se vynechají.
 */
export function maskOutline(
  m: Mask,
  mmPerPx: number,
  opts: { minLengthPx?: number } = {},
): OutlineSegment[] {
  const { width: w, height: h, data } = m;
  const minLen = opts.minLengthPx ?? 1;
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < w && y < h ? data[y * w + x]! : 0);
  // vodorovné hrany: rozhraní mezi řádky c - 1 a c; svislé: mezi sloupci c - 1 a c
  const scan = (horizontal: boolean): Run[] => {
    const runs: Run[] = [];
    const lines = horizontal ? h : w;
    const len = horizontal ? w : h;
    for (let c = 0; c <= lines; c++) {
      let start = 0;
      let side = 0;
      for (let i = 0; i <= len; i++) {
        const s = i < len ? (horizontal ? at(i, c) - at(i, c - 1) : at(c, i) - at(c - 1, i)) : 0;
        if (s !== side) {
          if (side !== 0) runs.push({ c, s0: start, s1: i, side });
          start = i;
          side = s;
        }
      }
    }
    return runs;
  };
  const out: OutlineSegment[] = [];
  for (const horizontal of [true, false]) {
    for (const r of mergeSteps(scan(horizontal))) {
      if (r.s1 - r.s0 < minLen) continue;
      const [a, b] = horizontal
        ? [
            { x: r.s0, y: r.c },
            { x: r.s1, y: r.c },
          ]
        : [
            { x: r.c, y: r.s0 },
            { x: r.c, y: r.s1 },
          ];
      // zdivo pod vodorovnou hranou / vpravo od svislé leží vlevo od směru a → b
      const ink = (horizontal ? r.side : -r.side) as 1 | -1;
      out.push({
        a: { x: a.x * mmPerPx, y: a.y * mmPerPx },
        b: { x: b.x * mmPerPx, y: b.y * mmPerPx },
        ink,
      });
    }
  }
  return out;
}

export interface RasterWalls {
  walls: WallsFromOutlines;
  /** Tloušťky stěn z obrázku: px × měřítko, zaokrouhleno na 5 mm (Q5). */
  thicknessesMm: number[];
  mask: Mask;
  /** Veškerý inkoust (pro oblouky dveří). */
  ink: Mask;
  kernelPx: number;
  wallsPx: number[];
}

const round5 = (mm: number) => Math.round(mm / 5) * 5;

export function proposeRasterWalls(
  img: GrayImage,
  opts: {
    mmPerPx: number;
    kernelPx?: number;
    /** Skladby zadané uživatelem (Q5); jinak tloušťky změřené v obrázku. */
    thicknessesMm?: readonly number[];
  },
): RasterWalls {
  const wm = wallMask(img, opts.kernelPx !== undefined ? { kernelPx: opts.kernelPx } : {});
  const thicknessesMm = opts.thicknessesMm?.length
    ? [...opts.thicknessesMm]
    : [...new Set(wm.wallsPx.map((t) => round5(t * opts.mmPerPx)))];
  const segments = maskOutline(wm.mask, opts.mmPerPx, { minLengthPx: Math.max(2, wm.kernelPx) });
  const walls = wallsFromOutlines(segments, {
    thicknessesMm,
    // tloušťka tahu kolísá o ±1 px
    snapToleranceMm: Math.max(15, 1.5 * opts.mmPerPx),
    faceToleranceMm: 1.5 * opts.mmPerPx,
    // dveře u T-styku: bez oblouku se rozpozná až v kroku otvorů, místnosti se ale oddělí
    tJoinGapMm: 1500,
    nearestByOverlap: true,
  });
  return {
    walls,
    thicknessesMm,
    mask: wm.mask,
    ink: wm.ink,
    kernelPx: wm.kernelPx,
    wallsPx: wm.wallsPx,
  };
}
