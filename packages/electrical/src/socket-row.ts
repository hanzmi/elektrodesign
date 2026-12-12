import type { Device, Project, Point } from '@ed/core';
import {
  projectOnSegment,
  applies,
  hitsZone,
  distance,
  resolveDevice,
  resolvePlacement,
  type PlaceDevicePayload,
} from '@ed/geometry';

export type SocketRowOptions = {
  count: number;
  spacing: number;
  avoid?: boolean;
  manual?: number[] | undefined;
  margins?: { start: number; end: number } | undefined;
  height: number;
  direction: 1 | -1;
};
export interface SocketSlot {
  point: Point;
  payload: PlaceDevicePayload;
  issue: 'corner' | 'opening' | 'zone' | 'occupied' | 'equipment' | null;
}

// Stejné návrhové odstupy jako u návrhu místnosti. Nejde o ověření ČSN.
export function socketRow(p: Project, source: Device, o: SocketRowOptions) {
  const pl = source.placement;
  const slots: SocketSlot[] = [];
  if (pl.kind !== 'wall' || source.mounting !== 'wall') return { slots, error: 'wall' };
  const wall = p.walls[pl.wallId];
  const floor = p.floors[source.floorId];
  if (!wall || !floor || wall.floorId !== source.floorId) return { slots, error: 'wall' };
  if (!Number.isInteger(o.count) || o.count < 1 || o.count > 50) return { slots, error: 'count' };

  if (
    !Number.isFinite(o.height) ||
    o.height <= 0 ||
    o.height > Math.min(floor.clearHeightMm, wall.heightMm)
  )
    return { slots, error: 'height' };
  const length = distance(p.wallNodes[wall.startNode]!, p.wallNodes[wall.endNode]!);
  let step = o.spacing * o.direction;
  let first = pl.offsetMm + step;
  if (o.margins) {
    const { start, end } = o.margins;
    const span = length - start - end;
    if (!Number.isFinite(span) || start < 0 || end < 0 || span < 0)
      return { slots, error: 'margins' };
    first = o.count === 1 ? start + span / 2 : start;
    step = o.count === 1 ? 0 : span / (o.count - 1);
    if (o.count > 1 && step < 200) return { slots, error: 'dense' };
  } else {
    if (!Number.isFinite(o.spacing) || o.spacing < 200) return { slots, error: 'spacing' };
    const available = o.direction === 1 ? length - pl.offsetMm : pl.offsetMm;
    if (o.spacing * o.count > available) return { slots, error: 'length' };
  }
  const existing = Object.values(p.devices)
    .filter((d) => d.floorId === source.floorId)
    .map((d) => resolveDevice(p, d)?.pose);
  const zones = Object.values(p.protectionZones).filter(
    (z) => z.floorId === source.floorId && applies(z, 'socket'),
  );
  const furniture = Object.values(p.equipment).filter((e) => e.floorId === source.floorId);
  const neighbors = Object.values(p.walls).filter(
    (w) => w.floorId === source.floorId && w.id !== wall.id,
  );
  const openings = Object.values(p.openings).filter((op) => op.wallId === pl.wallId);
  const at = (offsetMm: number): SocketSlot => {
    const placement = { ...pl, offsetMm };
    const point = resolvePlacement(p, placement)!;
    const issue =
      offsetMm <= 0 ||
      offsetMm >= length ||
      neighbors.some(
        (w) =>
          projectOnSegment(point, p.wallNodes[w.startNode]!, p.wallNodes[w.endNode]!).distance <=
          w.thicknessMm / 2,
      )
        ? 'corner'
        : openings.some((op) => Math.abs(op.offsetMm - offsetMm) < op.widthMm / 2 + 100)
          ? 'opening'
          : zones.some((z) => hitsZone(z, point, point, o.height))
            ? 'zone'
            : existing.some((at) => at && distance(at, point) < 200 - 1e-6)
              ? 'occupied'
              : furniture.some(
                    (e) =>
                      point.x >= e.x &&
                      point.x <= e.x + e.widthMm &&
                      point.y >= e.y &&
                      point.y <= e.y + e.heightMm,
                  )
                ? 'equipment'
                : null;
    return {
      point,
      issue,
      payload: {
        floorId: source.floorId,
        catalogCode: source.catalogCode,
        placement,
        mounting: 'wall',
        heightMm: o.height,
      },
    };
  };
  const targets = Array.from({ length: o.count }, (_, i) => first + i * step);
  if (o.manual) {
    const offsets = o.manual;
    const sign = o.margins ? 1 : o.direction;
    const min = o.margins?.start ?? (sign === 1 ? pl.offsetMm : 0);
    const max = o.margins ? length - o.margins.end : sign === 1 ? length : pl.offsetMm;
    if (
      offsets.length !== o.count ||
      offsets.some(
        (x, i) =>
          !Number.isFinite(x) ||
          x < min - 1e-6 ||
          x > max + 1e-6 ||
          (i > 0 && sign * (x - offsets[i - 1]!) < 200 - 1e-6),
      )
    )
      return { slots, error: 'manual' };
    return { slots: offsets.map(at), error: null, offsets };
  }
  slots.push(...targets.map(at));
  if (o.avoid && o.margins && slots.some((s) => s.issue)) {
    const { start, end } = o.margins;
    const span = length - start - end;
    const stride = Math.max(10, Math.ceil(span / 5000));
    const candidates = new Set([...targets, start, length - end]);
    for (let i = 0; i < Math.ceil(span / stride); i++) candidates.add(start + i * stride);
    const free = [...candidates].sort((a, b) => a - b).filter((x) => !at(x).issue);
    const offsets = closestRow(targets, free);
    if (!offsets) return { slots, error: 'blocked' };
    return { slots: offsets.map(at), error: null, offsets };
  }
  return { slots, error: null, pitch: Math.abs(step) };
}

// Minimum součtu čtverců posunů. Pro každou pozici stačí nejlepší
// předchozí řešení končící alespoň 200 mm před ní.
function closestRow(targets: number[], free: number[]) {
  let costs = free.map((x) => (x - targets[0]!) ** 2);
  const parents: Int32Array[] = [];
  for (const target of targets.slice(1)) {
    const parent = new Int32Array(free.length);
    let next = 0,
      best = -1;
    costs = free.map((x, j) => {
      while (next < j && x - free[next]! >= 200) {
        if (best < 0 || costs[next]! < costs[best]!) best = next;
        next++;
      }
      parent[j] = best;
      return best < 0 ? Infinity : costs[best]! + (x - target) ** 2;
    });
    parents.push(parent);
  }
  const min = Math.min(...costs);
  if (!Number.isFinite(min)) return null;
  let index = costs.indexOf(min);
  const result = [free[index]!];
  for (const parent of parents.reverse()) {
    index = parent[index]!;
    result.push(free[index]!);
  }
  return result.reverse();
}
