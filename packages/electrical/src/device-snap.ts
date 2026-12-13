import type { AnchorPlacement, Id, Point, Project } from '@ed/core';
import { equalSpacing, rowSpacing, type GapGuide, distance, resolvePlacement } from '@ed/geometry';

export interface DeviceSnap {
  placement: AnchorPlacement;
  point: Point;
  guides: Point[][];
  kind: 'axis' | 'corner' | 'spacing';
  gaps?: GapGuide[];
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
    const aligned = new Set<string>();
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
        aligned.add(axis);
        point[axis] = match[axis];
        guides.push([match, point]);
      }
    }
    const box = (p: Point) => ({ ...p, widthMm: 0, heightMm: 0 });
    const free = refs.filter((r) => r.anchor.kind === 'free').map((r) => box(r.point));
    for (const axis of ['x', 'y'] as const) {
      const match = rowSpacing(box(point), free, axis, aligned.has(axis) ? 0 : tolerance);
      if (!match || Math.abs(match.target - at[axis]) > tolerance) continue;
      point[axis] = match.target;
      return { point, placement: { ...pl, ...point }, guides, kind: 'spacing', gaps: match.gaps };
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
  const consider = (offsetMm: number, ref: Point, corner?: [Point, Point], gaps?: GapGuide[]) => {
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
      kind: gaps ? 'spacing' : corner ? 'corner' : 'axis',
      ...(gaps && { gaps }),
      guides: gaps
        ? []
        : corner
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
  const row = refs.flatMap(({ anchor }) =>
    anchor.kind === 'wall' && anchor.wallId === pl.wallId && anchor.side === pl.side
      ? [anchor.offsetMm]
      : [],
  );
  const spacing = equalSpacing(
    pl.offsetMm,
    0,
    row.map((n) => [n, n]),
    best,
  );
  if (spacing) {
    const pos = (n: number) => ({
      x: at.x + unit.x * (n - pl.offsetMm),
      y: at.y + unit.y * (n - pl.offsetMm),
    });
    consider(
      spacing.target,
      pos(row[0]!),
      undefined,
      spacing.gaps.map(([a, b]) => [pos(a), pos(b)]),
    );
  }
  return result;
}
