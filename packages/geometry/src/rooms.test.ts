import type { Id } from '@ed/core';
import { describe, expect, it } from 'vitest';
import type { WallAxis } from './plan';
import { detectRooms, roomAt } from './rooms';
import { wallOutlines } from './outline';
import { bbox } from './polygon';

let seq = 0;
const id = () => `W${String(seq++).padStart(3, '0')}` as Id;
const nodeIds = new Map<string, Id>();
const nid = (x: number, y: number) => {
  const k = `${x},${y}`;
  if (!nodeIds.has(k)) nodeIds.set(k, `N${k}` as Id);
  return nodeIds.get(k)!;
};
function wall(x1: number, y1: number, x2: number, y2: number, t = 200): WallAxis {
  return {
    id: id(),
    startNode: nid(x1, y1),
    endNode: nid(x2, y2),
    a: { x: x1, y: y1 },
    b: { x: x2, y: y2 },
    thicknessMm: t,
  };
}
function rect(x: number, y: number, w: number, h: number, t = 200): WallAxis[] {
  return [
    wall(x, y, x + w, y, t),
    wall(x + w, y, x + w, y + h, t),
    wall(x + w, y + h, x, y + h, t),
    wall(x, y + h, x, y, t),
  ];
}

describe('detekce místností', () => {
  it('obdélník po osách 4 × 3 m, stěny 200 mm → světlá plocha 3,8 × 2,8 m', () => {
    const { rooms, outlines } = detectRooms(rect(0, 0, 4000, 3000));
    expect(rooms).toHaveLength(1);
    expect(rooms[0]!.areaM2).toBeCloseTo(3.8 * 2.8, 6);
    expect(outlines).toHaveLength(1);
    expect(bbox(outlines[0]!)).toEqual({ minX: -100, minY: -100, maxX: 4100, maxY: 3100 });
  });

  it('nezávisí na směru kreslení stěn', () => {
    const ccw = [
      wall(0, 0, 0, 3000),
      wall(0, 3000, 4000, 3000),
      wall(4000, 3000, 4000, 0),
      wall(4000, 0, 0, 0),
    ];
    expect(detectRooms(ccw).rooms[0]!.areaM2).toBeCloseTo(3.8 * 2.8, 6);
  });

  it('příčka s T-styky rozdělí obdélník na dvě místnosti', () => {
    const walls = [...rect(0, 0, 6000, 3000, 300), wall(2000, 0, 2000, 3000, 125)];
    const { rooms } = detectRooms(walls);
    expect(rooms).toHaveLength(2);
    // světlé šířky: 2000 − 150 − 62,5 a 4000 − 62,5 − 150; výška 3000 − 300
    expect(rooms.map((r) => r.areaM2).sort((a, b) => a - b)).toEqual([
      expect.closeTo((1787.5 * 2700) / 1e6, 6),
      expect.closeTo((3787.5 * 2700) / 1e6, 6),
    ]);
    expect(roomAt(rooms, { x: 1000, y: 1000 })!.areaM2).toBeCloseTo((1787.5 * 2700) / 1e6, 6);
    expect(roomAt(rooms, { x: 9000, y: 1000 })).toBeUndefined();
  });

  it('příčka ukončená na líci obvodové stěny se napojí na její osu', () => {
    // osa příčky končí 150 mm od osy obvodové stěny (na jejím líci)
    const walls = [...rect(0, 0, 6000, 3000, 300), wall(2000, 150, 2000, 2850, 125)];
    expect(detectRooms(walls).rooms).toHaveLength(2);
  });

  it('oddělené části velkého půdorysu zachovají místní T-styky i jejich pořadí', () => {
    const makeSection = (i: number) => {
      const x = (i % 8) * 9500 - 20_000;
      const y = Math.floor(i / 8) * 6000 - 12_000;
      return [
        ...rect(x, y, 6000, 3000, 300),
        // Konce příčky leží na líci obvodové stěny, nikoli na její ose.
        wall(x + 2000, y + 150, x + 2000, y + 2850, 125),
      ];
    };
    const sections = Array.from({ length: 32 }, (_, i) => makeSection(i));
    const individual = sections.map((walls) => detectRooms(walls));
    const expectedRooms = individual
      .flatMap(({ rooms }) => rooms)
      .sort((a, b) => b.areaM2 - a.areaM2);
    const combined = detectRooms(sections.flat());
    expect(combined.rooms).toHaveLength(64);
    expect(combined.rooms).toEqual(expectedRooms);
    expect(combined.outlines).toEqual(individual.flatMap(({ outlines }) => outlines));
  });

  it('volně stojící stěna nic neuzavírá a plochu nemění', () => {
    const walls = [...rect(0, 0, 4000, 3000), wall(1000, 1000, 2000, 1000, 100)];
    const { rooms } = detectRooms(walls);
    expect(rooms).toHaveLength(1);
    expect(rooms[0]!.areaM2).toBeCloseTo(3.8 * 2.8, 6);
  });

  it('křížení stěn vytvoří čtyři místnosti', () => {
    const walls = [
      ...rect(0, 0, 4000, 4000, 100),
      wall(2000, 0, 2000, 4000, 100),
      wall(0, 2000, 4000, 2000, 100),
    ];
    const { rooms } = detectRooms(walls);
    expect(rooms).toHaveLength(4);
    rooms.forEach((r) => expect(r.areaM2).toBeCloseTo(1.9 * 1.9, 6));
  });

  it('stěna rozdělená uzlem ve stejném směru s jinou tloušťkou dá schod v líci', () => {
    const walls = [
      wall(0, 0, 2000, 0, 200),
      wall(2000, 0, 4000, 0, 400),
      wall(4000, 0, 4000, 3000, 200),
      wall(4000, 3000, 0, 3000, 200),
      wall(0, 3000, 0, 0, 200),
    ];
    const r = detectRooms(walls).rooms[0]!;
    expect(r.clearPolygon).toHaveLength(6);
    expect(r.areaM2).toBeCloseTo((3800 * 2800 - 1900 * 100) / 1e6, 6);
  });

  it('prázdný seznam stěn', () => {
    expect(detectRooms([])).toEqual({ rooms: [], outlines: [] });
  });
});

