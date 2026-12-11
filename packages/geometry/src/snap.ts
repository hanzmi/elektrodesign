import type { Id } from '@ed/core';
import { lerp } from './vec2';
import { lineIntersection, projectOnSegment } from './segment';
import { type Vec2, add, distance, normalize, rotate, scale, sub, dot } from './vec2';

export type SnapKind =
  'node' | 'midpoint' | 'perpendicular' | 'ortho' | 'onWall' | 'angle' | 'grid' | 'none';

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
  /**
   * Směr předchozího úseku; pravý úhel se pak hledá i vůči němu (šikmé budovy).
   * Vodorovná a svislá osa platí vždy.
   */
  referenceDir?: Vec2 | undefined;
  /** Úhlová tolerance magnetu na pravý úhel ve stupních (výchozí 8°). */
  orthoToleranceDeg?: number | undefined;
  /** Vynucený pravý úhel (Shift): vždy nejbližší pravoúhlý směr bez ohledu na odchylku. */
  forceOrtho?: boolean | undefined;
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
const DEFAULT_ORTHO_TOL_DEG = 8;

/** Pravoúhlé směry: osy x/y a navíc rovnoběžka a kolmice k předchozímu úseku. */
function orthoDirs(reference: Vec2 | undefined): Vec2[] {
  const base = [{ x: 1, y: 0 }];
  if (reference && (reference.x !== 0 || reference.y !== 0)) base.push(normalize(reference));
  // přesné otočení o 90° (bez zaokrouhlovací chyby sin/cos)
  return base.flatMap((d) => [d, { x: -d.y, y: d.x }, { x: -d.x, y: -d.y }, { x: d.y, y: -d.x }]);
}

/** Nejbližší pravoúhlý směr od kotvy k bodu a jeho úhlová odchylka (rad). */
function nearestOrtho(anchor: Vec2, p: Vec2, reference: Vec2 | undefined) {
  const v = sub(p, anchor);
  const len = Math.hypot(v.x, v.y);
  let best: { dir: Vec2; along: number; dev: number } | null = null;
  for (const dir of orthoDirs(reference)) {
    const along = dot(v, dir);
    if (along <= 0) continue;
    const dev = Math.acos(Math.min(1, along / len));
    if (!best || dev < best.dev) best = { dir, along, dev };
  }
  return best;
}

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

  // pravoúhlá osa z kotvy: nejdřív její průsečík se stěnou (T-styk), pak samotná osa
  const ortho =
    on('ortho') && opts.anchor && distance(p, opts.anchor) > tol
      ? nearestOrtho(opts.anchor, p, opts.referenceDir)
      : null;
  const orthoTol = ((opts.orthoToleranceDeg ?? DEFAULT_ORTHO_TOL_DEG) * Math.PI) / 180;
  const orthoOk = ortho && (opts.forceOrtho || ortho.dev <= orthoTol) ? ortho : null;

  if (orthoOk && opts.anchor) {
    for (const w of walls) {
      const x = lineIntersection(opts.anchor, orthoOk.dir, w.a, sub(w.b, w.a));
      if (!x || x.s <= 0 || x.u <= 0 || x.u >= 1) continue;
      // kurzor u stěny a směr zhruba pravoúhlý → konec přesně v průsečíku osy se stěnou
      if (projectOnSegment(p, w.a, w.b).distance <= tol) {
        return { point: x.point, kind: 'ortho', refId: w.id, t: x.u };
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

  if (orthoOk && opts.anchor) {
    const q = add(opts.anchor, scale(orthoOk.dir, orthoOk.along));
    return {
      point:
        on('grid') && opts.gridMm
          ? snapAlong(opts.anchor, orthoOk.dir, orthoOk.along, opts.gridMm)
          : q,
      kind: 'ortho',
    };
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

/**
 * Posun uzlu (rohu) tažením: přichycení na jiný uzel, jinak magnet na pravý úhel ke každému
 * sousednímu uzlu (napojené stěny zůstanou vodorovné/svislé), jinak běžné přichycení.
 * Se dvěma sousedy vznikne přesný pravoúhlý roh.
 */
export function snapNodeMove(
  p: Vec2,
  neighbors: readonly Vec2[],
  target: SnapTarget,
  opts: SnapOptions,
): SnapResult {
  const base = snapPoint(p, target, { ...opts, anchor: undefined, disabled: new Set(['grid']) });
  if (base.kind === 'node') return base;
  if (opts.disabled?.has('ortho')) return snapPoint(p, target, { ...opts, anchor: undefined });
  const tol = ((opts.orthoToleranceDeg ?? DEFAULT_ORTHO_TOL_DEG) * Math.PI) / 180;
  let x: number | null = null;
  let y: number | null = null;
  for (const nb of neighbors) {
    const dx = p.x - nb.x;
    const dy = p.y - nb.y;
    if (Math.hypot(dx, dy) <= opts.toleranceMm) continue;
    // odchylka od vodorovné / svislé osy
    const devH = Math.atan2(Math.abs(dy), Math.abs(dx));
    const devV = Math.PI / 2 - devH;
    if (devH <= devV ? opts.forceOrtho || devH <= tol : false) y ??= nb.y;
    else if (opts.forceOrtho || devV <= tol) x ??= nb.x;
  }
  if (x === null && y === null) return snapPoint(p, target, { ...opts, anchor: undefined });
  return { point: { x: x ?? p.x, y: y ?? p.y }, kind: 'ortho' };
}
