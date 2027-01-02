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
export function zoomAt(v: View, px: Point, factor: number, min = 0.005): View {
  const scale = Math.min(5, Math.max(min, v.scale * factor));
  const w = toWorld(v, px);
  return { scale, x: px.x - w.x * scale, y: px.y - w.y * scale };
}

/** Posun a zvětšení obrazu nakresleného pro pohled `drawn`, aby odpovídal pohledu `view`. */
export function viewTransform(drawn: View, view: View): { x: number; y: number; k: number } {
  const k = view.scale / drawn.scale;
  return { x: view.x - drawn.x * k, y: view.y - drawn.y * k, k };
}

/** Zakryje posunutý obraz plátna celé plátno? */
export const coversCanvas = (
  t: { x: number; y: number; k: number },
  { width, height }: { width: number; height: number },
): boolean => t.x <= 0 && t.y <= 0 && t.x + width * t.k >= width && t.y + height * t.k >= height;

/**
 * Přepočet px → mm pro tvary, které mají rozměry v px omezené zdola v mm. `minMmPerPx` je
 * přiblížení, od kterého platí už jen ta omezení: při větším se tvary nemění a nepřekreslují.
 */
export const mmPerPx = (view: View, minMmPerPx = 0): number => Math.max(1 / view.scale, minMmPerPx);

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

/**
 * Pohled po změně plátna: bod, který byl vidět, vidět zůstane. Měřítko se nemění a bod,
 * který byl mimo plátno už předtím, výkresem nepohne.
 */
export function keepVisible(
  before: View,
  after: View,
  point: Point,
  from: { width: number; height: number },
  to: { width: number; height: number },
  marginPx = 48,
): View {
  const px = (v: View) => ({ x: point.x * v.scale + v.x, y: point.y * v.scale + v.y });
  const old = px(before);
  if (old.x < 0 || old.y < 0 || old.x > from.width || old.y > from.height) return after;
  const now = px(after);
  const shift = (v: number, size: number) => {
    const m = Math.min(marginPx, size / 2);
    return v > size - m ? size - m - v : v < 0 ? m - v : 0;
  };
  return { ...after, x: after.x + shift(now.x, to.width), y: after.y + shift(now.y, to.height) };
}

/** Měřítko na obrazovce 1 : N; prohlížeč počítá 96 px na palec. */
export const screenScale = (pxPerMm: number): number => {
  const n = 96 / 25.4 / pxPerMm;
  return n >= 20 ? Math.round(n) : Math.round(n * 10) / 10;
};
