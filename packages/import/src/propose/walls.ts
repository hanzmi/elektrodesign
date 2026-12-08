import { type OutlineSegment, type WallsFromOutlines, wallsFromOutlines } from '@ed/geometry';
import type { PdfPage, PdfPath } from '../pdf/types';
import { classifyPage, type ImportProfile } from '../profile/styles';

/** Obdélník výřezu v bodech listu (y dolů). */
export interface CropPt {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const bboxOf = (p: PdfPath): CropPt => {
  const xs = p.segments.flatMap((s) => [s.a.x, s.b.x]);
  const ys = p.segments.flatMap((s) => [s.a.y, s.b.y]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
};

/** Mezera mezi cestami stěn téhož půdorysu (pt); větší mezera = jiný výkres na listu. */
const CLUSTER_GAP_PT = 20;
const CROP_MARGIN_PT = 30;

/**
 * Výchozí výřez: obálka největšího shluku cest ve stylu stěny (podle počtu úseček).
 * Vynechá razítko, tabulky a vedlejší výkresy na listu. null = profil stěny nezná.
 */
export function suggestCrop(page: PdfPage, profile: ImportProfile): CropPt | null {
  const walls = classifyPage(page, profile).byClass.wall;
  if (walls.length === 0) return null;
  const boxes = walls.map(bboxOf);
  const parent = boxes.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const near = (a: CropPt, b: CropPt) =>
    a.x0 - CLUSTER_GAP_PT <= b.x1 &&
    b.x0 - CLUSTER_GAP_PT <= a.x1 &&
    a.y0 - CLUSTER_GAP_PT <= b.y1 &&
    b.y0 - CLUSTER_GAP_PT <= a.y1;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (near(boxes[i]!, boxes[j]!)) parent[find(i)] = find(j);
    }
  }
  const clusters = new Map<number, { box: CropPt; segments: number }>();
  boxes.forEach((b, i) => {
    const root = find(i);
    const c = clusters.get(root);
    const segs = walls[i]!.segments.length;
    if (!c) clusters.set(root, { box: { ...b }, segments: segs });
    else {
      c.box = {
        x0: Math.min(c.box.x0, b.x0),
        y0: Math.min(c.box.y0, b.y0),
        x1: Math.max(c.box.x1, b.x1),
        y1: Math.max(c.box.y1, b.y1),
      };
      c.segments += segs;
    }
  });
  const best = [...clusters.values()].sort((a, b) => b.segments - a.segments)[0]!.box;
  return {
    x0: Math.max(0, best.x0 - CROP_MARGIN_PT),
    y0: Math.max(0, best.y0 - CROP_MARGIN_PT),
    x1: Math.min(page.widthPt, best.x1 + CROP_MARGIN_PT),
    y1: Math.min(page.heightPt, best.y1 + CROP_MARGIN_PT),
  };
}

export interface ProposeWallsOptions {
  mmPerPt: number;
  /** Výřez listu; bez něj celý list (bez rámečku). */
  crop?: CropPt;
}

/** Úsečky ve stylu stěny uvnitř výřezu, převedené na mm listu (počátek vlevo nahoře). */
export function wallSegmentsMm(
  page: PdfPage,
  profile: ImportProfile,
  opts: ProposeWallsOptions,
): OutlineSegment[] {
  const inside = (x: number, y: number) =>
    !opts.crop ||
    (x >= opts.crop.x0 && x <= opts.crop.x1 && y >= opts.crop.y0 && y <= opts.crop.y1);
  const k = opts.mmPerPt;
  return classifyPage(page, profile)
    .byClass.wall.flatMap((p) => p.segments)
    .filter((s) => s.kind === 'line' && inside(s.a.x, s.a.y) && inside(s.b.x, s.b.y))
    .map((s) => ({ a: { x: s.a.x * k, y: s.a.y * k }, b: { x: s.b.x * k, y: s.b.y * k } }));
}

export function proposeWalls(
  page: PdfPage,
  profile: ImportProfile,
  opts: ProposeWallsOptions,
): WallsFromOutlines {
  return wallsFromOutlines(wallSegmentsMm(page, profile, opts), {
    thicknessesMm: profile.wallThicknessesMm,
    // se skladbami v profilu nevznikne stěna z dvojice jiné tloušťky (šrafy, zábradlí)
    strictThickness: true,
  });
}
