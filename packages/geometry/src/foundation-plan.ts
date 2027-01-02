import { type Id, type Project, type Point, effectiveRouteNodes } from '@ed/core';
import { applyPlacement } from './calibration';
import { foundationTakeoff } from './foundation';
import { shapePolygon } from './foundation-slab';
import { interiorPoint } from './interior';
import { wallOutlines } from './outline';
import { floorWalls } from './plan';
import { pipeAssemblies } from './pipes';
import { pointInPolygon } from './polygon';
import { resolveFloorRooms } from './resolve';
import { lineIntersection, projectOnSegment } from './segment';
import { distance, lerp, sub } from './vec2';

export interface FoundationLevel {
  id: string;
  kind: 'floor' | 'slab' | 'layers' | 'services' | 'strips';
  floorId: Id;
  name: string;
  elevationMm: number | null;
}

/** Pracovní pohledy sdílejí nejnižší podlaží. Nic do projektu nepřidávají. */
export function foundationLevels(p: Project): FoundationLevel[] {
  const t = foundationTakeoff(p);
  const floorId = t.floorId;
  if (!floorId) return [];
  const levels: FoundationLevel[] = p.floorOrder
    .flatMap((id) => p.floors[id] ?? [])
    .sort((a, b) => b.elevationMm - a.elevationMm)
    .map((f) => ({
      id: f.id,
      kind: 'floor',
      floorId: f.id,
      name: f.name,
      elevationMm: f.elevationMm,
    }));
  levels.push(
    { id: 'slab', kind: 'slab', floorId, name: 'Základová deska', elevationMm: t.slab?.z1 ?? null },
    {
      id: 'layers',
      kind: 'layers',
      floorId,
      name: 'Pod deskou',
      elevationMm: t.layers[0]?.z1 ?? null,
    },
    { id: 'services', kind: 'services', floorId, name: 'Instalace', elevationMm: null },
    {
      id: 'strips',
      kind: 'strips',
      floorId,
      name: 'Základové pasy',
      elevationMm: t.pieces.length ? Math.max(...t.pieces.map((x) => x.z1)) : null,
    },
  );
  return levels;
}

