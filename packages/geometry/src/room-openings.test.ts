import { expect, it } from 'vitest';
import type { Id, Project } from '@ed/core';
import { roomOpenings } from './room-openings';
import { resolveFloorRooms } from './resolve';

const F = 'F' as Id;
/** Dvě místnosti 4 × 3 m a 2 × 3 m (osy), obvod 200 mm, příčka 100 mm v x = 4000. */
function project(openings: Record<string, object>): Project {
  const nodes = {
    a: [0, 0],
    b: [4000, 0],
    c: [6000, 0],
    d: [6000, 3000],
    e: [4000, 3000],
    f: [0, 3000],
  };
  const walls = ['ab', 'bc', 'cd', 'de', 'ef', 'fa', 'be'];
  return {
    wallNodes: Object.fromEntries(
      Object.entries(nodes).map(([id, [x, y]]) => [id, { id, floorId: F, x, y }]),
    ),
    walls: Object.fromEntries(
      walls.map((id) => [
        id,
        { id, floorId: F, startNode: id[0], endNode: id[1], thicknessMm: id === 'be' ? 100 : 200 },
      ]),
    ),
    rooms: {
      L: { id: 'L', floorId: F, boundary: { kind: 'auto', seed: { x: 1000, y: 1000 } } },
      R: { id: 'R', floorId: F, boundary: { kind: 'auto', seed: { x: 5000, y: 1000 } } },
    },
    openings: Object.fromEntries(
      Object.entries(openings).map(([id, o]) => [id, { id, swing: null, ...o }]),
    ),
  } as unknown as Project;
}
function at(p: Project, room: string) {
  const { polygon } = resolveFloorRooms(p, F).rooms.find((r) => r.id === room)!;
  return roomOpenings(p, F, polygon!);
}

it('dveře v příčce vidí obě místnosti na svém líci, křídlo jen ta, do které se otevírají', () => {
  const door = (side: string) =>
    project({
      o: {
        wallId: 'be',
        kind: 'door',
        offsetMm: 1500,
        widthMm: 1000,
        doorSize: { widthMm: 800, heightMm: 1970 },
        swing: { hinge: 'start', side },
      },
    });
  const p = door('right'); // příčka jde dolů, vpravo od ní je místnost L
  const [left] = at(p, 'L');
  expect(left!.a.x).toBeCloseTo(3950);
  expect(left!.b.x).toBeCloseTo(3950);
  expect([left!.a.y, left!.b.y].sort()).toEqual([1000, 2000]);
  expect(left!.leaves).toHaveLength(1);
  const leaf = left!.leaves[0]!;
  expect(leaf.hinge).toEqual({ x: 3950, y: 1100 });
  expect(leaf.open).toEqual({ x: 3150, y: 1100 });
  expect(leaf.closed).toEqual({ x: 3950, y: 1900 });
  const [right] = at(p, 'R');
  expect(right!.a.x).toBeCloseTo(4050);
  expect(right!.leaves).toEqual([]);
  expect(at(door('left'), 'L')[0]!.leaves).toEqual([]);
  expect(at(door('left'), 'R')[0]!.leaves).toHaveLength(1);
});

it('okno patří jen místnosti u své stěny, francouzské dveře mají dvě křídla', () => {
  const p = project({
    w: { wallId: 'ab', kind: 'window', offsetMm: 2000, widthMm: 1200 },
    f: {
      wallId: 'ef',
      kind: 'frenchDoor',
      offsetMm: 2000,
      widthMm: 1600,
      swing: { hinge: 'start', side: 'right' },
    },
  });
  expect(at(p, 'R')).toEqual([]);
  const all = at(p, 'L');
  expect(all.map((o) => o.id).sort()).toEqual(['f', 'w']);
  const w = all.find((o) => o.id === 'w')!;
  expect(w).toMatchObject({ kind: 'window', leaves: [] });
  expect(Math.abs(w.a.x - w.b.x)).toBeCloseTo(1200);
  expect(all.find((o) => o.id === 'f')!.leaves).toHaveLength(2);
});

it('otvor ořízne na obrys místnosti a ruční obrys v ose stěny najde také', () => {
  const p = project({ w: { wallId: 'ab', kind: 'window', offsetMm: 400, widthMm: 800 } });
  const [w] = at(p, 'L');
  expect(Math.min(w!.a.x, w!.b.x)).toBeCloseTo(100);
  const axis = [
    { x: 0, y: 0 },
    { x: 4000, y: 0 },
    { x: 4000, y: 3000 },
    { x: 0, y: 3000 },
  ];
  expect(roomOpenings(p, F, axis)).toHaveLength(1);
});
