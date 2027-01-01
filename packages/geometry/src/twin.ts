import type { Id, Project } from '@ed/core';
import { buildingModel, placedBuildingModel, type Solid } from './building-model';
import { applyPlacement } from './calibration';
import { betweenFloors } from './pipes';
import { roofTakeoff, type RoofFace } from './roof';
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

interface SceneNode {
  key: string;
  sourceId: Id;
  floorId: Id;
  role: string;
  solids: Omit<Solid, 'id'>[];
  faces: Omit<RoofFace, 'id'>[];
  opening?: { center: Vec2; widthMm: number; z0: number; z1: number };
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
  function withoutIndex<T extends { id: string }>({ id: _id, ...geometry }: T) {
    return geometry;
  }
  for (const s of model.solids) node(s.floorId, s.sourceId, s.kind).solids.push(withoutIndex(s));
  for (const f of roof.faces) node(f.floorId, f.roofId, 'roof').faces.push(withoutIndex(f));
  const omitted = [];
  for (const o of Object.values(p.openings)) {
    const w = p.walls[o.wallId],
      a = w && p.wallNodes[w.startNode],
      b = w && p.wallNodes[w.endNode];
    if (!w || !a || !b || !distance(a, b) || !p.floors[w.floorId]) {
      omitted.push({ sourceId: o.id, reason: 'Chybí platná osa stěny nebo podlaží.' });
      continue;
    }
    const z0 = p.floors[w.floorId]!.elevationMm + o.sillMm;
    node(w.floorId, o.id, o.kind).opening = {
      center: scenePoint(p, w.floorId, lerp(a, b, o.offsetMm / distance(a, b))),
      widthMm: o.widthMm,
      z0,
      z1: z0 + o.heightMm,
    };
  }
  return {
    version: 1,
    unit: 'mm',
    coordinates: 'project',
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
