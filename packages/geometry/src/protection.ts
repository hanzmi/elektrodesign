import {
  CommandError,
  defineCommand,
  type ProtectionZone,
  type Id,
  type Point,
  type Project,
} from '@ed/core';
import { resolveDevice } from './devices';

type ZoneData = Pick<ProtectionZone, 'name' | 'floorId' | 'x' | 'y' | 'widthMm' | 'heightMm'>;
export const saveProtection = defineCommand<ZoneData & { id?: Id }>(
  'protection.save',
  (d, p, ctx) => {
    const old = p.id ? d.protectionZones[p.id] : null;
    if (
      !d.floors[p.floorId] ||
      (p.id && (!old || old.locked || old.floorId !== p.floorId)) ||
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

/** Uzavřený obdélník včetně dotyku hran. Omezení platí pro celou výšku podlaží. */
export function hitsZone(z: ZoneData, a: Point, b: Point = a) {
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
export function zoneConflicts(p: Project, z: ProtectionZone) {
  const devices = Object.values(p.devices).filter((d) => {
    if (d.floorId !== z.floorId) return false;
    const pt = resolveDevice(p, d)?.pose;
    return pt && hitsZone(z, pt);
  });
  const edges = Object.values(p.routeEdges).filter((e) => {
    const a = p.routeNodes[e.a],
      b = p.routeNodes[e.b];
    return a && b && (a.floorId === z.floorId || b.floorId === z.floorId) && hitsZone(z, a, b);
  });
  return { devices, edges, count: devices.length + edges.length };
}
