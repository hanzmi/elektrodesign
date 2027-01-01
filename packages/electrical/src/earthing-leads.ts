import {
  type EarthFinish,
  type EarthLead,
  type EarthLeadItemKind,
  type Id,
  type Point,
  type Project,
  effectiveRouteNodes,
} from '@ed/core';
import {
  foundationTakeoff,
  betweenFloors,
  foundationBlocks,
  foundationRebar,
  segmentIntersection,
  pointInPolygon,
  projectOnSegment,
  resolveDevice,
  stripPaths,
} from '@ed/geometry';
import { CONNECT_MM, conductorProfile, type EarthPoint, earthingNetwork } from '@ed/services';

/**
 * lost = konec vývodu už v síti není, noStart = cesta nevede k zemniči, noTarget = vývod nemá cíl,
 * targetLost = cílový prvek byl smazaný, targetFar = konec cíle nedosahuje, finish = u části není určeno,
 * jestli je holá nebo izolovaná, joint = spoj na cestě není vyřešený, itemOut = chránička nebo díl leží
 * mimo vývod, ground = výška se udává od terénu a ten není zadaný.
 */
export type EarthLeadIssue =
  | 'lost'
  | 'noStart'
  | 'noTarget'
  | 'targetLost'
  | 'targetFar'
  | 'finish'
  | 'joint'
  | 'itemOut'
  | 'rebarReview'
  | 'ground';
export interface EarthLeadSection {
  routeId: Id;
  label: string;
  material: string | null;
  finish: EarthFinish | null;
  /** Vzdálenost začátku od zemniče a délka podle nákresu. */
  fromMm: number;
  axisMm: number;
  /** Délka k nastříhání včetně přídavků vývodu, bez přesahů ve spojích. */
  mm: number;
}
export interface EarthLeadInfo {
  lead: EarthLead;
  start: EarthPoint | null;
  end: EarthPoint | null;
  /** Vzdálenosti konce od dvou nerovnoběžných hran desky, případně vnějšího líce pasů. */
  dims: { mm: number; from: Point; to: Point }[];
  /** Výška konce nad zvolenou úrovní. */
  heightMm: number | null;
  sections: EarthLeadSection[];
  /** Délka po ose a s přídavky. */
  axisMm: number;
  mm: number;
  target: { label: string; ok: boolean } | null;
  /** Spoje na cestě včetně napojení na zemnič. */
  joints: Id[];
  /** Vývod prochází deskou v místě sítě; výztuž se sama nevyřezává. */
  meetsMesh: boolean;
  /** Průchod oblastí prutů, nikoli potvrzená kolize s tělem prutu. */
  rebarReview: {
    wallId: Id;
    groupId: Id;
    mark: string;
    row: number;
    edgeId: Id;
    diameterMm: number;
    profileKnown: boolean;
  }[];
  issues: EarthLeadIssue[];
}

// Oříznutí osy vývodu na výšku konkrétní řady před kontrolou půdorysu.
// Přesná poloha podélných prutů v dutinách není součástí zadání.
function rowSegment(a: EarthPoint, b: EarthPoint, z0: number, z1: number): [Point, Point] | null {
  if (Math.max(a.zMm, b.zMm) < z0 || Math.min(a.zMm, b.zMm) > z1) return null;
  if (a.zMm === b.zMm) return [a, b];
  const at = (z: number) => {
    const t = Math.max(0, Math.min(1, (z - a.zMm) / (b.zMm - a.zMm)));
    return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
  };
  return [at(z0), at(z1)];
}

function touchesWall(a: Point, b: Point, poly: Point[], margin: number) {
  return (
    pointInPolygon(a, poly) ||
    pointInPolygon(b, poly) ||
    poly.some((c, i) => {
      const d = poly[(i + 1) % poly.length]!;
      return (
        segmentIntersection(a, b, c, d) !== null ||
        projectOnSegment(a, c, d).distance <= margin ||
        projectOnSegment(b, c, d).distance <= margin ||
        projectOnSegment(c, a, b).distance <= margin
      );
    })
  );
}

function barZones(p: Project) {
  if (!p.foundation?.bars.length || !p.foundation.blockWalls.length) return [];
  const walls = foundationBlocks(p).walls;
  return foundationRebar(p).items.flatMap(({ group, type, points, vertical }) =>
    walls.flatMap(({ wall, shape, rows }) => {
      if (
        !shape ||
        !group.targets.some((t) => t.kind === 'blocks' && (!t.wallId || t.wallId === wall.id))
      )
        return [];
      const placing = group.placing;
      const axes = points.filter(
        (v) => v.floorId === shape.floorId && projectOnSegment(v, shape.a, shape.b).distance < 0.5,
      );
      if (points.length && !axes.length) return [];
      return rows.flatMap(({ z0, z1 }, i) => {
        if (vertical && vertical.endMm !== null) {
          z0 = Math.max(z0, vertical.startMm);
          z1 = Math.min(z1, vertical.endMm);
          if (z1 < z0) return [];
        }
        if (placing.kind === 'along' && !placing.rows.some((r) => r.row === i + 1)) return [];
        return [
          {
            shape,
            axes,
            z0,
            z1,
            wallId: wall.id,
            groupId: group.id,
            mark: group.mark,
            row: i + 1,
            diameterMm: type.diameterMm,
          },
        ];
      });
    }),
  );
}

