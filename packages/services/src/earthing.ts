import type { EarthingSettings, Project, UnitKind } from '@ed/core';
import { CommandError, defineCommand, effectiveRouteNodes } from '@ed/core';
import { z } from 'zod';
import type { ServiceQuantity } from './network';

const EARTHING_UNITS: readonly UnitKind[] = ['airRod', 'earthRod', 'testJoint'];
export const isEarthingUnit = (kind: UnitKind) => EARTHING_UNITS.includes(kind);

const text = z.string().trim().min(1).max(500);
export const earthingSettingsSchema = z.strictObject({
  lps: z.boolean().optional(),
  lpsSource: text.optional(),
  minDowns: z.int().positive().max(1000).optional(),
  maxSpacingM: z.number().positive().max(1000).optional(),
  maxOhm: z.number().positive().max(100_000).optional(),
  limitsSource: text.optional(),
  measuredOhm: z.number().nonnegative().max(100_000).optional(),
  measuredBy: text.optional(),
});

/** Podklady uzemnění a hromosvodu; nahradí předchozí zadání. */
export const setEarthing = defineCommand<{ earthing: EarthingSettings | null }>(
  'project.setEarthing',
  (d, { earthing }) => {
    if (earthing === null) {
      delete d.earthing;
      return;
    }
    const value = earthingSettingsSchema.safeParse(earthing);
    if (!value.success) throw new CommandError('Zkontrolujte podklady uzemnění.');
    d.earthing = value.data;
  },
  z.strictObject({ earthing: earthingSettingsSchema.nullable() }),
);

/** Vodiče podle účelu a materiálu v metrech, jímače, zemnicí tyče a zkušební svorky v kusech. */
export function earthingQuantities(p: Project): ServiceQuantity[] {
  const nodes = effectiveRouteNodes(p);
  const rows = new Map<string, ServiceQuantity>();
  const add = (
    row: Omit<ServiceQuantity, 'key' | 'qty' | 'sources'>,
    source: ServiceQuantity['sources'][number],
  ) => {
    const key = JSON.stringify([row.medium, row.kind, row.material ?? null]);
    const id = `${row.item}:${key}`;
    const old = rows.get(id) ?? { ...row, key, qty: 0, sources: [] };
    old.qty += source.qty;
    old.sources.push(source);
    rows.set(id, old);
  };
  for (const e of Object.values(p.routeEdges)) {
    const route = p.routes[e.routeId];
    const [a, b] = [nodes[e.a], nodes[e.b]];
    if (route?.discipline !== 'earthing' || !route.medium || !a || !b) continue;
    const z = (n: typeof a) => (p.floors[n.floorId]?.elevationMm ?? 0) + n.zMm;
    add(
      {
        item: 'pipe',
        medium: route.medium,
        kind: 'conductor',
        sizes: [],
        angle: null,
        material: route.material ?? null,
      },
      {
        id: e.id,
        at: { kind: 'routeEdge', id: e.id },
        qty: Math.hypot(a.x - b.x, a.y - b.y, z(a) - z(b)) / 1000,
      },
    );
  }
  for (const u of Object.values(p.units))
    if (isEarthingUnit(u.kind))
      add(
        { item: 'unit', medium: null, kind: u.kind, sizes: [], angle: null },
        { id: u.id, at: { kind: 'unit', id: u.id }, qty: 1 },
      );
  return [...rows.values()];
}
