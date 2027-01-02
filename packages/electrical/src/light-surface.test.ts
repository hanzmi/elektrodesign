import { addFloor, createProject, createSeededIdGenerator, execute } from '@ed/core';
import { addRoom, addWalls, visualScene } from '@ed/geometry';
import { expect, test } from 'vitest';
import { lightModel } from './light-room';
import { roomLightModel } from './light-scene';
import { litSurface } from './light-surface';
import { resolveFloorRooms } from '@ed/geometry';

test('plochy místnosti dostanou stejnou osvětlenost jako výpočet v bodě podlahy', () => {
  const ctx = { ids: createSeededIdGenerator(5), actor: 'user' } as const;
  let p = createProject({ name: 'S' }, ctx.ids);
  p = execute(p, addFloor({ name: '1' }), ctx).state;
  const floorId = p.floorOrder[0]!;
  const points = [
    { x: 0, y: 0 },
    { x: 4000, y: 0 },
    { x: 4000, y: 3000 },
    { x: 0, y: 3000 },
  ];
  p = execute(
    p,
    addWalls({ floorId, points, closed: true, thicknessMm: 200, type: 'exterior' }),
    ctx,
  ).state;
  p = execute(
    p,
    addRoom({ floorId, boundary: { kind: 'auto', seed: { x: 2000, y: 1500 } } }),
    ctx,
  ).state;
  const room = Object.values(p.rooms)[0]!;
  const lit = litSurface(p, visualScene(p), room.id)!;
  expect(new Set(lit.parts.map((x) => x.key.split(':')[0]))).toEqual(
    new Set(['face', 'floor', 'ceiling']),
  );
  // čtyři líce, podlaha a strop: 2 × (3,8 + 2,8) × výška + 2 × 3,8 × 2,8
  let area = 0;
  for (let i = 0; i < lit.positions.length; i += 9) {
    const [a, b, c] = [0, 3, 6].map((k) => lit.positions.slice(i + k, i + k + 3));
    const e = a!.map((v, k) => b![k]! - v);
    const f = a!.map((v, k) => c![k]! - v);
    area +=
      Math.hypot(
        e[1]! * f[2]! - e[2]! * f[1]!,
        e[2]! * f[0]! - e[0]! * f[2]!,
        e[0]! * f[1]! - e[1]! * f[0]!,
      ) / 2e6;
  }
  const wallH = p.walls[Object.keys(p.walls)[0] as never]!.heightMm / 1000;
  expect(area).toBeGreaterThan(2 * 3.8 * 2.8 + 2 * 6.6 * (room.clearHeightMm / 1000) - 0.5);
  expect(area).toBeLessThan(2 * 3.8 * 2.8 + 2 * 6.6 * wallH + 0.5);
  const poly = resolveFloorRooms(p, floorId).rooms[0]!.polygon!;
  const model = lightModel(roomLightModel(p, room.id, poly));
  const a = { x: 2000, y: 1500 };
  const lamp = { a, b: a, z: room.clearHeightMm, flux: 1000, beam: 120 };
  const [lux] = model.total([lamp], lit.points);
  const i = lit.points.findIndex((q) => q.n[2] === 1 && Math.hypot(q.x - 2000, q.y - 1500) < 200);
  const at = { ...lit.points[i]! };
  expect(lux![i]).toBeCloseTo(model.direct(lamp, [at])[0]! + model.indirect(lamp, [at])[0]!, 9);
  expect(Math.min(...lux!)).toBeGreaterThan(0);
});