/** Dvě kóty bodu: nejbližší hrana a nejbližší hrana jiného směru. */
function dimsTo(polygons: readonly (readonly Point[])[], v: Point): EarthLeadInfo['dims'] {
  const all = polygons
    .flatMap((poly) =>
      poly.map((a, i) => {
        const b = poly[(i + 1) % poly.length]!;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        const { t, point } = projectOnSegment(v, a, b);
        const dir = { x: (b.x - a.x) / (len || 1), y: (b.y - a.y) / (len || 1) };
        return { len, t, to: point, dir, mm: Math.hypot(point.x - v.x, point.y - v.y) };
      }),
    )
    // kóta je kolmá, hrana musí být proti bodu
    .filter((x) => x.len > 1 && x.t > -1e-9 && x.t < 1 + 1e-9)
    .sort((a, b) => a.mm - b.mm);
  const [first] = all;
  if (!first) return [];
  const second = all.find((x) => Math.abs(x.dir.x * first.dir.x + x.dir.y * first.dir.y) < 0.7);
  return [first, ...(second ? [second] : [])].map(({ mm, to }) => ({ mm, from: v, to }));
}

/** Seznam vývodů s délkami, cílem a tím, co u nich chybí. Popisuje jen to, co je nakreslené. */
export function earthLeads(p: Project): EarthLeadInfo[] {
  const leads = p.earthwork?.leads;
  if (!leads?.length) return [];
  const zones = barZones(p);
  const net = earthingNetwork(p);
  const nodes = effectiveRouteNodes(p);
  const lengths = new Map(net.edges.map((e) => [e.id, e.lengthM * 1000]));
  const f = foundationTakeoff(p);
  const slabMesh = !!f.slab && (!!p.foundation?.slab?.mesh || !!p.foundation?.meshes.length);
  const holes = f.features.filter(
    (x) => p.foundation?.features.find((v) => v.id === x.id)?.cutsMesh === true,
  );
  const point = (id: Id): EarthPoint => {
    const { floorId, x, y, zMm } = nodes[id]!;
    return { floorId, x, y, zMm: (p.floors[floorId]?.elevationMm ?? 0) + zMm };
  };
  const targetOf = ({ target }: EarthLead) => {
    if (!target) return null;
    if (target.kind === 'unit') {
      const u = p.units[target.id];
      return u && { floorId: u.floorId, x: u.x, y: u.y, label: u.name };
    }
    const d = p.devices[target.id];
    const pose = d && resolveDevice(p, d)?.pose;
    return pose && { floorId: d.floorId, x: pose.x, y: pose.y, label: d.label || d.catalogCode };
  };
  const outline = f.polygons.length
    ? f.polygons
    : stripPaths(p, { from: 'face', insetMm: 0, aboveMm: 0 }).map((x) => x.points);
  return leads.map((lead): EarthLeadInfo => {
    const path = net.leads.find((x) => x.id === lead.id);
    const issues: EarthLeadIssue[] = [];
    const goal = targetOf(lead);
    const [start, end] = path ? [point(path.startNodeId), point(path.endNodeId)] : [null, null];
    if (!path) issues.push('lost');
    else if (!path.earthed) issues.push('noStart');

    let target: EarthLeadInfo['target'] = null;
    if (lead.target && !goal) issues.push('targetLost');
    else if (goal) {
      const ok =
        !!end &&
        end.floorId === goal.floorId &&
        Math.hypot(end.x - goal.x, end.y - goal.y) <= CONNECT_MM;
      target = { label: goal.label, ok: ok && lead.purpose !== 'spare' };
      if (path && !ok) issues.push('targetFar');
    } else if (lead.purpose !== 'spare') issues.push('noTarget');

    const sections: EarthLeadSection[] = [];
    let at = 0;
    for (const { id } of path?.edges ?? []) {
      const route = p.routes[p.routeEdges[id]!.routeId]!;
      const mm = lengths.get(id)!;
      const last = sections.at(-1);
      if (last?.routeId === route.id) {
        last.axisMm += mm;
        last.mm += mm;
      } else
        sections.push({
          routeId: route.id,
          label: route.label,
          material: route.material ?? null,
          finish: lead.finish[route.id] ?? null,
          fromMm: at,
          axisMm: mm,
          mm,
        });
      at += mm;
    }
    if (sections.length && !lead.extraIncluded) {
      sections[0]!.mm += lead.startExtraMm;
      sections.at(-1)!.mm += lead.endExtraMm;
    }
    if (sections.some((x) => !x.finish)) issues.push('finish');

    const own = new Set(path?.edges.map((e) => e.id));
    const joints = net.joints.filter((j) => j.edgeIds.some((e) => own.has(e)));
    if (joints.some((j) => j.issues.length)) issues.push('joint');
    if (path && lead.items.some((x) => x.fromMm + (x.lengthMm ?? 0) > at + 1))
      issues.push('itemOut');

    const base =
      lead.heightFrom === 'ground'
        ? (p.foundation?.groundMm ?? null)
        : end
          ? p.floors[end.floorId]!.elevationMm
          : null;
    if (lead.heightFrom === 'ground' && base === null) issues.push('ground');

    const rebarReview: EarthLeadInfo['rebarReview'] = [];
    for (const { id: edgeId } of path?.edges ?? []) {
      if (!zones.length) break;
      const edge = p.routeEdges[edgeId]!;
      const a = point(edge.a),
        b = point(edge.b);
      const profile = conductorProfile(p.routes[edge.routeId]!.material ?? null);
      const radius = profile
        ? (profile.shape === 'wire'
            ? profile.widthMm
            : Math.hypot(profile.widthMm, profile.heightMm)) / 2
        : 0;
      for (const { shape, axes, z0, z1, ...zone } of zones) {
        const local = (v: EarthPoint) =>
          v.floorId === shape.floorId
            ? v
            : { ...v, ...betweenFloors(p, v.floorId, shape.floorId, v) };
        const segment = rowSegment(local(a), local(b), z0 - radius, z1 + radius);
        if (!segment) continue;
        const [u, v] = segment;
        const margin = radius + zone.diameterMm / 2;
        if (
          axes.length
            ? axes.some((axis) => projectOnSegment(axis, u, v).distance <= margin)
            : shape.polygons.some((poly) => touchesWall(u, v, poly, margin))
        ) {
          rebarReview.push({ ...zone, edgeId, profileKnown: !!profile });
        }
      }
    }
    if (rebarReview.length) issues.push('rebarReview');
    const inMesh = (v: Point) =>
      f.polygons.some((poly) => pointInPolygon(v, poly)) &&
      !holes.some((x) => pointInPolygon(v, x.polygon));
    const meetsMesh =
      slabMesh &&
      !!path &&
      path.edges.some(({ id }) => {
        const e = p.routeEdges[id]!;
        const [a, b] = [point(e.a), point(e.b)];
        const { z0, z1 } = f.slab!;
        if (a.floorId !== f.floorId || Math.min(a.zMm, b.zMm) >= z1 || Math.max(a.zMm, b.zMm) <= z0)
          return false;
        // místo ve středu desky, u vodorovného úseku celý úsek
        const mid = (z0 + z1) / 2;
        const t = a.zMm === b.zMm ? 0.5 : Math.min(1, Math.max(0, (mid - a.zMm) / (b.zMm - a.zMm)));
        return inMesh({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      });
    return {
      lead,
      start,
      end,
      dims: end && end.floorId === f.floorId ? dimsTo(outline, end) : [],
      heightMm: end && base !== null ? end.zMm - base : null,
      sections,
      axisMm: at,
      mm: sections.reduce((s, x) => s + x.mm, 0),
      target,
      joints: joints.map((j) => j.nodeId),
      meetsMesh,
      rebarReview,
      issues,
    };
  });
}

/** Konce vedení, které jde popsat jako vývod: nejsou na zemniči a vývod na nich ještě není. */
export function freeLeadEnds(p: Project): { nodeId: Id; label: string; at: EarthPoint }[] {
  const net = earthingNetwork(p);
  const nodes = effectiveRouteNodes(p);
  const count = new Map<Id, number>();
  for (const e of net.edges) for (const n of [e.a, e.b]) count.set(n, (count.get(n) ?? 0) + 1);
  const taken = new Set(net.leads.map((x) => x.endNodeId));
  return net.edges.flatMap((e) =>
    e.medium === 'airTermination'
      ? []
      : [e.a, e.b]
          .filter((n) => count.get(n) === 1 && !taken.has(n))
          .map((nodeId) => {
            const { floorId, x, y, zMm } = nodes[nodeId]!;
            const z = (p.floors[floorId]?.elevationMm ?? 0) + zMm;
            return { nodeId, label: e.label, at: { floorId, x, y, zMm: z } };
          }),
  );
}

export interface EarthLeadItemLine {
  kind: EarthLeadItemKind;
  name: string;
  code: string;
  unit: 'm' | 'ks';
  qty: number;
  sources: { leadId: Id; edgeId: Id; qty: number }[];
}
/** Chráničky a návleky v metrech, těsnění a štítky v kusech. */
export function earthLeadItems(p: Project): EarthLeadItemLine[] {
  const net = earthingNetwork(p);
  const lines = new Map<string, EarthLeadItemLine>();
  for (const lead of p.earthwork?.leads ?? []) {
    const edgeId = net.leads.find((x) => x.id === lead.id)?.edges[0]?.id;
    if (!edgeId) continue;
    for (const { kind, name, code, lengthMm, count } of lead.items) {
      const key = JSON.stringify([kind, name, code]);
      const unit = lengthMm === null ? 'ks' : 'm';
      const row = lines.get(key) ?? { kind, name, code, unit, qty: 0, sources: [] };
      const qty = lengthMm === null ? count : (lengthMm * count) / 1000;
      row.qty += qty;
      row.sources.push({ leadId: lead.id, edgeId, qty });
      lines.set(key, row);
    }
  }
  return [...lines.values()];
}
