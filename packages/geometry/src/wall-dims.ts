import type { Id, Project } from '@ed/core';
import { wallOutlines } from './outline';
import { floorWalls } from './plan';
import { type Vec2, add, dot, normalize, perpLeft, scale, sub } from './vec2';
import { straightRun } from './wall-move';

export interface FaceSpan {
  /** Začátek a konec kótovaného úseku na líci stěny. */
  a: Vec2;
  b: Vec2;
  lengthMm: number;
}

export interface FaceSide {
  side: 'left' | 'right';
  /** Líc směřuje do místnosti (vnitřní kóta); jinak venkovní. */
  interior: boolean;
  /** Jednotková normála od osy stěny k tomuto líci (kam vynášet kótu). */
  normal: Vec2;
  spans: FaceSpan[];
}

/** Mezera mezi úseky líce, která už znamená napojenou stěnu (mm). */
const GAP_MM = 1;

/**
 * Vnitřní a venkovní kóty celé přímé stěny (i rozdělené T-styky): na každém líci řetězec úseků
 * mezi napojenými stěnami. Strana bez napojení je jeden úsek přes rohy (typicky venkovní kóta),
 * strana s příčkami se rozdělí po místnostech. `isInside` určí, zda je bod kousek před lícem
 * uvnitř místnosti.
 */
export function wallFaceDimensions(
  project: Project,
  floorId: Id,
  wallId: Id,
  isInside: (p: Vec2) => boolean,
): { sides: FaceSide[] } | null {
  const run = straightRun(project, wallId);
  if (!run) return null;
  const walls = floorWalls(project, floorId);
  const outlines = wallOutlines(walls);
  const u = run.dir;
  const nLeft = perpLeft(u);
  const origin = project.wallNodes[project.walls[wallId]!.startNode]!;
  const along = (p: Vec2) => dot(sub(p, origin), u);

  const sides: FaceSide[] = [];
  for (const side of ['left', 'right'] as const) {
    // hrany líce všech stěn běhu, převedené na interval podél směru u
    const edges: { s0: number; s1: number; p0: Vec2; p1: Vec2 }[] = [];
    for (const w of walls) {
      if (!run.walls.has(w.id)) continue;
      const o = outlines.get(w.id)!;
      // levá/pravá strana vůči ose stěny; pokud stěna vede opačně než u, strany se prohodí
      const sameDir = dot(normalize(sub(w.b, w.a)), u) > 0;
      const useLeft = (side === 'left') === sameDir;
      const [p, q] = useLeft ? [o[0], o[1]] : [o[3], o[2]];
      const [p0, p1] = along(p) <= along(q) ? [p, q] : [q, p];
      edges.push({ s0: along(p0), s1: along(p1), p0, p1 });
    }
    edges.sort((x, y) => x.s0 - y.s0);
    const spans: FaceSpan[] = [];
    for (const e of edges) {
      const last = spans.at(-1);
      if (last && e.s0 - along(last.b) <= GAP_MM) {
        last.b = e.p1;
        last.lengthMm = along(last.b) - along(last.a);
      } else {
        spans.push({ a: e.p0, b: e.p1, lengthMm: e.s1 - e.s0 });
      }
    }
    const normal = side === 'left' ? nLeft : scale(nLeft, -1);
    const mid = spans[0] ? scale(add(spans[0].a, spans[0].b), 0.5) : origin;
    sides.push({ side, interior: isInside(add(mid, scale(normal, 10))), normal, spans });
  }
  return { sides };
}
