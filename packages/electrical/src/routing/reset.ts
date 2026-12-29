import { defineCommand, removeRouteCascade, isPipe, type Project, type Id } from '@ed/core';
import { z } from 'zod';

export function routeResetPlan(p: Project, automaticOnly: boolean) {
  const protectedIds = new Set<Id>();
  for (const c of Object.values(p.cables)) {
    if (c.locked || c.frozen || automaticOnly) for (const id of c.viaRoutes) protectedIds.add(id);
    for (const id of c.frozen?.edgeIds ?? []) {
      const e = p.routeEdges[id];
      if (e) protectedIds.add(e.routeId);
    }
  }
  for (const e of Object.values(p.routeEdges)) {
    if (
      e.locked ||
      p.routeNodes[e.a]?.locked ||
      p.routeNodes[e.b]?.locked ||
      (automaticOnly && e.origin !== 'auto')
    )
      protectedIds.add(e.routeId);
  }
  const routes = Object.values(p.routes).filter((r) => !isPipe(r.discipline));
  const ids = routes
    .filter((r) => !r.locked && !protectedIds.has(r.id) && (!automaticOnly || r.origin === 'auto'))
    .map((r) => r.id);
  return { ids, kept: routes.length - ids.length };
}

export const resetCableRoutes = defineCommand<{ automaticOnly: boolean }>(
  'route.removeUnlocked',
  (d, p) => {
    for (const id of routeResetPlan(d, p.automaticOnly).ids) removeRouteCascade(d, id);
  },
  z.strictObject({ automaticOnly: z.boolean() }),
);
