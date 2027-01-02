import { openingInfill } from './opening-infill';
import { pointInPolygon } from './polygon';
import type { Id, Project } from '@ed/core';
import { buildingModel, placedBuildingModel, type Solid } from './building-model';
import { applyPlacement, planOrientation } from './calibration';
import { betweenFloors } from './pipes';
import { roofTakeoff, type RoofFace } from './roof';
import { foundationTakeoff } from './foundation';
import { roomFloors } from './resolve';
import { distance, lerp, type Vec2 } from './vec2';

/** Bez cílového podlaží vracíme souřadnice projektu. Výšky zůstávají vůči ±0. */
export function scenePoint(p: Project, floor: Id, q: Vec2, target?: Id) {
  return target
    ? betweenFloors(p, floor, target, q)
    : applyPlacement(q, p.floors[floor]!.placement);
}
export function sceneModel(p: Project, target?: Id) {
  if (!target) return placedBuildingModel(p);
  const model = buildingModel(p);
  return {
    ...model,
    solids: model.solids.map((s) => {
      if (s.floorId === target) return s;
      const project = (q: Vec2) => scenePoint(p, s.floorId, q, target);
      return { ...s, polygon: s.polygon.map(project), holes: s.holes.map((h) => h.map(project)) };
    }),
  };
}
export function sceneRoof(p: Project, target?: Id) {
  const result = roofTakeoff(p);
  return {
    ...result,
    faces: result.faces.map((f) => {
      if (f.floorId === target) return f;
      const project = (q: Vec2) => scenePoint(p, f.floorId, q, target);
      const { gx, gy, at } = f.plane;
      const origin = project({ x: 0, y: 0 }),
        gradient = project({ x: gx, y: gy });
      return {
        ...f,
        polygon: f.polygon.map(project),
        plane: {
          ...f.plane,
          at: project(at),
          gx: gradient.x - origin.x,
          gy: gradient.y - origin.y,
        },
      };
    }),
  };
}

