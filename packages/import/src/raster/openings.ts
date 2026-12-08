import type { Id } from '@ed/core';
import {
  type Vec2,
  type WallAxis,
  type WallsFromOutlines,
  detectRooms,
  pointInPolygon,
} from '@ed/geometry';
import type { ImportProposal, ImportWarning } from '../propose/import';
import { MIN_OPENING_WIDTH_MM, type OpeningProposal } from '../propose/openings';
import { proposeRooms } from '../rooms/propose';
import type { GrayImage, Mask } from './image';
import { type RasterWalls, proposeRasterWalls } from './walls';

/**
 * Otvory z mezer ve stěnách rastru (docs/plan/M6.md Q4): mezera s dveřním obloukem
 * (čtvrtkruh tenké čáry o poloměru šířky mezery) = dveře se směrem otevírání; bez oblouku
 * v obvodové stěně okno, ve vnitřní dveře bez směru. Vše jde ke kontrole (`pending`).
 */

/** Podíl vzorků čtvrtkruhu na inkoustu, aby šlo o oblouk dveří (čárkovaný oblouk ~50 %). */
const ARC_COVERAGE = 0.45;
/** Úhly vzorků oblouku (°): konce u stěny a u křídla se vynechají, tam je inkoust vždy. */
const ARC_FROM_DEG = 15;
const ARC_TO_DEG = 75;
const ARC_SAMPLES = 24;
/** Křídlo bývá užší než stavební otvor (zárubeň, ostění): zkouší se poloměry jako podíl mezery. */
const ARC_RADII = [0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.05];
/** Jak daleko za lícem se zkouší, zda je strana stěny venku (mm). */
const OUTSIDE_PROBE_MM = 250;

type Swing = NonNullable<OpeningProposal['swing']>;

interface WallFrame {
  a: Vec2;
  u: Vec2;
  /** Kladná kolmice (−u.y, u.x): strana „right“ jako u PDF (osa y dolů). */
  n: Vec2;
  t: number;
}

const frameOf = (walls: WallsFromOutlines, i: number): WallFrame => {
  const w = walls.walls[i]!;
  const a = walls.nodes[w.start]!;
  const b = walls.nodes[w.end]!;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  return { a, u, n: { x: -u.y, y: u.x }, t: w.thicknessMm };
};

const at = (f: WallFrame, along: number, off: number): Vec2 => ({
  x: f.a.x + f.u.x * along + f.n.x * off,
  y: f.a.y + f.u.y * along + f.n.y * off,
});

/** Je v okolí bodu (±1 px) inkoust? */
function inkNear(ink: Mask, p: Vec2, mmPerPx: number): boolean {
  const cx = Math.round(p.x / mmPerPx);
  const cy = Math.round(p.y / mmPerPx);
  for (let y = cy - 1; y <= cy + 1; y++) {
    for (let x = cx - 1; x <= cx + 1; x++) {
      if (x >= 0 && y >= 0 && x < ink.width && y < ink.height && ink.data[y * ink.width + x])
        return true;
    }
  }
  return false;
}

/**
 * Nejlépe pokrytý čtvrtkruh (závěs na začátku/konci mezery, strana, poloměr podle ARC_RADII):
 * střed v závěsu na líci, od zavřeného křídla k otevřenému.
 */
function findSwing(
  ink: Mask,
  f: WallFrame,
  from: number,
  to: number,
  mmPerPx: number,
): { swing: Swing; coverage: number } | null {
  let best: { swing: Swing; coverage: number } | null = null;
  for (const share of ARC_RADII) {
    const r = (to - from) * share;
    for (const hinge of ['start', 'end'] as const) {
      for (const side of ['right', 'left'] as const) {
        const sgn = side === 'right' ? 1 : -1;
        const h = hinge === 'start' ? from : to;
        const toward = hinge === 'start' ? 1 : -1;
        let hits = 0;
        for (let k = 0; k < ARC_SAMPLES; k++) {
          const deg = ARC_FROM_DEG + ((ARC_TO_DEG - ARC_FROM_DEG) * k) / (ARC_SAMPLES - 1);
          const rad = (deg * Math.PI) / 180;
          const p = at(f, h + toward * r * Math.cos(rad), sgn * (f.t / 2 + r * Math.sin(rad)));
          if (inkNear(ink, p, mmPerPx)) hits++;
        }
        const coverage = hits / ARC_SAMPLES;
        if (!best || coverage > best.coverage) best = { swing: { hinge, side }, coverage };
      }
    }
  }
  return best;
}

export function proposeRasterOpenings(
  rw: Pick<RasterWalls, 'walls' | 'ink'>,
  mmPerPx: number,
): { openings: OpeningProposal[]; warnings: ImportWarning[] } {
  const { walls, ink } = rw;
  const axes: WallAxis[] = walls.walls.map((w, i) => ({
    id: String(i) as Id,
    startNode: String(w.start) as Id,
    endNode: String(w.end) as Id,
    a: walls.nodes[w.start]!,
    b: walls.nodes[w.end]!,
    thicknessMm: w.thicknessMm,
  }));
  const rooms = detectRooms(axes).rooms.map((r) => r.clearPolygon);
  const inside = (p: Vec2) => rooms.some((poly) => pointInPolygon(p, poly));

  const openings: OpeningProposal[] = [];
  const warnings: ImportWarning[] = [];
  for (const g of walls.gaps) {
    const width = g.toMm - g.fromMm;
    if (width < MIN_OPENING_WIDTH_MM) continue;
    const f = frameOf(walls, g.wall);
    const mid = (g.fromMm + g.toMm) / 2;
    // konce zaokrouhlené dovnitř, ať otvor nepřesáhne konec stěny
    const lo = Math.ceil(g.fromMm);
    const hi = Math.floor(g.toMm);
    const offsetMm = (lo + hi) / 2;
    const widthMm = hi - lo;
    const base = { wall: g.wall, offsetMm, widthMm, code: null, blindCode: null };
    const arc = findSwing(ink, f, g.fromMm, g.toMm, mmPerPx);
    if (arc && arc.coverage >= ARC_COVERAGE) {
      openings.push({ ...base, kind: 'door', swing: arc.swing, confidence: 0.7 });
      continue;
    }
    const probe = f.t / 2 + OUTSIDE_PROBE_MM;
    const exterior = !inside(at(f, mid, probe)) || !inside(at(f, mid, -probe));
    if (exterior) {
      openings.push({ ...base, kind: 'window', swing: null, confidence: 0.5 });
    } else {
      openings.push({ ...base, kind: 'door', swing: null, confidence: 0.4 });
      warnings.push({ kind: 'doorWithoutSwing', code: null, wall: g.wall, offsetMm });
    }
  }
  return { openings, warnings };
}

/** Celý návrh z obrázku: stěny, otvory, místnosti bez čísel (M6a, bez OCR). */
export function proposeRasterImport(
  img: GrayImage,
  opts: Parameters<typeof proposeRasterWalls>[1],
): ImportProposal & { raster: Omit<RasterWalls, 'walls'> } {
  const rw = proposeRasterWalls(img, opts);
  const { openings, warnings } = proposeRasterOpenings(rw, opts.mmPerPx);
  const rooms = proposeRooms([], rw.walls, { mmPerPt: 1 });
  const all: ImportWarning[] = [...warnings, ...rooms.warnings];
  for (const c of rw.walls.unclosedCorners) all.push({ kind: 'openCorner', ...c });
  const { walls, ...raster } = rw;
  return { walls, openings, rooms: rooms.rooms, warnings: all, raster };
}
