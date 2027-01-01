import {
  type Placement,
  type Vec2,
  applyPlacement,
  distance,
  placementFromTwoPairs,
} from '@ed/geometry';
import type { PdfPage } from '../pdf/types';
import { proposeWalls } from '../propose/walls';
import { suggestDxfProfile } from './suggest';

/**
 * Zarovnání výkresu s podlažím: hledá se posun a otočení po 90°, při kterém se rohy a styky stěn
 * z výkresu kryjí se stěnami projektu.
 */

export type DrawingPlacement = Pick<Placement, 'offsetMm' | 'rotationDeg'>;

export interface DrawingMatch extends DrawingPlacement {
  /** Uzly stěn projektu, které ve výkresu mají protějšek. */
  matched: number;
  total: number;
}

/** Uzly stěn rozpoznané ve výkresu, mm listu. Bere celý list, i víc půdorysů vedle sebe. */
export function drawingWallNodes(page: PdfPage, mmPerPt: number): Vec2[] {
  const profile = suggestDxfProfile(
    page,
    { id: 'align', name: '', styleRules: [], wallThicknessesMm: [] },
    { mmPerPt },
  );
  return proposeWalls(page, profile, { mmPerPt }).nodes.map(({ x, y }) => ({ x, y }));
}

/** O kolik se uzel smí lišit: stěny překreslené z PDF nebo ručně nesedí na milimetr. */
const TOLERANCE_MM = 60;
const MIN_MATCHES = 4;
/** Podíl uzlů podlaží, který musí mít ve výkresu protějšek. */
const MIN_SHARE = 0.5;

/** Mřížka bodů pro rychlé hledání protějšku v toleranci. */
function lookup(points: readonly Vec2[]) {
  const cells = new Map<string, Vec2[]>();
  const cell = (v: number) => Math.floor(v / TOLERANCE_MM);
  for (const p of points) {
    const k = `${cell(p.x)},${cell(p.y)}`;
    const list = cells.get(k);
    if (list) list.push(p);
    else cells.set(k, [p]);
  }
  return (q: Vec2): Vec2 | null => {
    let best: Vec2 | null = null;
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const p of cells.get(`${cell(q.x) + i},${cell(q.y) + j}`) ?? [])
          if (distance(p, q) <= TOLERANCE_MM && (!best || distance(p, q) < distance(best, q)))
            best = p;
    return best;
  };
}

export function matchDrawing(
  drawing: readonly Vec2[],
  floor: readonly Vec2[],
): DrawingMatch | null {
  if (floor.length < MIN_MATCHES || drawing.length < MIN_MATCHES) return null;
  const nearFloor = lookup(floor);
  let best: DrawingMatch | null = null;
  for (const rotationDeg of [0, 90, 180, 270]) {
    const turned = drawing.map((p) => applyPlacement(p, { offsetMm: { x: 0, y: 0 }, rotationDeg }));
    // posuny dvojic uzlů se sečtou v mřížce; správný posun se opakuje nejčastěji
    const votes = new Map<string, { n: number; x: number; y: number }>();
    for (const a of turned)
      for (const b of floor) {
        const [x, y] = [b.x - a.x, b.y - a.y];
        const k = `${Math.round(x / TOLERANCE_MM)},${Math.round(y / TOLERANCE_MM)}`;
        const v = votes.get(k);
        if (v) {
          v.n += 1;
          v.x += x;
          v.y += y;
        } else votes.set(k, { n: 1, x, y });
      }
    const top = [...votes.values()].sort((p, q) => q.n - p.n).slice(0, 12);
    for (const v of top) {
      let offset = { x: v.x / v.n, y: v.y / v.n };
      let pairs: [Vec2, Vec2][] = [];
      for (let round = 0; round < 2; round++) {
        pairs = turned.flatMap((p): [Vec2, Vec2][] => {
          const hit = nearFloor({ x: p.x + offset.x, y: p.y + offset.y });
          return hit ? [[p, hit]] : [];
        });
        if (pairs.length === 0) break;
        offset = {
          x: median(pairs.map(([p, q]) => q.x - p.x)),
          y: median(pairs.map(([p, q]) => q.y - p.y)),
        };
      }
      const matched = new Set(pairs.map(([, q]) => q)).size;
      if (matched < MIN_MATCHES || matched < MIN_SHARE * floor.length) continue;
      // souměrný dům sedí i otočený; neotočený výkres má přednost
      if (!best || matched > best.matched)
        best = { offsetMm: offset, rotationDeg, matched, total: floor.length };
    }
  }
  return best;
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const i = values.length >> 1;
  return values.length % 2 ? values[i]! : (values[i - 1]! + values[i]!) / 2;
}

/** O kolik se smí lišit vzdálenost dvou bodů ve výkresu a na podlaží. */
const MAX_SCALE_ERROR = 0.03;

/**
 * Zarovnání podle dvou dvojic bodů (výkres v mm listu, podlaží). `scale`: vzdálenosti nesedí, body
 * nebo jednotka výkresu jsou špatně; `same`: body splývají.
 */
export function alignByPoints(
  a: readonly [drawing: Vec2, floor: Vec2],
  b: readonly [drawing: Vec2, floor: Vec2],
):
  | { ok: true; placement: DrawingPlacement }
  | { ok: false; reason: 'scale' | 'same'; ratio: number } {
  if (distance(a[0], b[0]) < 1 || distance(a[1], b[1]) < 1)
    return { ok: false, reason: 'same', ratio: 0 };
  const p = placementFromTwoPairs(a[0], b[0], a[1], b[1]);
  if (Math.abs(p.scaleRatio - 1) > MAX_SCALE_ERROR)
    return { ok: false, reason: 'scale', ratio: p.scaleRatio };
  return { ok: true, placement: { offsetMm: p.offsetMm, rotationDeg: p.rotationDeg } };
}
