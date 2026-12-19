import type { Masonry, Opening, Project, Wall } from '@ed/core';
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

type Corner = { half: number; oddThrough: boolean };
type Corners = { left?: Corner | undefined; right?: Corner | undefined };
export function masonryCorners(
  project: Pick<Project, 'wallNodes' | 'walls'>,
  wall: Wall,
  m: Masonry,
) {
  const warnings: string[] = [];
  function end(side: 'left' | 'right') {
    const id = side === 'left' ? wall.startNode : wall.endNode;
    const others = Object.values(project.walls).filter(
      (w) =>
        w.id !== wall.id && w.floorId === wall.floorId && (w.startNode === id || w.endNode === id),
    );
    if (!others.length) return;
    const skip = (reason: string): undefined => {
      warnings.push(
        (side === 'left' ? 'Začátek' : 'Konec') + ' bez automatické vazby – ' + reason + '.',
      );
    };
    const other = others[0]!;
    if (others.length !== 1 || wall.type === 'drywall' || other.type === 'drywall')
      return skip('nestandardní spoj');
    const n = other.masonry;
    if (m[side] || n?.[other.startNode === id ? 'left' : 'right']) return skip('ruční přesah');
    if (n && (m.base !== n.base || m.height !== n.height || m.bed !== n.bed))
      return skip('neshodné výšky řad');
    if (wall.heightMm - m.top !== other.heightMm - (n?.top ?? 0)) return skip('různá výška zdiva');
    const origin = project.wallNodes[id];
    function vector(w: Wall) {
      const a = project.wallNodes[w.startNode === id ? w.endNode : w.startNode];
      if (!origin || !a) return;
      const x = a.x - origin.x,
        y = a.y - origin.y,
        len = Math.hypot(x, y);
      if (len) return { x: x / len, y: y / len };
    }
    const a = vector(wall),
      b = vector(other);
    if (!a || !b || Math.abs(a.x * b.x + a.y * b.y) > 1e-6) return skip('nejde o pravý roh');
    if (!n) warnings.push('U sousední stěny bez plánu předpokládáme stejné řady.');
    if (n && n.depth !== other.thicknessMm)
      warnings.push('Tloušťka sousední tvárnice nesedí s půdorysem.');
    // Stejná priorita po celé stěně, i při obrácení směru kreslení.
    const diff = Math.abs(a.x) - Math.abs(b.x);
    return {
      half: other.thicknessMm / 2,
      oddThrough: Math.abs(diff) < 1e-6 ? a.x * a.y > 0 : diff > 0,
    };
  }
  const left = end('left'),
    right = end('right');
  return { left, right, warnings: [...new Set(warnings)] };
}
export function masonryPlan(
  axis: number,
  height: number,
  openings: Hole[],
  m: Masonry,
  corners: Corners = {},
) {
  const left = corners.left?.half ?? m.left,
    width = round(axis + left + (corners.right?.half ?? m.right)),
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
        x: round(startMm + left),
        y: round(o.sillMm - m.base),
        w: round(endMm - startMm),
        h: round(o.heightMm),
      },
    );
    return clipped ? [clipped] : [];
  });
  const courses = [];
  const pieces: BlockPiece[] = [];
  for (let i = 0; i < rows; i++) {
    const y = round(i * step),
      h = round(Math.min(m.height, rise - y));
    const active = holes.filter((o) => o.y < y + h && o.y + o.h > y);
    const inset = (c?: Corner) => (c && c.oddThrough !== (i % 2 === 0) ? 2 * c.half : 0);
    const l = inset(corners.left),
      r = inset(corners.right);
    if (width <= l + r) throw new Error('Stěna je pro vazbu rohů příliš krátká.');
    courses.push({ l, r, y, h, length: round(width - l - r) });
    const from = m.reverse ? r : l,
      to = width - (m.reverse ? l : r);
    // Posun udává zkrácení první tvárnice v sudých řadách.
    const offset = i % 2 ? m.shift : 0;
    for (let j = 0; j * pitch - offset < width; j++) {
      const start = j * pitch - offset;
      const w = round(Math.min(to, start + m.length) - Math.max(from, start));
      if (w <= 0 || h <= 0) continue;
      const x = round(m.reverse ? width - Math.max(from, start) - w : Math.max(from, start));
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
  return { width, rise, holes, rows, pieces, courses };
}
