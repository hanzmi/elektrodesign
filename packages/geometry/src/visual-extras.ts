import type { Equipment, Id, Plot, Point, Project } from '@ed/core';
import { applyPlacement } from './calibration';
import { equipmentRoomId } from './equipment-check';
import { equipmentHeights, equipmentModel, instanceMatrix, modelToPlan } from './equipment-shape';

import { roomFloors } from './resolve';

/** Kus nábytku s modelem. Geometrie je v příloze jednou, tady je jen poloha. */
export interface ModelInstance {
  equipmentId: Id;
  floorId: Id;
  modelId: string;
  assetId: string;
  /** Matice 4 × 4 po sloupcích: bod souboru → osy obrazu v mm projektu. */
  matrix: number[];
}
export interface SceneBox {
  polygon: Point[];
  z0: number;
  z1: number;
}

/** Podlaha pod vybavením podle místnosti, ve které stojí. */
export function equipmentOnFloorMm(p: Project, e: Equipment) {
  const level = roomFloors(p, e.floorId);
  const room = equipmentRoomId(p, e);
  const mm = level.zones.find((z) => z.id === room)?.mm ?? level.base;
  return p.floors[e.floorId]!.elevationMm + mm - level.base + 1;
}
/** Jednoduché tvary podle druhu, [x0, x1, y0, y1, z0, z1] v podílech obálky. */
const SHAPES: Record<Equipment['kind'], readonly (readonly number[])[]> = {
  bath: [[0, 1, 0, 1, 0, 1]],
  shower: [
    [0, 1, 0, 1, 0, 0.03],
    [0, 0.02, 0, 1, 0.03, 1],
    [0, 1, 0, 0.02, 0.03, 1],
  ],
  basin: [
    [0, 1, 0, 1, 0.82, 1],
    [0.4, 0.6, 0.1, 0.5, 0, 0.82],
  ],
  kitchen: [
    [0, 1, 0, 0.95, 0.1, 0.955],
    [0, 1, 0, 0.88, 0, 0.1],
    [0, 1, 0, 1, 0.955, 1],
  ],
  cabinet: [
    [0, 1, 0, 0.96, 0.04, 1],
    [0.02, 0.495, 0.96, 1, 0.05, 0.99],
    [0.505, 0.98, 0.96, 1, 0.05, 0.99],
  ],
  wallCabinet: [
    [0, 1, 0, 0.94, 0, 1],
    [0.01, 0.99, 0.94, 1, 0.01, 0.99],
  ],
  bed: [
    [0, 1, 0, 0.03, 0, 1],
    [0, 1, 0.03, 1, 0.1, 0.55],
    [0.02, 0.98, 0.05, 0.98, 0.55, 0.85],
    [0.06, 0.46, 0.06, 0.24, 0.85, 1],
    [0.54, 0.94, 0.06, 0.24, 0.85, 1],
  ],
  sofa: [
    [0, 1, 0, 1, 0.08, 0.52],
    [0, 1, 0, 0.25, 0.52, 1],
    [0, 0.09, 0.25, 1, 0.52, 0.75],
    [0.91, 1, 0.25, 1, 0.52, 0.75],
  ],
  table: legs(0.95),
  desk: legs(0.96),
  chair: [...legs(0.52, 0.47), [0, 1, 0, 0.1, 0.52, 1]],
  fridge: [
    [0, 1, 0, 0.95, 0, 1],
    [0, 1, 0.95, 1, 0.02, 0.36],
    [0, 1, 0.95, 1, 0.37, 1],
  ],
  cooker: [
    [0, 1, 0, 0.96, 0, 0.97],
    [0.05, 0.95, 0.96, 1, 0.15, 0.72],
    [0, 1, 0, 1, 0.97, 1],
  ],
  dishwasher: [
    [0, 1, 0, 0.96, 0, 1],
    [0.01, 0.99, 0.96, 1, 0.12, 0.99],
  ],
  washer: [
    [0, 1, 0, 0.97, 0, 1],
    [0.2, 0.8, 0.97, 1, 0.25, 0.75],
  ],
  toilet: [
    [0.05, 0.95, 0, 0.3, 0.5, 1],
    [0, 1, 0.3, 1, 0.42, 0.54],
    [0.25, 0.75, 0.15, 0.8, 0, 0.42],
  ],
};
function legs(top: number, under = top) {
  const t = 0.07;
  return [
    [0, 1, 0, 1, Math.min(top, under), top === under ? 1 : top],
    ...[0, 1 - t].flatMap((x) =>
      [0, 1 - t].map((y) => [x, x + t, y, y + t, 0, Math.min(top, under)]),
    ),
  ];
}
export function furnitureBoxes(p: Project, e: Equipment): SceneBox[] {
  const at = (q: Point) => applyPlacement(q, p.floors[e.floorId]!.placement);
  const z = equipmentOnFloorMm(p, e) + (e.baseMm ?? 0);
  const height =
    e.elevationMm === undefined ? equipmentHeights[e.kind] : e.elevationMm - (e.baseMm ?? 0);
  return SHAPES[e.kind].map(([x0, x1, y0, y1, z0, z1]) => ({
    polygon: [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ].map(([u, v]) => at(modelToPlan(e, u!, v!))),
    z0: z + z0! * height,
    z1: z + z1! * height,
  }));
}
export function modelInstance(p: Project, e: Equipment): ModelInstance | null {
  const m = equipmentModel(p, e);
  if (!m) return null;
  const at = (q: Point) => applyPlacement(q, p.floors[e.floorId]!.placement);
  return {
    ...{ equipmentId: e.id, floorId: e.floorId, modelId: m.id, assetId: m.assetId },
    matrix: instanceMatrix(m, e, equipmentOnFloorMm(p, e), at),
  };
}

/** Objekt okolí jako svislá tělesa. Bez terénu i bez zadané paty stojí na výšce dna domu. */
export function plotObjectBoxes(x: Plot['objects'][number], baseMm: number): SceneBox[] {
  const z = { z0: baseMm, z1: baseMm + x.heightMm };
  if (x.kind === 'building') return [{ polygon: x.points, ...z }];
  if (x.kind === 'tree') {
    const c = x.points[0]!;
    const ring = (r: number) =>
      Array.from({ length: 10 }, (_, i) => ({
        x: c.x + r * Math.cos((i * Math.PI) / 5),
        y: c.y + r * Math.sin((i * Math.PI) / 5),
      }));
    const r = x.widthMm / 2;
    const h = x.heightMm;
    const at = (k: number) => baseMm + h * k;
    return [
      { polygon: ring(Math.max(40, r * 0.08)), z0: baseMm, z1: at(0.3) },
      { polygon: ring(r * 0.72), z0: at(0.25), z1: at(0.45) },
      { polygon: ring(r), z0: at(0.45), z1: at(0.72) },
      { polygon: ring(r * 0.7), z0: at(0.72), z1: at(0.9) },
      { polygon: ring(r * 0.35), z0: at(0.9), z1: at(1) },
    ];
  }
  return x.points.slice(1).flatMap((b, i) => {
    const a = x.points[i]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1) return [];
    const n = {
      x: (-(b.y - a.y) / len) * (x.widthMm / 2),
      y: ((b.x - a.x) / len) * (x.widthMm / 2),
    };
    return [
      {
        polygon: [
          { x: a.x + n.x, y: a.y + n.y },
          { x: b.x + n.x, y: b.y + n.y },
          { x: b.x - n.x, y: b.y - n.y },
          { x: a.x - n.x, y: a.y - n.y },
        ],
        ...z,
      },
    ];
  });
}
