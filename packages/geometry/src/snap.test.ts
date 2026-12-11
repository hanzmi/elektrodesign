import type { Id } from '@ed/core';
import { describe, expect, it } from 'vitest';
import { snapNodeMove, snapPoint } from './snap';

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
    // vodorovně chytí magnet na pravý úhel
    expect(r).toMatchObject({ kind: 'ortho', point: { x: 1200, y: 1000 } });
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

describe('magnet na pravý úhel', () => {
  // stěny daleko, aby nerušily
  const far = {
    nodes: [],
    walls: [{ id: 'W' as Id, a: { x: 0, y: 0 }, b: { x: 4000, y: 0 } }],
  };
  const anchor = { x: 0, y: 5000 };

  it('přitáhne vodorovně i daleko od kotvy (úhlová tolerance, ne jen boční)', () => {
    // 300 mm stranou na 5 m délky = 3,4°; boční tolerance 50 mm by nestačila
    const r = snapPoint({ x: 5000, y: 5300 }, far, { toleranceMm: 50, anchor, gridMm: 100 });
    expect(r).toMatchObject({ kind: 'ortho', point: { x: 5000, y: 5000 } });
  });

  it('svisle s délkou po mřížce', () => {
    const r = snapPoint({ x: 180, y: 7234 }, far, { toleranceMm: 50, anchor, gridMm: 100 });
    expect(r).toMatchObject({ kind: 'ortho', point: { x: 0, y: 7200 } });
  });

  it('mimo úhlovou toleranci nepřitáhne', () => {
    const r = snapPoint({ x: 5000, y: 6000 }, far, { toleranceMm: 50, anchor });
    expect(r.kind).toBe('none');
  });

  it('pravý úhel k předchozímu úseku (šikmý dům)', () => {
    const ref = { x: Math.SQRT1_2, y: Math.SQRT1_2 }; // předchozí stěna pod 45°
    // kolmo na ni je směr (−1, 1); bod je od něj odchýlený o pár stupňů
    const p = { x: anchor.x - 2000 + 150, y: anchor.y + 2000 };
    const r = snapPoint(p, far, { toleranceMm: 50, anchor, referenceDir: ref });
    expect(r.kind).toBe('ortho');
    expect(r.point.x - anchor.x).toBeCloseTo(-(r.point.y - anchor.y));
  });

  it('pravoúhlá osa protnutá se stěnou dá bod na stěně pro T-styk', () => {
    const r = snapPoint({ x: 1150, y: 40 }, far, {
      toleranceMm: 50,
      anchor: { x: 1000, y: 2000 },
    });
    expect(r).toMatchObject({ kind: 'ortho', point: { x: 1000, y: 0 }, refId: 'W' });
    expect(r.t).toBeCloseTo(0.25);
  });

  it('se Shiftem vždy nejbližší pravý úhel', () => {
    const r = snapPoint({ x: 3000, y: 7000 }, far, {
      toleranceMm: 50,
      anchor,
      forceOrtho: true,
      gridMm: 100,
    });
    expect(r).toMatchObject({ kind: 'ortho', point: { x: 3000, y: 5000 } });
  });

  it('uzel má pořád přednost', () => {
    const t2 = { ...far, nodes: [{ id: 'N' as Id, x: 5000, y: 5280 }] };
    expect(snapPoint({ x: 5000, y: 5300 }, t2, { toleranceMm: 50, anchor })).toMatchObject({
      kind: 'node',
    });
  });

  it('jde vypnout', () => {
    const r = snapPoint({ x: 5000, y: 5300 }, far, {
      toleranceMm: 50,
      anchor,
      disabled: new Set(['ortho']),
    });
    expect(r.kind).toBe('none');
  });
});

describe('posun uzlu: magnet na pravý úhel k sousedním uzlům', () => {
  const empty = { nodes: [], walls: [] };
  it('srovná roh do osy se sousedy (oba sousedé → přesný pravoúhlý roh)', () => {
    const r = snapNodeMove(
      { x: 4030, y: 2950 },
      [
        { x: 4000, y: 0 },
        { x: 0, y: 3000 },
      ],
      empty,
      {
        toleranceMm: 50,
      },
    );
    expect(r.kind).toBe('ortho');
    expect(r.point).toEqual({ x: 4000, y: 3000 });
  });
  it('jen jeden soused v toleranci úhlu; velká odchylka nechá bod beze změny', () => {
    const one = snapNodeMove({ x: 5000, y: 3100 }, [{ x: 0, y: 3000 }], empty, {
      toleranceMm: 50,
    });
    expect(one.point).toEqual({ x: 5000, y: 3000 });
    const none = snapNodeMove({ x: 5000, y: 4500 }, [{ x: 0, y: 3000 }], empty, {
      toleranceMm: 50,
    });
    expect(none).toMatchObject({ kind: 'none', point: { x: 5000, y: 4500 } });
  });
  it('uzel má přednost; Shift vynutí pravý úhel i při velké odchylce', () => {
    const node = snapNodeMove(
      { x: 4010, y: 2990 },
      [{ x: 4000, y: 0 }],
      { nodes: [{ id: 'n9' as never, x: 4005, y: 2995 }], walls: [] },
      { toleranceMm: 50 },
    );
    expect(node.kind).toBe('node');
    const forced = snapNodeMove({ x: 5000, y: 4500 }, [{ x: 0, y: 3000 }], empty, {
      toleranceMm: 50,
      forceOrtho: true,
    });
    expect(forced.point).toEqual({ x: 5000, y: 3000 });
  });
});
