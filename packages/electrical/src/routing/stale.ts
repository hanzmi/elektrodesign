import {
  type CableKind,
  type FrozenPath,
  type Id,
  type Project,
  type RouteLaying,
  effectiveRouteNodes,
} from '@ed/core';
import { distance, wallAlong } from '@ed/geometry';
import { cableOf } from '../cable-commands';
import { type RoutingOptions, plannedEdges, routeCable } from './route';
import type { CableRow } from './table';

/**
 * Trasy, které po posunutí prvku, rozvaděče nebo stěny zůstaly na starém místě. Nic se neukládá,
 * pozná se to ze současné polohy; nepotřebné úseky hlásí jen u tras z automatického návrhu, na
 * které uživatel nesáhl.
 */
export type StaleRoute =
  /** Úseky návrhu, kterými už nevede žádný kabel. */
  | { code: 'routeUnused'; routeId: Id; edgeId: Id; lengthMm: number }
  /** Úsek nakreslený po stěně, u které už není. */
  | { code: 'routeOffWall'; routeId: Id; edgeId: Id };

/** Kratší přesah úseku za posledním napojením není známka posunu. */
const TAIL_MM = 300;
const ON_WALL: readonly RouteLaying[] = ['wallChase', 'drywall', 'trunking', 'tray'];

export function staleRoutes(p: Project, rows: readonly Pick<CableRow, 'segments'>[]): StaleRoute[] {
  const out: StaleRoute[] = [];
  const nodes = effectiveRouteNodes(p);
  const edges = Object.values(p.routeEdges);

  const ends = new Map<Id, number>();
  for (const e of edges) for (const n of [e.a, e.b]) ends.set(n, (ends.get(n) ?? 0) + 1);
  /** Část úseku, kterou kabely skutečně vedou, jako vzdálenosti od uzlu `a`. */
  const used = new Map<Id, [number, number]>();
  for (const r of rows)
    for (const s of r.segments ?? []) {
      const e = s.edgeId && p.routeEdges[s.edgeId];
      const a = e && nodes[e.a];
      if (!a) continue;
      const at = [distance(a, s.from), distance(a, s.to)];
      const old = used.get(e.id);
      used.set(e.id, [
        Math.min(...at, ...(old ? [old[0]] : [])),
        Math.max(...at, ...(old ? [old[1]] : [])),
      ]);
    }
  const idle = new Map<Id, { edgeId: Id; lengthMm: number }>();
  for (const id of plannedEdges(p)) {
    const e = p.routeEdges[id]!;
    const a = nodes[e.a];
    const b = nodes[e.b];
    if (!a || !b) continue;
    const length = distance(a, b);
    const part = used.get(id);
    // mezi odbočkami se úsek používá celý, přesah vzniká jen na volném konci
    const unused = part
      ? (ends.get(e.a) === 1 && part[0] > TAIL_MM ? part[0] : 0) +
        (ends.get(e.b) === 1 && length - part[1] > TAIL_MM ? length - part[1] : 0)
      : length;
    if (unused < 1) continue;
    const old = idle.get(e.routeId);
    idle.set(e.routeId, {
      edgeId: old?.edgeId ?? id,
      lengthMm: (old?.lengthMm ?? 0) + unused,
    });
  }
  for (const [routeId, x] of idle) out.push({ code: 'routeUnused', routeId, ...x });

  for (const e of edges) {
    if (!e.wallId || !ON_WALL.includes(e.laying)) continue;
    const a = p.routeNodes[e.a];
    const b = p.routeNodes[e.b];
    // po rozdělení nebo spojení stěn leží úsek na jiné, to je v pořádku
    if (a && b && distance(a, b) >= 1 && !wallAlong(p, a.floorId, a, b))
      out.push({ code: 'routeOffWall', routeId: e.routeId, edgeId: e.id });
  }
  return out;
}

/** Cesta, kterou by zamčený kabel měl teď; null = žádná nevede. */
export function currentPath(
  p: Project,
  opts: RoutingOptions,
  deviceId: Id,
  kind: CableKind,
  port = 0,
): FrozenPath | null {
  const own = cableOf(p, deviceId, kind, port);
  const open = own
    ? { ...p, cables: { ...p.cables, [own.id]: { ...own, locked: false, frozen: null } } }
    : p;
  const c = routeCable(open, opts, deviceId, kind, port);
  return c && c.lengthMm !== null
    ? { points: c.points, edgeIds: c.edgeIds, lengthMm: c.pathMm + c.stubMm }
    : null;
}