/** Směr od středu otvoru ke kameře. Při nejasné straně zachováme pravou normálu. */
export function openingViews(p: Project, target?: Id) {
  const links = new Map<Id, Id[]>();
  for (const d of Object.values(p.devices)) {
    const anchor =
      d.placement.kind === 'assembly'
        ? p.assemblies[d.placement.assemblyId]?.placement
        : d.placement;
    if (anchor?.kind === 'opening') {
      const ids = links.get(anchor.openingId) ?? [];
      ids.push(d.id);
      links.set(anchor.openingId, ids);
    }
  }
  const rooms = new Map<Id, ReturnType<typeof roomFloors>>();
  return (id: Id) => {
    const o = p.openings[id],
      w = o && p.walls[o.wallId],
      a = w && p.wallNodes[w.startNode],
      b = w && p.wallNodes[w.endNode];
    if (!o || !w || !a || !b || !distance(a, b) || !p.floors[w.floorId]) return null;
    if (!rooms.has(w.floorId)) rooms.set(w.floorId, roomFloors(p, w.floorId));
    const { adjacent, outlines, at, base } = rooms.get(w.floorId)!;
    const mid = lerp(a, b, o.offsetMm / distance(a, b));
    const step = (w.thicknessMm / 2 + 2) / distance(a, b);
    const inside = (sign: number) =>
      outlines.some((poly) =>
        pointInPolygon(
          { x: mid.x + sign * (a.y - b.y) * step, y: mid.y + sign * (b.x - a.x) * step },
          poly,
        ),
      );
    let right = inside(1),
      left = inside(-1);
    if (!right && !left) {
      right = adjacent(w, o.offsetMm, 'right').length > 0;
      left = adjacent(w, o.offsetMm, 'left').length > 0;
    }
    const u = scenePoint(p, w.floorId, a, target),
      v = scenePoint(p, w.floorId, b, target);
    const k = (right && !left ? -1 : 1) / distance(u, v);
    const z0 =
      p.floors[w.floorId]!.elevationMm + o.sillMm + at(w, o.offsetMm, o.floorRoomId) - base;
    return {
      id: o.id,
      kind: o.kind,
      swing: o.swing,
      panels: o.panels,
      blindCode: o.blindCode,
      deviceIds: links.get(o.id) ?? [],
      axis: { x: (v.x - u.x) / distance(u, v), y: (v.y - u.y) / distance(u, v) },
      schematic: true,
      parts: openingInfill(o, w.thicknessMm, Math.sign(k)),
      wallId: w.id,
      floorId: w.floorId,
      center: lerp(u, v, o.offsetMm / distance(a, b)),
      normal: { x: (u.y - v.y) * k, y: (v.x - u.x) * k },
      outsideInferred: w.type === 'exterior' && right !== left,
      widthMm: o.widthMm,
      z0,
      z1: z0 + o.heightMm,
    };
  };
}
export type OpeningView = NonNullable<ReturnType<ReturnType<typeof openingViews>>>;
/** Spuštěná žaluzie jako svislá deska u vnějšího líce. 0 = nahoře, 100 = dole. */
export function blindBox(p: Project, v: OpeningView, positionPct: number) {
  const drop = ((v.z1 - v.z0) * Math.min(100, Math.max(0, positionPct))) / 100;
  if (drop < 1) return null;
  const far = p.walls[v.wallId]!.thicknessMm / 2 - 20;
  const at = (s: number, k: number) => ({
    x: v.center.x + (v.axis.x * s * v.widthMm) / 2 + v.normal.x * k,
    y: v.center.y + (v.axis.y * s * v.widthMm) / 2 + v.normal.y * k,
  });
  return {
    openingId: v.id,
    polygon: [at(-1, far - 30), at(1, far - 30), at(1, far), at(-1, far)],
    z0: v.z1 - drop,
    z1: v.z1,
  };
}
interface SceneNode {
  key: string;
  sourceId: Id;
  floorId: Id;
  role: string;
  solids: (Omit<Solid, 'id'> & { partKey: string })[];
  faces: (Omit<RoofFace, 'id'> & { partKey: string })[];
  opening?: OpeningView;
}
export function buildingScene(p: Project) {
  const model = sceneModel(p),
    roof = sceneRoof(p);
  const nodes = new Map<string, SceneNode>();
  function node(floorId: Id, sourceId: Id, role: string) {
    const key = JSON.stringify([floorId, sourceId, role]);
    if (!nodes.has(key)) nodes.set(key, { key, floorId, sourceId, role, solids: [], faces: [] });
    return nodes.get(key)!;
  }
  // Klíč v rámci uzlu vychází z místního obrysu, ne z pořadí při dělení.
  // U shodných dílů je nutné ověřit jednoznačnost před navázáním.
  const contour = (points: Vec2[]) =>
    points.map((q) => [q.x, q.y]).sort(([x, y], [u, v]) => x! - u! || y! - v!);
  function part<T extends { id: string }>({ id: _id, ...geometry }: T, shape: unknown[]) {
    return { ...geometry, partKey: JSON.stringify(shape) };
  }
  const local = buildingModel(p);
  model.solids.forEach((s, i) => {
    const original = local.solids[i]!;
    const el = p.floors[s.floorId]!.elevationMm;
    node(s.floorId, s.sourceId, s.kind).solids.push(
      part(s, [s.z0 - el, s.z1 - el, contour(original.polygon), original.holes.map(contour)]),
    );
  });
  const localRoof = roofTakeoff(p);
  roof.faces.forEach((f, i) =>
    node(f.floorId, f.roofId, 'roof').faces.push(
      part(f, [f.side, contour(localRoof.faces[i]!.polygon)]),
    ),
  );
  const omitted = [];
  const view = openingViews(p);
  for (const o of Object.values(p.openings)) {
    const opening = view(o.id);
    if (opening) node(opening.floorId, o.id, o.kind).opening = opening;
    else omitted.push({ sourceId: o.id, reason: 'Chybí platná osa stěny nebo podlaží.' });
  }
  return {
    version: 1,
    unit: 'mm',
    coordinates: 'project',
    axes: { x: 'right', y: 'down', z: 'up', originZ: '±0' },
    orientation: planOrientation(p.energy?.topAzimuthDeg),
    floors: p.floorOrder.map((floorId) => {
      const { placement, elevationMm } = p.floors[floorId]!;
      return {
        floorId,
        placement,
        elevationMm,
        orientation: planOrientation(p.energy?.topAzimuthDeg, placement.rotationDeg),
      };
    }),
    nodes: [...nodes.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
    omitted,
    roofIssues: roof.issues,
  };
}
export function changedSceneKeys(
  before: ReturnType<typeof buildingScene>,
  after: ReturnType<typeof buildingScene>,
) {
  const prev = new Map(before.nodes.map((n) => [n.key, JSON.stringify(n)]));
  const changed: string[] = [];
  for (const n of after.nodes) {
    if (prev.get(n.key) !== JSON.stringify(n)) changed.push(n.key);
    prev.delete(n.key);
  }
  return [...changed, ...prev.keys()].sort();
}

/**
 * Kolik zadaných prvků nemá tvar, protože jim chybí rozměr nebo nesedí půdorys. Předání modelu je
 * vypíše, jinak by v souboru zmizely bez vysvětlení.
 */
export function withoutShape(
  p: Project,
): { kind: 'roof' | 'stair' | 'strip' | 'slab'; n: number }[] {
  const shaped = new Set<Id>([
    ...roofTakeoff(p).faces.map((f) => f.roofId),
    ...buildingModel(p).solids.flatMap((s) => (s.kind === 'stair' ? [s.sourceId] : [])),
  ]);
  const base = foundationTakeoff(p);
  for (const x of base.pieces) shaped.add(x.stripId);
  const missing = (rows: readonly { id: Id }[] = []) =>
    rows.filter((r) => !shaped.has(r.id)).length;
  return (
    [
      { kind: 'roof', n: missing(p.roofs) },
      { kind: 'stair', n: missing(p.stairs) },
      { kind: 'strip', n: missing(p.foundation?.strips) },
      { kind: 'slab', n: p.foundation?.slab && !base.slab ? 1 : 0 },
    ] as const
  ).filter((x) => x.n);
}
