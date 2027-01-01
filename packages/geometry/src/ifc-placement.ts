import type { Floor, IfcModel, Project } from '@ed/core';
import { applyPlacement, projectToLocal } from './calibration';
import type { Vec2 } from './vec2';

type Box = { min: readonly number[]; max: readonly number[] };
type Place = Pick<IfcModel, 'xMm' | 'yMm' | 'zMm' | 'rotationDeg'>;

/**
 * Kam ve stavbě patří model ze souboru. Podlaží převzaté ze stejného souboru určí polohu přesně,
 * jinak se srovnají středy půdorysů a nejnižší podlaží; to je jen odhad a uživatel ho upraví.
 * `box` je obálka modelu v osách 3D (x, výška, y), mm.
 */
export function placeIfc(
  p: Project,
  floors: readonly Floor[],
  box: Box,
): Place & { exact: boolean } {
  for (const from of floors) {
    const to = p.floors[from.id];
    if (!to) continue;
    const rotationDeg = to.placement.rotationDeg - from.placement.rotationDeg;
    const moved = applyPlacement(from.placement.offsetMm, {
      offsetMm: { x: 0, y: 0 },
      rotationDeg,
    });
    return {
      xMm: to.placement.offsetMm.x - moved.x,
      yMm: to.placement.offsetMm.y - moved.y,
      zMm: to.elevationMm - from.elevationMm,
      rotationDeg,
      exact: true,
    };
  }
  const points = Object.values(p.wallNodes).flatMap((n): Vec2[] => {
    const f = p.floors[n.floorId];
    return f ? [applyPlacement(n, f.placement)] : [];
  });
  if (!points.length) return { xMm: 0, yMm: 0, zMm: 0, rotationDeg: 0, exact: false };
  const middle = (v: number[]) => (Math.min(...v) + Math.max(...v)) / 2;
  const lowest = (all: readonly Floor[]) => Math.min(...all.map((f) => f.elevationMm));
  return {
    xMm: Math.round(middle(points.map((q) => q.x)) - (box.min[0]! + box.max[0]!) / 2),
    yMm: Math.round(middle(points.map((q) => q.y)) - (box.min[2]! + box.max[2]!) / 2),
    zMm: floors.length ? lowest(Object.values(p.floors)) - lowest(floors) : 0,
    rotationDeg: 0,
    exact: false,
  };
}

export function localIfc<T extends Place>(model: T, floor: Floor) {
  const local = projectToLocal({ x: model.xMm, y: model.yMm }, floor.placement);
  return {
    ...model,
    xMm: local.x,
    yMm: local.y,
    rotationDeg: model.rotationDeg - floor.placement.rotationDeg,
  };
}
