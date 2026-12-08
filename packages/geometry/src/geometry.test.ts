import { describe, expect, it } from 'vitest';
import {
  applyPlacement,
  area,
  areaM2,
  bbox,
  centroid,
  lineIntersection,
  mmPerPointForScale,
  mmPerUnitFromReference,
  placementFromTwoPairs,
  pointInPolygon,
  projectOnSegment,
  segmentIntersection,
  signedArea,
} from './index';
import { angle, cross, lerp, normalize, perpLeft, rotate, scale, vec2 } from './vec2';

const sq = [vec2(0, 0), vec2(4000, 0), vec2(4000, 3000), vec2(0, 3000)];

describe('vektory a úsečky', () => {
  it('pomocné operace', () => {
    expect(cross(vec2(1, 0), vec2(0, 1))).toBe(1);
    expect(lerp(vec2(0, 0), vec2(10, 0), 0.3)).toEqual({ x: 3, y: 0 });
    expect(normalize(vec2(0, 0))).toEqual({ x: 0, y: 0 });
    expect(perpLeft(vec2(1, 0))).toEqual({ x: -0, y: 1 });
    expect(angle(vec2(0, 1))).toBeCloseTo(Math.PI / 2);
    expect(rotate(vec2(1, 0), Math.PI / 2).y).toBeCloseTo(1);
    expect(scale(vec2(1, 2), 2)).toEqual({ x: 2, y: 4 });
  });

  it('projekce bodu na úsečku je oříznutá na 0..1', () => {
    expect(projectOnSegment(vec2(5, 5), vec2(0, 0), vec2(10, 0))).toEqual({
      t: 0.5,
      point: { x: 5, y: 0 },
      distance: 5,
    });
    expect(projectOnSegment(vec2(-5, 0), vec2(0, 0), vec2(10, 0)).t).toBe(0);
    expect(projectOnSegment(vec2(3, 4), vec2(1, 1), vec2(1, 1)).distance).toBeCloseTo(
      Math.hypot(2, 3),
    );
  });

  it('průsečíky přímek a úseček', () => {
    expect(lineIntersection(vec2(0, 0), vec2(1, 0), vec2(0, 1), vec2(1, 0))).toBeNull();
    expect(segmentIntersection(vec2(0, 0), vec2(10, 0), vec2(5, -5), vec2(5, 5))?.point).toEqual({
      x: 5,
      y: 0,
    });
    expect(segmentIntersection(vec2(0, 0), vec2(10, 0), vec2(15, -5), vec2(15, 5))).toBeNull();
    expect(segmentIntersection(vec2(0, 0), vec2(10, 0), vec2(0, 1), vec2(10, 1))).toBeNull();
  });
});

describe('polygony', () => {
  it('plocha, bod uvnitř, obálka, těžiště', () => {
    expect(area(sq)).toBe(12e6);
    expect(areaM2(sq)).toBe(12);
    expect(signedArea([...sq].reverse())).toBe(-12e6);
    expect(pointInPolygon(vec2(100, 100), sq)).toBe(true);
    expect(pointInPolygon(vec2(5000, 100), sq)).toBe(false);
    expect(bbox(sq)).toEqual({ minX: 0, minY: 0, maxX: 4000, maxY: 3000 });
    expect(centroid(sq)).toEqual({ x: 2000, y: 1500 });
    expect(centroid([vec2(0, 0), vec2(2, 0), vec2(4, 0)])).toEqual({ x: 2, y: 0 });
  });
});

describe('kalibrace a zarovnání', () => {
  it('měřítko z úsečky známé délky', () => {
    expect(mmPerUnitFromReference(vec2(0, 0), vec2(100, 0), 5000)).toBe(50);
    expect(() => mmPerUnitFromReference(vec2(1, 1), vec2(1, 1), 10)).toThrow(RangeError);
    expect(() => mmPerUnitFromReference(vec2(0, 0), vec2(1, 1), 0)).toThrow(RangeError);
  });

  it('měřítko PDF 1 : 50 – list 1 050 mm = 2 976 pt', () => {
    expect(2976 * (25.4 / 72)).toBeCloseTo(1049.9, 0);
    expect(mmPerPointForScale(50)).toBeCloseTo(17.639, 3);
  });

  it('zarovnání podlaží přes dva páry bodů', () => {
    const pl = placementFromTwoPairs(vec2(0, 0), vec2(1000, 0), vec2(500, 500), vec2(500, 1500));
    expect(pl.rotationDeg).toBeCloseTo(90);
    expect(pl.scaleRatio).toBeCloseTo(1);
    const moved = applyPlacement(vec2(1000, 0), pl);
    expect(moved.x).toBeCloseTo(500);
    expect(moved.y).toBeCloseTo(1500);
    expect(() => placementFromTwoPairs(vec2(1, 1), vec2(1, 1), vec2(0, 0), vec2(1, 0))).toThrow(
      RangeError,
    );
  });
});
