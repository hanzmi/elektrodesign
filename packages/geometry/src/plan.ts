import type { Id, Project } from '@ed/core';
import type { Vec2 } from './vec2';

/** Zjednodušený pohled na stěnu pro geometrické výpočty. */
export interface WallAxis {
  id: Id;
  startNode: Id;
  endNode: Id;
  a: Vec2;
  b: Vec2;
  thicknessMm: number;
  /** Posun těla od osy ve směru `perpLeft`; uzly zůstávají na ose. */
  shiftMm?: number;
}

export function floorWalls(project: Project, floorId: Id): WallAxis[] {
  const out: WallAxis[] = [];
  for (const w of Object.values(project.walls)) {
    if (w.floorId !== floorId) continue;
    const a = project.wallNodes[w.startNode];
    const b = project.wallNodes[w.endNode];
    if (!a || !b) continue;
    out.push({
      id: w.id,
      startNode: w.startNode,
      endNode: w.endNode,
      a: { x: a.x, y: a.y },
      b: { x: b.x, y: b.y },
      thicknessMm: w.thicknessMm,
    });
  }
  // deterministické pořadí nezávislé na pořadí klíčů
  return out.sort((p, q) => (p.id < q.id ? -1 : p.id > q.id ? 1 : 0));
}
