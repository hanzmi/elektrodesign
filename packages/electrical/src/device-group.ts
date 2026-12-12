import type { AnchorPlacement, Id, Project } from '@ed/core';
import {
  applies,
  distance,
  groupFor,
  hitsZone,
  moveDevice,
  resolveDevice,
  resolvePlacement,
  updateDevice,
} from '@ed/geometry';

export type GroupAction = 'height' | 'alignX' | 'alignY' | 'spreadX' | 'spreadY' | 'spreadWall';

export function planDeviceGroup(
  p: Project,
  ids: Id[],
  action: GroupAction,
  height: number,
  category: (code: string) => string,
) {
  const floor = p.devices[ids[0]!]?.floorId;
  if (!floor || ids.length < 2) return 'selection';
  const rows = [];
  for (const id of ids) {
    const d = p.devices[id];
    if (
      !d ||
      d.floorId !== floor ||
      d.locked ||
      d.placement.kind === 'assembly' ||
      d.placement.kind === 'opening'
    )
      return 'selection';
    const point = resolvePlacement(p, d.placement);
    if (!point) return 'selection';
    rows.push({ d, point, anchor: d.placement });
  }
  const first = rows[0]!;
  const axis = action === 'alignX' || action === 'spreadX' ? 'x' : 'y';
  const spread = action.startsWith('spread');
  if (spread && rows.length < 3) return 'count';
  if (action === 'spreadWall') {
    const wall = first.anchor;
    if (
      wall.kind !== 'wall' ||
      rows.some(
        ({ anchor: a }) => a.kind !== 'wall' || a.wallId !== wall.wallId || a.side !== wall.side,
      )
    )
      return 'wall';
  }
  const coordinate = (r: typeof first) =>
    action === 'spreadWall' && r.anchor.kind === 'wall' ? r.anchor.offsetMm : r.point[axis];
  if (spread) rows.sort((a, b) => coordinate(a) - coordinate(b));
  const start = coordinate(rows[0]!);
  const step = (coordinate(rows[rows.length - 1]!) - start) / (rows.length - 1);
  const others = Object.values(p.devices)
    .filter((d) => d.floorId === floor && !ids.includes(d.id))
    .map((d) => resolveDevice(p, d)?.pose);
  const commands = [];
  for (const [i, { d, anchor, point }] of rows.entries()) {
    let next: AnchorPlacement = anchor;
    if (action === 'height') {
      if (
        anchor.kind !== 'wall' ||
        d.mounting !== 'wall' ||
        !Number.isFinite(height) ||
        height <= 0 ||
        height > Math.min(p.floors[floor]!.clearHeightMm, p.walls[anchor.wallId]!.heightMm)
      )
        return 'invalidHeight';
    } else {
      const value = spread ? start + i * step : first.point[axis];
      if (anchor.kind === 'free') next = { ...anchor, [axis]: value };
      else {
        const w = p.walls[anchor.wallId]!,
          a = p.wallNodes[w.startNode]!,
          b = p.wallNodes[w.endNode]!;
        const length = distance(a, b);
        let offsetMm = anchor.offsetMm;
        if (action === 'spreadWall') offsetMm = value;
        else if (Math.abs(value - point[axis]) > 1e-6) {
          if (Math.abs(b[axis] - a[axis]) < 1e-6) return 'axis';
          offsetMm += ((value - point[axis]) * length) / (b[axis] - a[axis]);
        }
        if (offsetMm <= 0 || offsetMm >= length) return 'axis';
        if (
          Object.values(p.openings).some(
            (o) =>
              o.wallId === anchor.wallId && Math.abs(o.offsetMm - offsetMm) < o.widthMm / 2 + 100,
          )
        )
          return 'opening';
        next = { ...anchor, offsetMm };
      }
    }
    const pose = resolvePlacement(p, next);
    if (!pose) return 'selection';
    const target = groupFor(category(d.catalogCode));
    const h = action === 'height' ? height : d.heightMm;
    if (
      Object.values(p.protectionZones).some(
        (z) => z.floorId === floor && applies(z, target) && hitsZone(z, pose, pose, h),
      )
    )
      return 'zone';
    if (action === 'height') {
      if (d.heightMm !== height) commands.push(updateDevice({ id: d.id, heightMm: height }));
    } else {
      if (others.some((other) => other && distance(other, pose) < 200 - 1e-6)) return 'occupied';
      others.push(pose);
      if (distance(point, pose) > 1e-6) commands.push(moveDevice({ id: d.id, placement: next }));
    }
  }
  return commands;
}
