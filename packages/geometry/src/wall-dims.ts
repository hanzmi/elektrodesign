import type { Command, Id, Project } from '@ed/core';
import { moveWall, moveWallNode } from './commands';
import { wallOutlines } from './outline';
import { floorWalls } from './plan';
import { type Vec2, add, cross, dot, normalize, perpLeft, scale, sub } from './vec2';
import { straightRun } from './wall-move';

export interface FaceSpan {
  /** Začátek a konec kótovaného úseku na líci stěny. */
  a: Vec2;
  b: Vec2;
  lengthMm: number;
  /** Uzel osy na konci úseku (ve směru kótování); jeho stěna se posune při přepsání kóty. */
  endNode: Id;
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
    const edges: { s0: number; s1: number; p0: Vec2; p1: Vec2; endNode: Id }[] = [];
    for (const w of walls) {
      if (!run.walls.has(w.id)) continue;
      const o = outlines.get(w.id)!;
      // levá/pravá strana vůči ose stěny; pokud stěna vede opačně než u, strany se prohodí
      const sameDir = dot(normalize(sub(w.b, w.a)), u) > 0;
      const useLeft = (side === 'left') === sameDir;
      const [p, q] = useLeft ? [o[0], o[1]] : [o[3], o[2]];
      const [p0, p1] = along(p) <= along(q) ? [p, q] : [q, p];
      const endNode = along(w.b) >= along(w.a) ? w.endNode : w.startNode;
      edges.push({ s0: along(p0), s1: along(p1), p0, p1, endNode });
    }
    edges.sort((x, y) => x.s0 - y.s0);
    const spans: FaceSpan[] = [];
    for (const e of edges) {
      const last = spans.at(-1);
      if (last && e.s0 - along(last.b) <= GAP_MM) {
        last.b = e.p1;
        last.lengthMm = along(last.b) - along(last.a);
        last.endNode = e.endNode;
      } else {
        spans.push({ a: e.p0, b: e.p1, lengthMm: e.s1 - e.s0, endNode: e.endNode });
      }
    }
    const normal = side === 'left' ? nLeft : scale(nLeft, -1);
    const mid = spans[0] ? scale(add(spans[0].a, spans[0].b), 0.5) : origin;
    sides.push({ side, interior: isInside(add(mid, scale(normal, 10))), normal, spans });
  }
  return { sides };
}

/**
 * Příkaz, který změní délku kótovaného úseku na `newLengthMm`: posune stěnu napojenou na konci
 * úseku (příčku nebo koncovou stěnu) ve směru kótování. Na volném konci stěnu prodlouží.
 * Vrací null, když se nic nemění.
 */
export function resizeFaceSpan(
  project: Project,
  wallId: Id,
  span: Pick<FaceSpan, 'lengthMm' | 'endNode'>,
  newLengthMm: number,
): Command | null {
  const run = straightRun(project, wallId);
  const node = project.wallNodes[span.endNode];
  if (!run || !node || !(newLengthMm > 0)) return null;
  const delta = newLengthMm - span.lengthMm;
  if (Math.abs(delta) < 0.5) return null;
  const u = run.dir;
  // nerovnoběžná stěna napojená v koncovém uzlu
  const end = Object.values(project.walls).find((w) => {
    if (run.walls.has(w.id) || (w.startNode !== span.endNode && w.endNode !== span.endNode)) {
      return false;
    }
    const a = project.wallNodes[w.startNode]!;
    const b = project.wallNodes[w.endNode]!;
    return Math.abs(cross(normalize(sub(b, a)), u)) > 1e-3;
  });
  if (!end) {
    return moveWallNode({ id: span.endNode, x: node.x + u.x * delta, y: node.y + u.y * delta });
  }
  const a = project.wallNodes[end.startNode]!;
  const b = project.wallNodes[end.endNode]!;
  const k = dot(perpLeft(normalize(sub(b, a))), u);
  return moveWall({ id: end.id, offsetMm: delta / k });
}
