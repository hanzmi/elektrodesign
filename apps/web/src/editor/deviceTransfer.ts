import type { Device, Point, Project } from '@ed/core';
import {
  applies,
  distance,
  groupFor,
  hitsZone,
  resolveDevice,
  resolvePlacement,
} from '@ed/geometry';

export function transferDevices(
  p: Project,
  devices: Device[],
  delta: Point,
  copy: boolean,
  category: (code: string) => string,
) {
  let shift = delta;
  const reject = (
    error: 'selection' | 'axis' | 'opening' | 'occupied' | 'zone' | 'parallel',
    device?: Device,
  ) => ({ error, shift, blocked: device?.id, items: null });
  const first = devices[0];
  if (!first) return reject('selection');
  const floor = first.floorId;
  const base = devices.find((d) => d.placement.kind === 'wall')?.placement;
  if (base?.kind === 'wall') {
    const wall = p.walls[base.wallId];
    if (!wall) return reject('selection');
    const a = p.wallNodes[wall.startNode]!,
      b = p.wallNodes[wall.endNode]!;
    const length = distance(a, b);
    if (!length) return reject('selection');
    const factor = ((b.x - a.x) * delta.x + (b.y - a.y) * delta.y) / (length * length);
    shift = { x: (b.x - a.x) * factor, y: (b.y - a.y) * factor };
  }
  const ids = new Set(devices.map((d) => d.id));
  const others = Object.values(p.devices)
    .filter((d) => d.floorId === floor && (copy || !ids.has(d.id)))
    .map((d) => resolveDevice(p, d)?.pose);
  const result = [];
  for (const d of devices) {
    const pl = d.placement;
    if (d.floorId !== floor || d.locked || pl.kind === 'assembly' || pl.kind === 'opening')
      return reject('selection');
    let placement;
    if (pl.kind === 'free') placement = { ...pl, x: pl.x + shift.x, y: pl.y + shift.y };
    else {
      const wall = p.walls[pl.wallId];
      if (!wall) return reject('selection');
      const a = p.wallNodes[wall.startNode]!,
        b = p.wallNodes[wall.endNode]!;
      const len = distance(a, b);
      if (!len || Math.abs(shift.x * (b.y - a.y) - shift.y * (b.x - a.x)) > 1e-5 * len)
        return reject('parallel', d);
      const offsetMm = pl.offsetMm + (shift.x * (b.x - a.x) + shift.y * (b.y - a.y)) / len;
      if (offsetMm <= 0 || offsetMm >= len) return reject('axis', d);
      if (
        Object.values(p.openings).some(
          (o) => o.wallId === pl.wallId && Math.abs(o.offsetMm - offsetMm) < o.widthMm / 2 + 100,
        )
      )
        return reject('opening', d);
      placement = { ...pl, offsetMm };
    }
    const point = resolvePlacement(p, placement);
    if (!point) return reject('selection', d);
    if (others.some((other) => other && distance(other, point) < 200 - 1e-6))
      return reject('occupied', d);
    const target = groupFor(category(d.catalogCode));
    if (
      Object.values(p.protectionZones).some(
        (z) => z.floorId === floor && applies(z, target) && hitsZone(z, point, point, d.heightMm),
      )
    )
      return reject('zone', d);
    result.push({ device: d, placement, point });
  }
  return { items: result, shift, error: null, blocked: undefined };
}
