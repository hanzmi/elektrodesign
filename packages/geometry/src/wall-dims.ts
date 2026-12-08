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
  /** Uzel osy na začátku úseku (ve směru kótování). */
  startNode: Id;
  /** Uzel osy na konci úseku; jeho stěna se standardně posune při přepsání kóty. */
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
    const edges: { s0: number; s1: number; p0: Vec2; p1: Vec2; startNode: Id; endNode: Id }[] = [];
    for (const w of walls) {
      if (!run.walls.has(w.id)) continue;
      const o = outlines.get(w.id)!;
      // levá/pravá strana vůči ose stěny; pokud stěna vede opačně než u, strany se prohodí
      const sameDir = dot(normalize(sub(w.b, w.a)), u) > 0;
      const useLeft = (side === 'left') === sameDir;
      const [p, q] = useLeft ? [o[0], o[1]] : [o[3], o[2]];
      const [p0, p1] = along(p) <= along(q) ? [p, q] : [q, p];
      const forward = along(w.b) >= along(w.a);
      const endNode = forward ? w.endNode : w.startNode;
      const startNode = forward ? w.startNode : w.endNode;
      edges.push({ s0: along(p0), s1: along(p1), p0, p1, startNode, endNode });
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
        spans.push({
          a: e.p0,
          b: e.p1,
          lengthMm: e.s1 - e.s0,
          startNode: e.startNode,
          endNode: e.endNode,
        });
      }
    }
    const normal = side === 'left' ? nLeft : scale(nLeft, -1);
    const mid = spans[0] ? scale(add(spans[0].a, spans[0].b), 0.5) : origin;
    sides.push({ side, interior: isInside(add(mid, scale(normal, 10))), normal, spans });
  }
  return { sides };
}

/** Který konec kótovaného úseku se při přepsání kóty posune. */
export type SpanSide = 'start' | 'end' | 'both';

/**
 * Příkazy, které změní délku kótovaného úseku na `newLengthMm`. Posune se stěna napojená na
 * zvoleném konci úseku (příčka nebo koncová stěna), u `both` obě o polovinu. Na volném konci
 * se stěna prodlouží/zkrátí. Prázdné pole, když se nic nemění.
 */
export function resizeFaceSpan(
  project: Project,
  wallId: Id,
  span: Pick<FaceSpan, 'lengthMm' | 'startNode' | 'endNode'>,
  newLengthMm: number,
  side: SpanSide = 'end',
): Command[] {
  const run = straightRun(project, wallId);
  if (!run || !(newLengthMm > 0)) return [];
  const delta = newLengthMm - span.lengthMm;
  if (Math.abs(delta) < 0.5) return [];
  const u = run.dir;

  /** Posun konce úseku v uzlu `nodeId` o `shift` mm ve směru kótování. */
  const moveEnd = (nodeId: Id, shift: number): Command | null => {
    const node = project.wallNodes[nodeId];
    if (!node) return null;
    // nerovnoběžná stěna napojená v uzlu
    const end = Object.values(project.walls).find((w) => {
      if (run.walls.has(w.id) || (w.startNode !== nodeId && w.endNode !== nodeId)) return false;
      const a = project.wallNodes[w.startNode]!;
      const b = project.wallNodes[w.endNode]!;
      return Math.abs(cross(normalize(sub(b, a)), u)) > 1e-3;
    });
    if (!end) return moveWallNode({ id: nodeId, x: node.x + u.x * shift, y: node.y + u.y * shift });
    const a = project.wallNodes[end.startNode]!;
    const b = project.wallNodes[end.endNode]!;
    const k = dot(perpLeft(normalize(sub(b, a))), u);
    return moveWall({ id: end.id, offsetMm: shift / k });
  };

  const cmds =
    side === 'end'
      ? [moveEnd(span.endNode, delta)]
      : side === 'start'
        ? [moveEnd(span.startNode, -delta)]
        : [moveEnd(span.endNode, delta / 2), moveEnd(span.startNode, -delta / 2)];
  return cmds.filter((c): c is Command => c !== null);
}
