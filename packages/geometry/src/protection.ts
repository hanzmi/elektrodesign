import {
  expandedBounds,
  CommandError,
  defineCommand,
  type ZoneTarget,
  type ProtectionZone,
  type Id,
  type Point,
  type Project,
} from '@ed/core';
import { resolveDevice } from './devices';

import { lerp } from './vec2';
import { pointInPolygon, area } from './polygon';
import { projectOnSegment, segmentIntersection } from './segment';
type ZoneData = Pick<
  ProtectionZone,
  | 'link'
  | 'shape'
  | 'vertices'
  | 'targets'
  | 'fromMm'
  | 'toMm'
  | 'name'
  | 'floorId'
  | 'x'
  | 'y'
  | 'widthMm'
  | 'heightMm'
>;
export const saveProtection = defineCommand<ZoneData & { id?: Id }>(
  'protection.save',
  (d, p, ctx) => {
    if (p.link) {
      const e = d.equipment[p.link.equipmentId];
      if (
        !e ||
        e.floorId !== p.floorId ||
        p.shape !== 'rect' ||
        !Number.isFinite(p.link.gapMm) ||
        p.link.gapMm < 0
      )
        throw new CommandError('Neplatné propojení s vybavením.');
      p = { ...p, ...expandedBounds(e, p.link.gapMm) };
    }
    const old = p.id ? d.protectionZones[p.id] : null;
    if (
      !d.floors[p.floorId] ||
      (p.id && (!old || old.locked || old.floorId !== p.floorId)) ||
      (p.shape === 'polygon' &&
        (!p.vertices ||
          p.vertices.length < 3 ||
          !area(p.vertices) ||
          p.vertices.some((a, i, v) =>
            v.some(
              (b, j) =>
                j > i + 1 &&
                !(i === 0 && j === v.length - 1) &&
                segmentIntersection(a, v[(i + 1) % v.length]!, b, v[(j + 1) % v.length]!),
            ),
          ))) ||
      (p.shape === 'circle' && p.widthMm !== p.heightMm) ||
      (p.fromMm ?? 0) < 0 ||
      (p.fromMm ?? 0) >= (p.toMm ?? Infinity) ||
      p.targets?.length === 0 ||
      !p.name.trim() ||
      ![p.x, p.y, p.widthMm, p.heightMm].every(Number.isFinite) ||
      p.widthMm <= 0 ||
      p.heightMm <= 0
    )
      throw new CommandError('Zkontrolujte název, polohu a kladné rozměry ochranné zóny.');
    const id = p.id ?? ctx.ids.next();
    d.protectionZones[id] = { ...p, id, name: p.name.trim(), origin: 'manual', locked: false };
  },
);
export const removeProtection = defineCommand<{ id: Id }>('protection.remove', (d, { id }) => {
  if (!d.protectionZones[id] || d.protectionZones[id].locked)
    throw new CommandError('Zónu nelze odebrat.');
  delete d.protectionZones[id];
});

export function vertices(z: ZoneData) {
  return (z.vertices ?? []).map((v) => ({ x: z.x + v.x * z.widthMm, y: z.y + v.y * z.heightMm }));
}
export function applies(z: ZoneData, target: ZoneTarget) {
  return !z.targets || z.targets.includes(target);
}
export function groupFor(category: string): ZoneTarget {
  return category === 'socket'
    ? 'socket'
    : category === 'luminaire' || category === 'switch'
      ? 'lighting'
      : 'other';
}
/** Oříznutí úseku podle výšky před půdorysným testem. Neznámá výška se posoudí konzervativně. */
export function hitsZone(z: ZoneData, a: Point, b: Point = a, h?: number | null, k = h) {
  if (h != null && k != null) {
    const lo = z.fromMm ?? 0,
      hi = z.toMm ?? Infinity;
    if (Math.max(h, k) < lo || Math.min(h, k) > hi) return false;
    if (h !== k) {
      const u = (lo - h) / (k - h),
        v = (hi - h) / (k - h);
      const start = lerp(a, b, Math.max(0, Math.min(u, v)));
      b = lerp(a, b, Math.min(1, Math.max(u, v)));
      a = start;
    }
  }
  if (z.shape === 'circle') {
    const r = z.widthMm / 2;
    return projectOnSegment({ x: z.x + r, y: z.y + r }, a, b).distance <= r;
  }
  if (z.shape === 'polygon') {
    const vs = vertices(z);
    return (
      pointInPolygon(a, vs) ||
      pointInPolygon(b, vs) ||
      vs.some((p, i) => {
        const q = vs[(i + 1) % vs.length]!;
        return (
          !!segmentIntersection(a, b, p, q) ||
          projectOnSegment(a, p, q).distance < 1e-6 ||
          projectOnSegment(b, p, q).distance < 1e-6 ||
          projectOnSegment(p, a, b).distance < 1e-6
        );
      })
    );
  }

  let low = 0,
    high = 1;
  for (const key of ['x', 'y'] as const) {
    const delta = b[key] - a[key];
    const min = z[key] - a[key],
      max = min + (key === 'x' ? z.widthMm : z.heightMm);
    if (delta === 0) {
      if (min > 0 || max < 0) return false;
      continue;
    }
    low = Math.max(low, Math.min(min / delta, max / delta));
    high = Math.min(high, Math.max(min / delta, max / delta));
    if (low > high) return false;
  }
  return true;
}
export function zoneConflicts(
  p: Project,
  z: ProtectionZone,
  category: (c: string) => string = () => '',
) {
  const devices = Object.values(p.devices).filter((d) => {
    if (d.floorId !== z.floorId) return false;
    const pt = resolveDevice(p, d);
    const height =
      d.mounting === 'ceiling'
        ? p.floors[d.floorId]?.clearHeightMm
        : d.mounting === 'floor'
          ? 0
          : pt?.heightMm;
    return (
      pt && applies(z, groupFor(category(d.catalogCode))) && hitsZone(z, pt.pose, pt.pose, height)
    );
  });
  const edges = Object.values(p.routeEdges).filter((e) => {
    const a = p.routeNodes[e.a],
      b = p.routeNodes[e.b];
    return (
      a &&
      b &&
      (a.floorId === z.floorId || b.floorId === z.floorId) &&
      applies(z, 'power') &&
      applies(z, 'bus') &&
      hitsZone(z, a, b, a.floorId === b.floorId ? a.zMm : null, b.zMm)
    );
  });
  return { devices, edges, count: devices.length + edges.length };
}
