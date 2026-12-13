/**
 * Obecný tvar 2D značky prvku (sdílí ho elektro i slaboproud): čistá geometrie v mm lokálního
 * rámce líce – +x od stěny do místnosti, (0,0) na líci, y podél stěny (osa y dolů).
 */
type V = [number, number];

/** Tvar značky v mm lokálního rámce. `stroke`/`fill` = obrys/výplň barvou značky. */
export type SymbolShape =
  | { kind: 'line'; pts: V[]; closed?: boolean; fill?: boolean }
  | { kind: 'circle'; x: number; y: number; r: number; stroke: boolean; fill: boolean }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; stroke: boolean; fill: boolean }
  /** Nápis se středem v (x, y), výška `size`; kreslí se vždy vodorovně (čitelně). */
  | { kind: 'text'; x: number; y: number; text: string; size: number };

/** Body oblouku (úhly ve stupních, rostoucí; osa y dolů). */
export function arcPoints(
  cx: number,
  cy: number,
  r: number,
  from: number,
  to: number,
  n = 24,
): V[] {
  const pts: V[] = [];
  for (let i = 0; i <= n; i++) {
    const a = ((from + ((to - from) * i) / n) * Math.PI) / 180;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

/** Obalový obdélník tvarů (mm) – pro testy a rozložení legendy. */
export function shapesBounds(shapes: readonly SymbolShape[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const s of shapes) {
    if (s.kind === 'line') for (const [x, y] of s.pts) add(x, y);
    else if (s.kind === 'circle') {
      add(s.x - s.r, s.y - s.r);
      add(s.x + s.r, s.y + s.r);
    } else if (s.kind === 'rect') {
      add(s.x, s.y);
      add(s.x + s.w, s.y + s.h);
    } else add(s.x, s.y);
  }
  return { minX, minY, maxX, maxY };
}
