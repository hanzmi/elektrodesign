import type { Id } from '@ed/core';
import { wallHalves } from './outline';
import type { WallAxis } from './plan';
import { lineIntersection } from './segment';
import {
  type Vec2,
  add as add2,
  cross,
  distance,
  dot,
  normalize,
  perpLeft,
  scale,
  sub,
} from './vec2';

/**
 * Sjednotí uzly na stejném místě a volný konec, který leží v jiném pasu, zkrátí k jeho líci. Stěny
 * se totiž mohou stýkat i bez společného uzlu.
 */
export function joinAxes(axes: WallAxis[]): WallAxis[] {
  const nodes: { id: Id; at: Vec2 }[] = [];
  const nodeAt = (id: Id, at: Vec2) => {
    const same = nodes.find((n) => distance(n.at, at) <= 1);
    if (!same) nodes.push({ id, at });
    return same?.id ?? id;
  };
  const merged = axes.map((a) => ({
    ...a,
    startNode: nodeAt(a.startNode, a.a),
    endNode: nodeAt(a.endNode, a.b),
  }));
  const ends = new Map<Id, number>();
  for (const a of merged)
    for (const n of [a.startNode, a.endNode]) ends.set(n, (ends.get(n) ?? 0) + 1);
  const shorten = (self: WallAxis, node: Id, at: Vec2, far: Vec2): Vec2 => {
    if (ends.get(node) !== 1) return at;
    for (const w of merged) {
      if (w.id === self.id) continue;
      const len = distance(w.a, w.b);
      if (!len) continue;
      const u = normalize(sub(w.b, w.a));
      const v = sub(at, w.a);
      const s = dot(v, u);
      const c = cross(u, v);
      const half = wallHalves(w);
      // posunutý pas se napojí i tehdy, když konec leží jen u jeho osy
      const near = Math.abs(c) <= w.thicknessMm / 2 || (c <= half.left && c >= -half.right);
      if (s < 0 || s > len || !near) continue;
      const side = Math.sign(cross(u, sub(far, w.a)));
      const dir = normalize(sub(far, at));
      if (!side || Math.abs(cross(u, dir)) < 0.2) continue;
      const face = add2(w.a, scale(perpLeft(u), side > 0 ? half.left : -half.right));
      const hit = lineIntersection(at, dir, face, u);
      const reach = w.shiftMm ? w.thicknessMm + Math.abs(w.shiftMm) : 0;
      if (hit && hit.s > -reach && hit.s < distance(at, far)) return hit.point;
    }
    return at;
  };
  return merged.map((a) => ({
    ...a,
    a: shorten(a, a.startNode, a.a, a.b),
    b: shorten(a, a.endNode, a.b, a.a),
  }));
}
