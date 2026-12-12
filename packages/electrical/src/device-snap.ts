import type { AnchorPlacement, Id, Point, Project } from '@ed/core';
import { distance, resolvePlacement } from '@ed/geometry';

export interface DeviceSnap {
  placement: AnchorPlacement;
  point: Point;
  guides: Point[][];
  kind: 'axis' | 'corner';
}

/** Přichycení v půdorysu podlaží. Rámečky se porovnávají podle středu. */
export function snapDevice(
  p: Project,
  floorId: Id,
  exclude: Id,
  pl: AnchorPlacement,
  tolerance: number,
): DeviceSnap | null {
  if (pl.kind === 'opening') return null;
  const at = resolvePlacement(p, pl);
  if (!at) return null;
  const refs = [...Object.values(p.devices), ...Object.values(p.assemblies)].flatMap((d) => {
    if (
      d.floorId !== floorId ||
      d.id === exclude ||
      d.placement.kind === 'assembly' ||
      d.placement.kind === 'opening'
    )
      return [];
    const point = resolvePlacement(p, d.placement);
    return point ? [{ point, anchor: d.placement }] : [];
  });
  if (pl.kind === 'free') {
    const point = { x: at.x, y: at.y };
    const guides: Point[][] = [];
    for (const axis of ['x', 'y'] as const) {
      let best = tolerance;
      let match: Point | undefined;
      for (const ref of refs) {
        const delta = Math.abs(at[axis] - ref.point[axis]);
        if (delta <= best) {
          match = ref.point;
          best = delta;
        }
      }
      if (match) {
        point[axis] = match[axis];
        guides.push([match, point]);
      }
    }
    return guides.length ? { point, placement: { ...pl, ...point }, guides, kind: 'axis' } : null;
  }
  const wall = p.walls[pl.wallId]!;
  const a = p.wallNodes[wall.startNode]!,
    b = p.wallNodes[wall.endNode]!;
  const len = distance(a, b);
  if (!len) return null;
  const unit = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  let best = tolerance;
  let result: DeviceSnap | null = null;
  const consider = (offsetMm: number, ref: Point, corner?: [Point, Point]) => {
    const delta = Math.abs(offsetMm - pl.offsetMm);
    if (delta > best || offsetMm <= 0 || offsetMm >= len) return;
    if (
      Object.values(p.openings).some(
        (o) => o.wallId === pl.wallId && Math.abs(o.offsetMm - offsetMm) < o.widthMm / 2 + 100,
      )
    )
      return;
    const placement = { ...pl, offsetMm };
    const point = resolvePlacement(p, placement)!;
    if (distance(point, ref) < 1) return;
    best = delta;
    result = {
      placement,
      point,
      kind: corner ? 'corner' : 'axis',
      guides: corner
        ? [
            [ref, corner[0]],
            [point, corner[1]],
          ]
        : [[ref, point]],
    };
  };
  for (const { point, anchor } of refs) {
    for (const axis of ['x', 'y'] as const) {
      if (Math.abs(unit[axis]) > 1e-6)
        consider(pl.offsetMm + (point[axis] - at[axis]) / unit[axis], point);
    }
    if (anchor.kind !== 'wall') continue;
    const other = p.walls[anchor.wallId]!;
    const start = p.wallNodes[other.startNode]!,
      end = p.wallNodes[other.endNode]!;
    const otherLen = distance(start, end);
    const nearStart = anchor.offsetMm <= otherLen / 2;
    const gap = nearStart ? anchor.offsetMm : otherLen - anchor.offsetMm;
    if (gap <= 0 || gap > len / 2) continue;
    const node = nearStart ? other.startNode : other.endNode;
    for (const fromStart of [true, false]) {
      const target = fromStart ? wall.startNode : wall.endNode;
      if (other.id === wall.id ? target === node : target !== node) continue;
      consider(fromStart ? gap : len - gap, point, [nearStart ? start : end, fromStart ? a : b]);
    }
  }
  return result;
}
