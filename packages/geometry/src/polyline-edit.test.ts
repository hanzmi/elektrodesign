import { describe, expect, it } from 'vitest';
import { orthoSnap, perpendicularShift, shiftSegment } from './polyline-edit';

describe('orthoSnap – magnet na pravý úhel', () => {
  it('srovná bod na x i y sousedů v toleranci', () => {
    const r = orthoSnap(
      { x: 1030, y: 1980 },
      [
        { x: 1000, y: 0 },
        { x: 3000, y: 2000 },
      ],
      50,
    );
    expect(r.point).toEqual({ x: 1000, y: 2000 });
    expect(r.guides).toEqual([
      { x: 1000, y: 0 },
      { x: 3000, y: 2000 },
    ]);
  });

  it('mimo toleranci bod nechá a vybere bližšího souseda', () => {
    const r = orthoSnap(
      { x: 1030, y: 500 },
      [
        { x: 1000, y: 0 },
        { x: 1020, y: 9000 },
      ],
      50,
    );
    expect(r.point).toEqual({ x: 1020, y: 500 });
    expect(r.guides).toEqual([{ x: 1020, y: 9000 }]);
    expect(orthoSnap({ x: 500, y: 500 }, [{ x: 0, y: 0 }], 50)).toEqual({
      point: { x: 500, y: 500 },
      guides: [],
    });
  });

  it('nulová tolerance magnet vypne', () => {
    expect(orthoSnap({ x: 1, y: 1 }, [{ x: 0, y: 0 }], 0).point).toEqual({ x: 1, y: 1 });
  });
});

describe('perpendicularShift – úsek se posouvá kolmo ke svému směru', () => {
  it('vodorovný úsek jen svisle, svislý jen vodorovně', () => {
    expect(perpendicularShift({ x: 0, y: 0 }, { x: 1000, y: 100 }, { x: 300, y: 400 })).toEqual({
      x: 0,
      y: 400,
    });
    expect(perpendicularShift({ x: 0, y: 0 }, { x: 100, y: -1000 }, { x: 300, y: 400 })).toEqual({
      x: 300,
      y: 0,
    });
  });
});

describe('shiftSegment – posun celého úseku', () => {
  const pts = [
    { x: 0, y: 0 },
    { x: 0, y: 1000 },
    { x: 2000, y: 1000 },
    { x: 2000, y: 2000 },
  ];

  it('vnitřní úsek posune oba své body', () => {
    expect(shiftSegment(pts, 1, { x: 0, y: 500 })).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 1500 },
      { x: 2000, y: 1500 },
      { x: 2000, y: 2000 },
    ]);
  });

  it('koncový bod zůstane na místě a přibude k němu nový ohyb', () => {
    expect(shiftSegment(pts, 0, { x: 300, y: 0 })).toEqual([
      { x: 0, y: 0 },
      { x: 300, y: 0 },
      { x: 300, y: 1000 },
      { x: 2000, y: 1000 },
      { x: 2000, y: 2000 },
    ]);
    expect(shiftSegment(pts, 2, { x: -300, y: 0 })).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 1000 },
      { x: 1700, y: 1000 },
      { x: 1700, y: 2000 },
      { x: 2000, y: 2000 },
    ]);
  });

  it('přímý vodič se posunem úseku změní na „schod“ se dvěma ohyby', () => {
    expect(
      shiftSegment(
        [
          { x: 0, y: 0 },
          { x: 3000, y: 0 },
        ],
        0,
        { x: 0, y: 800 },
      ),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 800 },
      { x: 3000, y: 800 },
      { x: 3000, y: 0 },
    ]);
  });

  it('splývající body se sloučí', () => {
    // úsek 1 se posune na úroveň prvního bodu → bod (0,0) by byl dvakrát
    expect(shiftSegment(pts, 1, { x: 0, y: -1000 })).toEqual([
      { x: 0, y: 0 },
      { x: 2000, y: 0 },
      { x: 2000, y: 2000 },
    ]);
  });

  it('neplatný úsek vrátí body beze změny', () => {
    expect(shiftSegment(pts, 3, { x: 1, y: 1 })).toEqual(pts);
  });
});
