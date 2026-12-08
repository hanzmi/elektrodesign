import type { Id } from '@ed/core';
import { describe, expect, it } from 'vitest';
import { snapPoint } from './snap';

const target = {
  nodes: [
    { id: 'A' as Id, x: 0, y: 0 },
    { id: 'B' as Id, x: 4000, y: 0 },
  ],
  walls: [{ id: 'W' as Id, a: { x: 0, y: 0 }, b: { x: 4000, y: 0 } }],
};

describe('přichytávání', () => {
  it('uzel má přednost', () => {
    expect(snapPoint({ x: 30, y: 20 }, target, { toleranceMm: 50 })).toMatchObject({
      kind: 'node',
      refId: 'A',
    });
  });

  it('střed stěny', () => {
    expect(snapPoint({ x: 2010, y: 30 }, target, { toleranceMm: 50 })).toMatchObject({
      kind: 'midpoint',
      point: { x: 2000, y: 0 },
    });
  });

  it('kolmice z kotvy na stěnu', () => {
    const r = snapPoint({ x: 1020, y: 30 }, target, {
      toleranceMm: 50,
      anchor: { x: 1000, y: 2000 },
    });
    expect(r).toMatchObject({ kind: 'perpendicular', point: { x: 1000, y: 0 }, refId: 'W' });
  });

  it('na stěnu, když kolmice nesedí', () => {
    const r = snapPoint({ x: 1200, y: 30 }, target, { toleranceMm: 50 });
    expect(r).toMatchObject({ kind: 'onWall', point: { x: 1200, y: 0 }, t: 0.3 });
  });

  it('pravý úhel a 45° od kotvy, s délkou po mřížce', () => {
    const anchor = { x: 0, y: 1000 };
    const r = snapPoint({ x: 1234, y: 1020 }, target, {
      toleranceMm: 50,
      anchor,
      gridMm: 100,
      disabled: new Set(['onWall']),
    });
    expect(r).toMatchObject({ kind: 'angle', point: { x: 1200, y: 1000 } });
    const d = snapPoint({ x: 1010, y: 2000 }, target, {
      toleranceMm: 50,
      anchor,
      disabled: new Set(['onWall']),
    });
    expect(d.kind).toBe('angle');
    expect(d.point.x).toBeCloseTo(1005);
    expect(d.point.y).toBeCloseTo(2005);
  });

  it('mřížka a nic', () => {
    expect(snapPoint({ x: 1234, y: 777 }, target, { toleranceMm: 10, gridMm: 100 })).toMatchObject({
      kind: 'grid',
      point: { x: 1200, y: 800 },
    });
    expect(snapPoint({ x: 1234, y: 777 }, target, { toleranceMm: 10 })).toMatchObject({
      kind: 'none',
    });
  });

  it('vypnuté druhy a ignorované entity', () => {
    const r = snapPoint({ x: 30, y: 20 }, target, {
      toleranceMm: 50,
      disabled: new Set(['node']),
      ignoreIds: new Set(['W' as Id]),
    });
    expect(r.kind).toBe('none');
  });
});
