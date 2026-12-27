import type { Id, Point } from '@ed/core';
import { projectOnSegment } from '@ed/geometry';

/** Úsek trasy tak, jak se kreslí (souřadnice podlaží). */
export interface RouteLine {
  id: Id;
  a: Point;
  b: Point;
}

/** Úsek pod bodem: poslední nakreslený v dosahu, tedy ten navrchu; jinak nejbližší. */
export function lineAt(lines: readonly RouteLine[], at: Point, reachMm: number): Id | null {
  let near: { id: Id; d: number } | null = null;
  for (let i = lines.length - 1; i >= 0; i--) {
    const { id, a, b } = lines[i]!;
    const d = projectOnSegment(at, a, b).distance;
    if (d <= reachMm) return id;
    if (!near || d < near.d) near = { id, d };
  }
  return near?.id ?? null;
}

/** Uzel pod bodem: poslední nakreslený v dosahu; jinak nejbližší. */
export function nodeAt<T extends Point>(nodes: readonly T[], at: Point, reachMm: number): T | null {
  let near: { n: T; d: number } | null = null;
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i]!;
    const d = Math.hypot(n.x - at.x, n.y - at.y);
    if (d <= reachMm) return n;
    if (!near || d < near.d) near = { n, d };
  }
  return near?.n ?? null;
}
