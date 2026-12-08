import type { Id } from '@ed/core';
import { lerp } from './vec2';
import { projectOnSegment } from './segment';
import { type Vec2, add, distance, normalize, rotate, scale, sub, dot } from './vec2';

export type SnapKind = 'node' | 'midpoint' | 'perpendicular' | 'onWall' | 'angle' | 'grid' | 'none';

export interface SnapTarget {
  nodes: readonly { id: Id; x: number; y: number }[];
  walls: readonly { id: Id; a: Vec2; b: Vec2 }[];
}

export interface SnapOptions {
  /** Tolerance přichycení v mm (UI ji odvodí z pixelů a zoomu). */
  toleranceMm: number;
  /** Předchozí bod kreslení – pro pravý úhel, 45° a kolmici. */
  anchor?: Vec2 | undefined;
  /** Rozteč mřížky v mm; 0 / undefined = vypnuto. */
  gridMm?: number | undefined;
  /** Vypnuté druhy přichycení. */
  disabled?: ReadonlySet<SnapKind> | undefined;
  /** Entity, které se nemají brát v úvahu (např. právě posouvaný uzel). */
  ignoreIds?: ReadonlySet<Id> | undefined;
}

export interface SnapResult {
  point: Vec2;
  kind: SnapKind;
  /** Uzel nebo stěna, ke které se bod přichytil. */
  refId?: Id;
  /** Pro stěnu: parametr 0..1 podél osy. */
  t?: number;
}

const ANGLES = [0, 45, 90, 135, 180, 225, 270, 315].map((d) => (d * Math.PI) / 180);

/**
 * Přichytí bod podle priority: uzel → střed stěny → kolmice z kotvy → na stěnu → úhel 45° → mřížka.
 * Čistá funkce, aby šla testovat bez UI.
 */
export function snapPoint(p: Vec2, target: SnapTarget, opts: SnapOptions): SnapResult {
  const on = (k: SnapKind) => !opts.disabled?.has(k);
  const tol = opts.toleranceMm;
  const ignore = opts.ignoreIds;
  const walls = target.walls.filter((w) => !ignore?.has(w.id));

  if (on('node')) {
    let best: SnapResult | null = null;
    let bestD = tol;
    for (const n of target.nodes) {
      if (ignore?.has(n.id)) continue;
      const d = distance(p, n);
      if (d <= bestD) {
        bestD = d;
        best = { point: { x: n.x, y: n.y }, kind: 'node', refId: n.id };
      }
    }
    if (best) return best;
  }

  if (on('midpoint')) {
    for (const w of walls) {
      const m = lerp(w.a, w.b, 0.5);
      if (distance(p, m) <= tol) return { point: m, kind: 'midpoint', refId: w.id, t: 0.5 };
    }
  }

  if (on('perpendicular') && opts.anchor) {
    for (const w of walls) {
      const foot = projectOnSegment(opts.anchor, w.a, w.b);
      if (foot.t > 0 && foot.t < 1 && distance(p, foot.point) <= tol) {
        return { point: foot.point, kind: 'perpendicular', refId: w.id, t: foot.t };
      }
    }
  }

  if (on('onWall')) {
    let best: SnapResult | null = null;
    let bestD = tol;
    for (const w of walls) {
      const pr = projectOnSegment(p, w.a, w.b);
      if (pr.distance <= bestD) {
        bestD = pr.distance;
        best = { point: pr.point, kind: 'onWall', refId: w.id, t: pr.t };
      }
    }
    if (best) return best;
  }

  if (on('angle') && opts.anchor && distance(p, opts.anchor) > tol) {
    const anchor = opts.anchor;
    const v = sub(p, anchor);
    for (const a of ANGLES) {
      const dir = normalize(rotate({ x: 1, y: 0 }, a));
      const along = dot(v, dir);
      if (along <= 0) continue;
      const q = add(anchor, scale(dir, along));
      if (distance(p, q) <= tol) {
        return {
          point: on('grid') && opts.gridMm ? snapAlong(anchor, dir, along, opts.gridMm) : q,
          kind: 'angle',
        };
      }
    }
  }

  if (on('grid') && opts.gridMm && opts.gridMm > 0) {
    const g = opts.gridMm;
    return { point: { x: Math.round(p.x / g) * g, y: Math.round(p.y / g) * g }, kind: 'grid' };
  }

  return { point: p, kind: 'none' };
}

/** Délka podél směru zaokrouhlená na krok mřížky (kreslení stěn po celých délkách). */
function snapAlong(anchor: Vec2, dir: Vec2, along: number, step: number): Vec2 {
  return add(anchor, scale(dir, Math.round(along / step) * step));
}
