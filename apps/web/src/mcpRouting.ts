import { z } from 'zod';
import {
  createUlidGenerator,
  execute,
  type Command,
  type Id,
  type Project,
  type PathPoint,
  CABLE_KINDS,
} from '@ed/core';
import { pointInPolygon, resolveFloorRooms, segmentIntersection } from '@ed/geometry';
import {
  cablePath,
  cableTable,
  cableOf,
  routeAllows,
  setCableFree,
  setCableRoutes,
  setCableEntry,
  type CableRow,
  type RoutingOptions,
} from '@ed/electrical';
import type { Proposal } from './mcpData';

export function withRooms(p: Project) {
  const floors = new Map<Id, ReturnType<typeof resolveFloorRooms>['rooms']>();
  return (row: CableRow) => ({
    ...row,
    /** Jak kabel vede, stejně jako štítek v tabulce. */
    path: cablePath(row),
    settingsId: cableOf(p, row.deviceId, row.kind, row.port)?.id ?? null,
    segments: row.segments?.flatMap((seg) => {
      const { from: a, to: b } = seg;
      if (a.floorId !== b.floorId) return [{ ...seg, room: null }];
      if (!floors.has(a.floorId)) floors.set(a.floorId, resolveFloorRooms(p, a.floorId).rooms);
      const rooms = floors.get(a.floorId)!;
      const cuts = [0, 1];
      for (const { polygon } of rooms)
        if (polygon)
          polygon.forEach((v, i) => {
            const hit = segmentIntersection(a, b, v, polygon[(i + 1) % polygon.length]!);
            if (hit && hit.t > 0 && hit.t < 1) cuts.push(hit.t);
          });
      cuts.sort((x, y) => x - y);
      const at = (t: number): PathPoint => ({
        floorId: a.floorId,
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        zMm: a.zMm + (b.zMm - a.zMm) * t,
      });
      const parts = [];
      for (let i = 1; i < cuts.length; i++) {
        const lo = cuts[i - 1]!,
          hi = cuts[i]!;
        if (hi - lo < 1e-8) continue;
        const center = at((lo + hi) / 2);
        const hits = rooms.filter((r) => r.polygon && pointInPolygon(center, r.polygon));
        const r = hits.length === 1 ? p.rooms[hits[0]!.id] : null;
        parts.push({
          ...seg,
          from: at(lo),
          to: at(hi),
          room: r ? { id: r.id, name: r.name, number: r.number } : null,
        });
      }
      return parts;
    }),
  });
}
const routingChange = z.strictObject({
  deviceId: z.string(),
  kind: z.enum(CABLE_KINDS),
  port: z.int().nonnegative().default(0),
  mode: z.enum(['auto', 'via', 'direct']),
  entry: z.enum(['floorConduit', 'ceilingConduit']).nullable().default(null),
  routeIds: z.array(z.string()).max(30).default([]),
});
export function routingProposal(project: Project, args: unknown, opts: RoutingOptions): Proposal {
  const { changes } = z
    .strictObject({ changes: z.array(routingChange).min(1).max(20) })
    .parse(args);
  const ctx = { ids: createUlidGenerator(), actor: 'user' as const };
  const commands: Command[] = [],
    lines: string[] = [];
  let p = project;
  const rows = cableTable(project, opts).rows;
  const seen = new Set<CableRow>();
  for (const change of changes) {
    const { kind, port, mode, entry, routeIds } = change;
    const deviceId = change.deviceId as Id;
    const row = rows.find((c) => c.deviceId === deviceId && c.kind === kind && c.port === port);
    if (!row) throw Error(change.deviceId + ' · ' + kind + ' · ' + port + ': kabel nenalezen.');
    if (seen.has(row)) throw Error(row.id + ': duplicitní zadání.');
    seen.add(row);
    const cable = cableOf(project, deviceId, kind, port);
    if (row.locked || cable?.frozen || project.devices[deviceId]?.locked)
      throw Error(row.id + ': zamčený kabel nebo prvek.');
    if (row.layings.includes('frame')) throw Error(row.id + ': vnitřní propojení rámečku.');
    if ((mode === 'via') !== routeIds.length > 0)
      throw Error(row.id + ': routeIds vyplň pouze pro režim via.');
    if (mode === 'direct' && !entry)
      throw Error(row.id + ': přímé vedení vyžaduje podlahu nebo strop.');
    for (const id of routeIds)
      if (!Object.hasOwn(project.routes, id) || !routeAllows(project, id as Id, kind))
        throw Error(row.id + ': neznámá či nevhodná trasa ' + id);
    const ref = { deviceId, kind, port };
    const batch = [
      setCableFree({ ...ref, free: mode === 'direct' }),
      setCableRoutes({ ...ref, viaRoutes: routeIds as Id[] }),
      setCableEntry({ ...ref, entry }),
    ];
    for (const cmd of batch) {
      p = execute(p, cmd, ctx).state;
      commands.push(cmd);
    }
    const selected = routeIds.map((id) => project.routes[id as Id]!.label).join(' → ');
    lines.push(
      row.id +
        ' · ' +
        deviceId +
        ' · ' +
        (selected || (mode === 'direct' ? 'přímo' : 'automaticky')) +
        ' · ' +
        (entry === 'floorConduit'
          ? 'podlahou'
          : entry === 'ceilingConduit'
            ? 'stropem'
            : 'podle prvků') +
        (cable?.bends.length && mode !== 'direct' ? ' · zruší ruční zalomení' : ''),
    );
  }
  const after = cableTable(p, opts).rows;
  const summary = (c: CableRow) =>
    [
      c.status,
      c.routes.join(' → '),
      c.layings.join(', '),
      c.lengthMm === null ? 'bez délky' : c.lengthMm + ' mm',
      c.findings.join(', '),
    ]
      .filter(Boolean)
      .join(' · ');
  for (const row of seen) {
    const result = after.find(
      (c) => c.deviceId === row.deviceId && c.kind === row.kind && c.port === row.port,
    )!;
    if (result.status === 'noRoute')
      throw Error(row.id + ': bez průchozí trasy (' + result.findings.join(', ') + ').');
    lines.push(row.id + ' · ' + summary(row) + ' → ' + summary(result));
  }
  return { project, proposalId: crypto.randomUUID(), lines, commands };
}
