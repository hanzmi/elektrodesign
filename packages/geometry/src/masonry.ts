import type { Masonry, Opening } from '@ed/core';
import { openingWallSpan } from './opening';

type Hole = Pick<Opening, 'offsetMm' | 'widthMm' | 'sillMm' | 'heightMm' | 'kind' | 'swing'>;
type Box = { x: number; y: number; w: number; h: number };
export type BlockPiece = Box & { row: number; notches: Box[]; full: boolean };
const round = (n: number) => Math.round(n * 100) / 100;
function overlap(a: Box, b: Box) {
  const x = Math.max(a.x, b.x),
    y = Math.max(a.y, b.y);
  const w = round(Math.min(a.x + a.w, b.x + b.w) - x),
    h = round(Math.min(a.y + a.h, b.y + b.h) - y);
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}
// Oddělí samostatné díly. Rohový výřez zůstává součástí jednoho kusu.
function split(box: Box, holes: Box[]): Box[] {
  for (const o of holes) {
    const c = overlap(box, o);
    if (!c) continue;
    if (c.h === box.h || c.w === box.w) {
      const parts =
        c.h === box.h
          ? [
              { ...box, w: round(c.x - box.x) },
              { ...box, x: round(c.x + c.w), w: round(box.x + box.w - c.x - c.w) },
            ]
          : [
              { ...box, h: round(c.y - box.y) },
              { ...box, y: round(c.y + c.h), h: round(box.y + box.h - c.y - c.h) },
            ];
      return parts.filter((p) => p.w > 0 && p.h > 0).flatMap((p) => split(p, holes));
    }
  }
  return [box];
}

export function masonryPlan(axis: number, height: number, openings: Hole[], m: Masonry) {
  const width = round(axis + m.left + m.right),
    rise = round(height - m.top - m.base);
  if (
    !Object.values(m).every((v) => typeof v !== 'number' || Number.isFinite(v)) ||
    Math.min(width, rise, m.length, m.height, m.depth) <= 0 ||
    Math.min(m.joint, m.bed, m.top, m.base, m.shift) < 0 ||
    m.shift >= m.length
  )
    throw new Error(
      'Zkontrolujte rozměry zdiva a tvárnic. Posun musí být menší než délka tvárnice.',
    );
  const pitch = m.length + m.joint,
    step = m.height + m.bed;
  const rows = Math.ceil(rise / step);
  if (rows * (1 + Math.ceil(width / pitch)) > 10000 || rows > 500 || openings.length > 300)
    throw new Error('Příliš mnoho dílů. Zkontrolujte jednotky a rozměry v mm.');
  const holes = openings.flatMap((o) => {
    const { startMm, endMm } = openingWallSpan(o);
    const clipped = overlap(
      { x: 0, y: 0, w: width, h: rise },
      {
        x: round(startMm + m.left),
        y: round(o.sillMm - m.base),
        w: round(endMm - startMm),
        h: round(o.heightMm),
      },
    );
    return clipped ? [clipped] : [];
  });
  const pieces: BlockPiece[] = [];
  for (let i = 0; i < rows; i++) {
    const y = round(i * step),
      h = round(Math.min(m.height, rise - y));
    const active = holes.filter((o) => o.y < y + h && o.y + o.h > y);
    // Posun udává zkrácení první tvárnice v sudých řadách.
    const offset = i % 2 ? m.shift : 0;
    for (let j = 0; j * pitch - offset < width; j++) {
      const start = j * pitch - offset;
      const w = round(Math.min(width, start + m.length) - Math.max(0, start));
      if (w <= 0 || h <= 0) continue;
      const x = round(m.reverse ? width - Math.max(0, start) - w : Math.max(0, start));
      const tile = { x, y, w, h };
      const hits = active.filter((o) => overlap(tile, o));
      for (const p of split(tile, hits)) {
        const notches = hits.flatMap((o) => {
          const cut = overlap(p, o);
          return cut ? [cut] : [];
        });
        pieces.push({
          ...p,
          row: i + 1,
          notches,
          full: p.w === m.length && p.h === m.height && !notches.length,
        });
      }
    }
  }
  return { width, rise, holes, rows, pieces };
}
