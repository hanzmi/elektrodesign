import { bbox, centroid, pointInPolygon } from './polygon';
import type { Vec2 } from './vec2';

/**
 * Bod jistě uvnitř polygonu (pro seed místnosti a popisek): těžiště, a pokud leží mimo
 * (tvar L), střed nejdelšího vnitřního úseku vodorovné přímky přes střed obálky.
 */
export function interiorPoint(polygon: readonly Vec2[]): Vec2 | null {
  if (polygon.length < 3) return null;
  const c = centroid(polygon);
  if (pointInPolygon(c, polygon)) return c;
  const b = bbox(polygon);
  for (const f of [0.5, 0.25, 0.75, 0.1, 0.9]) {
    const y = b.minY + (b.maxY - b.minY) * f;
    const xs: number[] = [];
    for (let i = 0; i < polygon.length; i++) {
      const p = polygon[i]!;
      const q = polygon[(i + 1) % polygon.length]!;
      if (p.y > y !== q.y > y) xs.push(p.x + ((y - p.y) * (q.x - p.x)) / (q.y - p.y));
    }
    xs.sort((a, b2) => a - b2);
    let best: Vec2 | null = null;
    let bestLen = 0;
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const len = xs[i + 1]! - xs[i]!;
      if (len > bestLen) {
        bestLen = len;
        best = { x: (xs[i]! + xs[i + 1]!) / 2, y };
      }
    }
    if (best) return best;
  }
  return null;
}