/** Všechny půdorysy používají stejné projektové souřadnice v mm. */
export function foundationPlan(p: Project) {
  const t = foundationTakeoff(p);
  const levels = foundationLevels(p);
  const floors = levels
    .filter((l) => l.kind === 'floor')
    .map(({ floorId }) => {
      const f = p.floors[floorId]!;
      const toWorld = (v: Point) => applyPlacement(v, f.placement);
      const axes = floorWalls(p, floorId);
      const shapes = wallOutlines(axes);
      const walls = axes.map(({ id, a, b }) => ({
        id,
        a: toWorld(a),
        b: toWorld(b),
        polygon: shapes.get(id)!.map(toWorld),
      }));
      const { rooms, outlines } = resolveFloorRooms(p, floorId);
      return {
        floorId,
        walls,
        outlines: outlines.map((poly) => poly.map(toWorld)),
        rooms: rooms.flatMap((r) => {
          const room = p.rooms[r.id]!;
          if (!r.polygon) return [];
          const polygon = r.polygon.map(toWorld);
          return [
            {
              id: r.id,
              number: room.number,
              name: [room.number, room.name].filter(Boolean).join(' '),
              polygon,
              at: interiorPoint(polygon),
            },
          ];
        }),
      };
    });
  const base = t.floorId && p.floors[t.floorId];
  const polygons = base
    ? t.polygons.map((poly) => poly.map((v) => applyPlacement(v, base.placement)))
    : [];
  const pieces = t.pieces.map((x) => {
    const f = p.floors[x.floorId]!;
    return { ...x, polygon: x.polygon.map((v) => applyPlacement(v, f.placement)) };
  });
  const blockWalls = t.blockWalls.map(({ wall, type, floorId, a, b, polygons: own }) => {
    const { placement } = p.floors[floorId]!;
    return {
      id: wall.id,
      name: type.name,
      rows: wall.rows,
      widthMm: type.widthMm,
      a: applyPlacement(a, placement),
      b: applyPlacement(b, placement),
      polygons: own.map((x) => x.map((v) => applyPlacement(v, placement))),
    };
  });
  const runs = t.strips.flatMap((x) =>
    x.runs.map(({ id, stripId, wallId, floorId, a, b, axisM, widthMm, offsetMm }) => {
      const { placement } = p.floors[floorId]!;
      const [from, to] = [applyPlacement(a, placement), applyPlacement(b, placement)];
      return { id, stripId, wallId, floorId, a: from, b: to, axisM, widthMm, offsetMm };
    }),
  );
  const toBase = (v: Point) => (base ? applyPlacement(v, base.placement) : v);
  const sides = t.sides.map((x) => ({ ...x, a: toBase(x.a), b: toBase(x.b) }));
  const features = t.features.flatMap(({ id, polygon }) => {
    const x = p.foundation!.features.find((y) => y.id === id);
    return x ? [{ id, kind: x.kind, name: x.name, polygon: polygon.map(toBase) }] : [];
  });
  /** Místní plochy vrstev, terénu a vlastní jámy. */
  const f0 = p.foundation;
  const places = [
    ...(f0?.layers ?? []).flatMap((l) => [
      ...(l.area ?? []).map((shape) => ({ level: 'layers' as const, name: l.name, shape })),
      ...(l.zones ?? []).map(({ name, shape }) => ({
        level: 'layers' as const,
        name: name || l.name,
        shape,
      })),
    ]),
    ...[...(f0?.dig?.grounds ?? []), ...(f0?.dig?.pits ?? [])].map(({ name, shape }) => ({
      ...{ level: 'strips' as const, name, shape },
    })),
  ].map(({ shape, ...x }) => ({ ...x, polygon: shapePolygon(shape).map(toBase) }));
  /** Obvodové a nosné stěny bez pasu, které uživatel vědomě nevynechal. */
  const uncovered = t.issues.find((x) => x.code === 'uncovered')?.wallIds ?? [];
  const nodes = effectiveRouteNodes(p);
  const anchor = (id: Id) => {
    const n = nodes[id],
      f = n && p.floors[n.floorId];
    return n && f
      ? { ...applyPlacement(n, f.placement), zMm: f.elevationMm + n.zMm, floorId: f.id }
      : null;
  };
  const lowerFaceMm = base
    ? base.elevationMm -
      (base.conduitLayers?.floor.thicknessMm ?? 0) -
      (p.foundation?.slab?.thicknessMm ?? 0)
    : null;
  /** Úseky, které nahradila sestava ze skutečných dílů. */
  const replaced = new Set(p.pipework?.runs.flatMap((x) => x.replaces));
  const routes = Object.values(p.routeEdges).flatMap((edge) => {
    const r = p.routes[edge.routeId],
      a = anchor(edge.a),
      b = anchor(edge.b);
    if (lowerFaceMm === null || !r || !a || !b) return [];
    // Zobrazení přechodu není nový úsek trasy ani nové napojení.
    const below = Math.min(a.zMm, b.zMm) < lowerFaceMm;
    return [
      {
        id: edge.id,
        routeId: r.id,
        label: r.label,
        discipline: r.discipline,
        medium: r.medium ?? null,
        a,
        b,
        below,
        replaced: replaced.has(edge.id),
      },
    ];
  });
  // Průchody tras deskou jsou jen nabídka; otvor z nich založí až uživatel.
  const crossings = t.slab
    ? routes.flatMap((r) => {
        const zMm = (t.slab!.z0 + t.slab!.z1) / 2;
        const [low, high] = [Math.min(r.a.zMm, r.b.zMm), Math.max(r.a.zMm, r.b.zMm)];
        if (r.discipline === 'earthing' || low > t.slab!.z0 || high < t.slab!.z1) return [];
        const at = lerp(r.a, r.b, (zMm - r.a.zMm) / (r.b.zMm - r.a.zMm));
        if (features.some((x) => x.kind === 'opening' && pointInPolygon(at, x.polygon))) return [];
        const { diameterMm = null } = p.routes[r.routeId]!;
        return [{ edgeId: r.id, label: r.label, x: at.x, y: at.y, diameterMm }];
      })
    : [];
  /** Konce dílů potrubí, aby se do výřezu vešla i přípojka před domem. */
  const pipes = pipeAssemblies(p).flatMap(({ run, parts }) => {
    const f = p.floors[run.floorId];
    return f
      ? parts.flatMap((x) =>
          x.ends.map((e) => applyPlacement({ x: e.at[0], y: e.at[1] }, f.placement)),
        )
      : [];
  });
  return {
    levels,
    floors,
    pieces,
    pipes,
    blockWalls,
    runs,
    uncovered,
    polygons,
    sides,
    features,
    places,
    crossings,
    routes,
    lowerFaceMm,
  };
}
export type FoundationPlan = ReturnType<typeof foundationPlan>;

