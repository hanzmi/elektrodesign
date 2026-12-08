import type { FloorPlacement, Point } from '@ed/core';
import { applyPlacement, rotate } from '@ed/geometry';

/** Pohled: px na mm a posun počátku v px (v rámci plátna). */
export interface View {
  scale: number;
  x: number;
  y: number;
}

export const INITIAL_VIEW: View = { scale: 0.1, x: 40, y: 40 };

export const toWorld = (v: View, px: Point): Point => ({
  x: (px.x - v.x) / v.scale,
  y: (px.y - v.y) / v.scale,
});

/** Zoom kolem bodu (kolečko myši, pinch). */
export function zoomAt(v: View, px: Point, factor: number): View {
  const scale = Math.min(5, Math.max(0.005, v.scale * factor));
  const w = toWorld(v, px);
  return { scale, x: px.x - w.x * scale, y: px.y - w.y * scale };
}

/** Souřadnice podlaží → souřadnice projektu a zpět (umístění podlaží). */
export const localToWorld = (p: Point, pl: FloorPlacement): Point => applyPlacement(p, pl);
export function worldToLocal(p: Point, pl: FloorPlacement): Point {
  const r = rotate(
    { x: p.x - pl.offsetMm.x, y: p.y - pl.offsetMm.y },
    (-pl.rotationDeg * Math.PI) / 180,
  );
  return { x: r.x, y: r.y };
}

/** Pohled, ve kterém se body (mm projektu) vejdou do plátna s okrajem. */
export function fitView(
  points: readonly Point[],
  width: number,
  height: number,
  marginPx = 40,
): View {
  if (points.length === 0 || width <= 2 * marginPx || height <= 2 * marginPx) return INITIAL_VIEW;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min(
    5,
    (width - 2 * marginPx) / Math.max(1, x1 - x0),
    (height - 2 * marginPx) / Math.max(1, y1 - y0),
  );
  return {
    scale,
    x: width / 2 - ((x0 + x1) / 2) * scale,
    y: height / 2 - ((y0 + y1) / 2) * scale,
  };
}
