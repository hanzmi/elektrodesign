import type { Foundation, FoundationFeature, FoundationShape, Id } from '@ed/core';
import type { WallAxis } from './plan';
import { signedArea } from './polygon';
import { lineIntersection, projectOnSegment, segmentIntersection } from './segment';
import {
  type Vec2,
  add,
  cross,
  distance,
  dot,
  lerp,
  normalize,
  perpLeft,
  rotate,
  scale,
  sub,
} from './vec2';

/** Kruh jako mnohoúhelník stejné plochy; obvod se od kruhu liší nejvýš o 0,06 % poloměru. */
const CIRCLE = 96;
const EQUAL_AREA = Math.sqrt((2 * Math.PI) / (CIRCLE * Math.sin((2 * Math.PI) / CIRCLE)));

export function shapePolygon(s: FoundationShape): Vec2[] {
  if (s.kind === 'polygon') return s.points;
  const at = { x: s.x, y: s.y };
  if (s.kind === 'circle') {
    const r = (s.diameterMm / 2) * EQUAL_AREA;
    return Array.from({ length: CIRCLE }, (_, i) =>
      add(at, rotate({ x: r, y: 0 }, (2 * Math.PI * i) / CIRCLE)),
    );
  }
  const [w, l] = [s.widthMm / 2, s.lengthMm / 2];
  return [
    { x: -w, y: -l },
    { x: w, y: -l },
    { x: w, y: l },
    { x: -w, y: l },
  ].map((v) => add(at, rotate(v, (s.rotationDeg * Math.PI) / 180)));
}

/** Kříží mnohoúhelník sám sebe? */
export function crossesItself(polygon: readonly Vec2[]): boolean {
  const n = polygon.length;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      if (
        segmentIntersection(polygon[i]!, polygon[(i + 1) % n]!, polygon[j]!, polygon[(j + 1) % n]!)
      )
        return true;
    }
  return false;
}

export interface SlabSide {
  /** Mnohoúhelník a strana v obrysu desky. */
  polygon: number;
  a: Vec2;
  b: Vec2;
  /** Stěna, u které strana leží; null = jen celkový přesah. */
  wallId: Id | null;
  overhangMm: number;
}

/**
 * Posune strany ven o přesah, který vrátí `mm` (záporně dovnitř), a znovu je protne. null, když
 * některá strana zanikne nebo se obrys překříží.
 */
export function offsetSides(
  polygon: readonly Vec2[],
  mm: (a: Vec2, b: Vec2) => number,
): Vec2[] | null {
  const out = signedArea(polygon) > 0 ? -1 : 1;
  const n = polygon.length;
  const sides = polygon.flatMap((a, i) => {
    const b = polygon[(i + 1) % n]!;
    if (distance(a, b) < 0.5) return [];
    const u = normalize(sub(b, a));
    return [{ at: add(a, scale(perpLeft(u), out * mm(a, b))), u }];
  });
  if (sides.length < 3) return null;
  const points = sides.map((s, i) => {
    const prev = sides[(i + sides.length - 1) % sides.length]!;
    return lineIntersection(prev.at, prev.u, s.at, s.u)?.point ?? s.at;
  });
  const lost = sides.some(
    (s, i) => dot(sub(points[(i + 1) % points.length]!, points[i]!), s.u) <= 0,
  );
  return lost || crossesItself(points) ? null : points;
}

/** Stěna, na jejímž vnějším líci strana leží. */
function wallAt(a: Vec2, b: Vec2, walls: readonly WallAxis[]): Id | null {
  const u = normalize(sub(b, a));
  const mid = lerp(a, b, 0.5);
  return (
    walls.find((w) => {
      const v = normalize(sub(w.b, w.a));
      return (
        Math.abs(cross(u, v)) < 1e-3 &&
        projectOnSegment(mid, w.a, w.b).distance <= w.thicknessMm / 2 + Math.abs(w.shiftMm ?? 0) + 2
      );
    })?.id ?? null
  );
}

/** Obrys desky s přesahy a jeho strany. `lost` = přesah některou část obrysu zrušil. */
export function slabOutline(
  source: readonly (readonly Vec2[])[],
  slab: Foundation['slab'],
  walls: readonly WallAxis[],
  wallOf: (axisId: Id) => Id | null,
): { polygons: Vec2[][]; sides: SlabSide[]; lost: boolean } {
  const own = new Map(slab?.overhangs?.map((x) => [x.wallId, x.overhangMm]));
  const polygons: Vec2[][] = [];
  const sides: SlabSide[] = [];
  let lost = false;
  for (const poly of source) {
    const found: { wallId: Id | null; overhangMm: number }[] = [];
    const moved = offsetSides(poly, (a, b) => {
      const axis = wallAt(a, b, walls);
      const wallId = axis && wallOf(axis);
      const overhangMm = (wallId && own.get(wallId)) ?? slab?.overhangMm ?? 0;
      found.push({ wallId, overhangMm });
      return overhangMm;
    });
    if (!moved) {
      lost = true;
      continue;
    }
    found.forEach((x, i) =>
      sides.push({
        ...x,
        polygon: polygons.length,
        a: moved[i]!,
        b: moved[(i + 1) % moved.length]!,
      }),
    );
    polygons.push(moved);
  }
  return { polygons, sides, lost };
}

/** Posune jednu stranu vlastního obrysu ven; sousední strany se prodlouží nebo zkrátí. */
export const moveOutlineSide = (polygon: readonly Vec2[], side: number, mm: number) => {
  let i = 0;
  return offsetSides(polygon, () => (i++ === side ? mm : 0));
};

/** Výškový rozsah tvaru v desce; otvor jde skrz všechno. */
export function featureRange(
  x: Pick<FoundationFeature, 'kind' | 'depthMm'>,
  slab: { z0: number; z1: number },
): { z0: number; z1: number } {
  const d = x.depthMm ?? 0;
  if (x.kind === 'pocket') return { z0: slab.z1 - d, z1: slab.z1 };
  if (x.kind === 'thickening') return { z0: slab.z0 - d, z1: slab.z0 };
  if (x.kind === 'raise') return { z0: slab.z1, z1: slab.z1 + d };
  return { z0: -Infinity, z1: Infinity };
}