describe('obrysy stěn', () => {
  it('roh se napojí pokosem, volný konec je kolmý', () => {
    const [a, b] = [wall(0, 0, 4000, 0), wall(4000, 0, 4000, 3000)];
    const out = wallOutlines([a!, b!]);
    const oa = out.get(a!.id)!;
    // vnější roh (vlevo od a ve směru +x je y+100 … osa y míří dolů, levá strana je y < 0 v obrazu)
    expect(oa[0]).toEqual({ x: 0, y: 100 });
    expect(oa[3]).toEqual({ x: 0, y: -100 });
    const corners = [oa[1], oa[2]].map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).sort();
    expect(corners).toEqual(['3900,100', '4100,-100']);
  });

  it('velmi ostrý úhel nechá konec kolmý', () => {
    const [a, b] = [wall(0, 0, 4000, 0), wall(4000, 0, 0, 10)];
    const oa = wallOutlines([a!, b!]).get(a!.id)!;
    expect(Math.round(oa[1].x)).toBeLessThanOrEqual(4600);
  });
});

describe('výplň styků', () => {
  it('T-styk dá jeden polygon se šesti rohy, volné konce nic', async () => {
    const { wallJoints } = await import('./outline');
    const walls = [
      wall(0, 0, 2000, 0, 200),
      wall(2000, 0, 4000, 0, 200),
      wall(2000, 0, 2000, 2000, 200),
    ];
    const joints = wallJoints(walls, wallOutlines(walls));
    expect(joints).toHaveLength(1);
    expect(joints[0]).toHaveLength(6);
  });
});