/**
 * Přichytí bod kreslené osy: konce stěn a pasů, průsečík vodorovného nebo svislého směru od
 * předchozího bodu s osou, osa stěny či pasu a nakonec samotný směr. Jinak zaokrouhlí na 10 mm.
 */
export function snapFoundationPoint(
  plan: Pick<FoundationPlan, 'floors' | 'runs'>,
  floorId: Id,
  at: Point,
  from: Point | null,
  toleranceMm: number,
): Point {
  const axes = [...(plan.floors.find((f) => f.floorId === floorId)?.walls ?? []), ...plan.runs];
  const nearest = (points: Point[]) => {
    const [best] = points
      .map((v) => ({ v, d: distance(v, at) }))
      .filter((x) => x.d <= toleranceMm && (!from || distance(x.v, from) > 1))
      .sort((x, y) => x.d - y.d);
    return best && { x: best.v.x, y: best.v.y };
  };
  const end = nearest(axes.flatMap((s) => [s.a, s.b]));
  if (end) return end;
  const rays = from
    ? [
        { x: 1, y: 0 },
        { x: 0, y: 1 },
      ]
    : [];
  const crossing = nearest(
    rays.flatMap((dir) =>
      axes.flatMap((s) => {
        const hit = lineIntersection(from!, dir, s.a, sub(s.b, s.a));
        return hit && hit.u >= 0 && hit.u <= 1 ? [hit.point] : [];
      }),
    ),
  );
  const foot = (list: { a: Point; b: Point }[]) =>
    nearest(list.map((s) => lerp(s.a, s.b, projectOnSegment(at, s.a, s.b).t)));
  const round = (v: number) => Math.round(v / 10) * 10;
  return (
    crossing ??
    foot(axes) ??
    (from &&
      nearest([
        { x: round(at.x), y: from.y },
        { x: from.x, y: round(at.y) },
      ])) ?? { x: round(at.x), y: round(at.y) }
  );
}

/** Půdorysný zásah není důkazem kolize nebo vodivého propojení. */
export function foundationProbe(plan: FoundationPlan, at: Point, toleranceMm = 0) {
  const hit = (r: { polygon: Point[] }) => pointInPolygon(at, r.polygon);
  return {
    at,
    toleranceMm,
    floors: plan.floors.map((f) => ({
      floorId: f.floorId,
      wallIds: f.walls.filter(hit).map((x) => x.id),
      rooms: f.rooms.filter(hit).map(({ id, name }) => ({ id, name })),
    })),
    strips: plan.pieces
      .filter(hit)
      .map(({ stripId, runId, wallId, z0, z1 }) => ({ stripId, runId, wallId, z0, z1 })),
    insideOutline: plan.polygons.some((p) => pointInPolygon(at, p)),
    routes: plan.routes.flatMap((r) => {
      const near = projectOnSegment(at, r.a, r.b);
      if (near.distance > toleranceMm + 1e-6) return [];
      const vertical = r.a.x === r.b.x && r.a.y === r.b.y;
      return [
        {
          edgeId: r.id,
          routeId: r.routeId,
          distanceMm: near.distance,
          zMm: vertical ? null : r.a.zMm + near.t * (r.b.zMm - r.a.zMm),
          startMm: r.a.zMm,
          endMm: r.b.zMm,
        },
      ];
    }),
  };
}

