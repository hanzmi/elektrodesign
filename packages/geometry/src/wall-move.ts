import type { Id, Project } from '@ed/core';
import { lineIntersection } from './segment';
import { type Vec2, add, cross, normalize, perpLeft, scale, sub } from './vec2';

/** Pod tímto sinem úhlu jsou dvě stěny rovnoběžné (jedna přímka). */
const PARALLEL_SIN = 1e-3;

export interface NodeMove {
  nodeId: Id;
  x: number;
  y: number;
}

/** Stěny napojené na uzel a směr od uzlu k jejich druhému konci. */
function wallsAtNode(project: Project, nodeId: Id): { id: Id; dir: Vec2 }[] {
  const node = project.wallNodes[nodeId]!;
  const out: { id: Id; dir: Vec2 }[] = [];
  for (const w of Object.values(project.walls)) {
    const farId = w.startNode === nodeId ? w.endNode : w.endNode === nodeId ? w.startNode : null;
    const far = farId && project.wallNodes[farId];
    if (!far) continue;
    out.push({ id: w.id, dir: normalize(sub(far, node)) });
  }
  return out;
}

/**
 * Přímý běh stěny: stěna a všechny stěny na stejné přímce napojené přes uzly
 * (dlouhá stěna rozdělená T-styky). Vrací id stěn a jejich uzly.
 */
export function straightRun(
  project: Project,
  wallId: Id,
): { walls: Set<Id>; nodes: Set<Id>; dir: Vec2 } | null {
  const wall = project.walls[wallId];
  const a = wall && project.wallNodes[wall.startNode];
  const b = wall && project.wallNodes[wall.endNode];
  if (!wall || !a || !b) return null;
  const u = normalize(sub(b, a));
  const run = new Set<Id>([wallId]);
  const nodes = new Set<Id>();
  const queue = [wall.startNode, wall.endNode];
  while (queue.length) {
    const nodeId = queue.pop()!;
    if (nodes.has(nodeId)) continue;
    nodes.add(nodeId);
    for (const n of wallsAtNode(project, nodeId)) {
      if (run.has(n.id) || Math.abs(cross(n.dir, u)) >= PARALLEL_SIN) continue;
      run.add(n.id);
      const w = project.walls[n.id]!;
      queue.push(w.startNode === nodeId ? w.endNode : w.startNode);
    }
  }
  return { walls: run, nodes, dir: u };
}

/**
 * Nové polohy uzlů při posunu stěny kolmo o `offsetMm` (kladně ve směru levé normály osy
 * od počátečního k koncovému uzlu). Posune se celá přímá stěna, i když je rozdělená T-styky.
 * Uzel s jedinou nerovnoběžnou sousední stěnou klouže po její ose, takže sousední stěny
 * zachovají směr (pravé úhly v rozích zůstanou pravé). Volný konec se posune kolmo.
 */
export function planWallMove(project: Project, wallId: Id, offsetMm: number): NodeMove[] | null {
  const wall = project.walls[wallId];
  const a = wall && project.wallNodes[wall.startNode];
  const b = wall && project.wallNodes[wall.endNode];
  if (!wall || !a || !b) return null;
  const u = normalize(sub(b, a));
  const shift = scale(perpLeft(u), offsetMm);
  const parallel = (d: Vec2) => Math.abs(cross(d, u)) < PARALLEL_SIN;

  const { walls: run, nodes } = straightRun(project, wallId)!;

  const moves: NodeMove[] = [];
  for (const nodeId of nodes) {
    const node = project.wallNodes[nodeId]!;
    const target = add(node, shift);
    const others = wallsAtNode(project, nodeId).filter((n) => !run.has(n.id));
    let pos = target;
    if (others.length === 1 && !parallel(others[0]!.dir)) {
      const x = lineIntersection(node, others[0]!.dir, target, u);
      if (x) pos = x.point;
    }
    moves.push({ nodeId, x: pos.x, y: pos.y });
  }
  return moves;
}