/** Obrys podlaží v souřadnicích projektu; null = bez stěn. */
function extent(plan: FoundationPlan, floorId: Id) {
  const points = plan.floors.find((f) => f.floorId === floorId)?.walls.flatMap((w) => w.polygon);
  if (!points?.length) return null;
  const [xs, ys] = [points.map((v) => v.x), points.map((v) => v.y)];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as const;
}
/**
 * Podlaží, u kterých není jisté, že leží nad sebou: nikdo je vůči sobě neumístil a mají vlastní
 * podklady, nebo se jejich obrysy z větší části nepřekrývají. Shoda polohy tam nic nedokazuje.
 */
export function unalignedFloors(p: Project, plan: FoundationPlan): Id[] {
  const ids = plan.floors.map((f) => f.floorId).filter((id) => extent(plan, id));
  const moved = (id: Id) => {
    const { offsetMm, rotationDeg } = p.floors[id]!.placement;
    return offsetMm.x !== 0 || offsetMm.y !== 0 || rotationDeg !== 0;
  };
  // levels jdou shora dolů, srovnává se s nejnižším podlažím se stěnami
  const base = ids.at(-1);
  if (!base) return [];
  const own = extent(plan, base)!;
  const size = (b: readonly number[]) => (b[2]! - b[0]!) * (b[3]! - b[1]!);
  return ids.filter((id) => {
    if (id === base || moved(id) || moved(base)) return false;
    if (p.floors[id]!.underlay && p.floors[base]!.underlay) return true;
    const e = extent(plan, id)!;
    const w = Math.min(e[2], own[2]) - Math.max(e[0], own[0]);
    const h = Math.min(e[3], own[3]) - Math.max(e[1], own[1]);
    return w <= 0 || h <= 0 || w * h < Math.min(size(e), size(own)) / 2;
  });
}

export interface LevelShape {
  kind: 'wall' | 'strip' | 'blocks' | 'slab' | 'opening' | 'layer' | 'route' | 'earthing';
  /** Uzavřený obrys, u trasy lomená čára; souřadnice projektu v mm. */
  points: Point[];
  label: string;
}
/** Co je vidět na jedné úrovni řezu domem, pro obrázek aktivní i referenční vrstvy. */
export function levelShapes(plan: FoundationPlan, levelId: string): LevelShape[] {
  const level = plan.levels.find((l) => l.id === levelId);
  if (!level) return [];
  const shape = (kind: LevelShape['kind'], points: Point[], label = ''): LevelShape => ({
    ...{ kind, points, label },
  });
  const lines = (keep: (r: FoundationPlan['routes'][number]) => boolean) =>
    plan.routes
      .filter(keep)
      .map((r) => shape(r.discipline === 'earthing' ? 'earthing' : 'route', [r.a, r.b], r.label));
  switch (level.kind) {
    case 'floor':
      return (plan.floors.find((f) => f.floorId === level.floorId)?.walls ?? []).map((w) =>
        shape('wall', w.polygon),
      );
    case 'slab':
      return [
        ...plan.polygons.map((v) => shape('slab', v)),
        ...plan.features.map((x) =>
          shape(x.kind === 'opening' ? 'opening' : 'layer', x.polygon, x.name),
        ),
      ];
    case 'layers':
      return [
        ...plan.polygons.map((v) => shape('layer', v)),
        ...plan.places
          .filter((x) => x.level === 'layers')
          .map((x) => shape('layer', x.polygon, x.name)),
      ];
    case 'services':
      return lines((r) => r.below && r.discipline !== 'earthing' && !r.replaced);
    case 'strips':
      return [
        ...plan.pieces.map((x) => shape('strip', x.polygon)),
        ...plan.blockWalls.flatMap((x) => x.polygons.map((v) => shape('blocks', v, x.name))),
        ...lines((r) => r.below && r.discipline === 'earthing'),
      ];
  }
}
