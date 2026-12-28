import { readFileSync } from 'node:fs';
import { type Id, addFloor, createProject, createSeededIdGenerator, execute } from '@ed/core';
import { expect, it } from 'vitest';
import { loadEdc } from '../../io/src/edc';
import { addRoom, addWalls } from './commands';
import { placeDevice } from './device-commands';
import { resolveDevice } from './devices';
import { interiorPoint } from './interior';
import { resolveFloorRooms } from './resolve';
import { deviceRoomIds, placeAt } from './site-place';
import type { Vec2 } from './vec2';

const p = loadEdc(
  new Uint8Array(readFileSync(new URL('../../../fixtures/m4/reference.edc', import.meta.url))),
).project;

it('bod uvnitř určí místnost, bod u líce i stěnu, daleko nic', () => {
  let checked = 0;
  for (const floorId of p.floorOrder)
    for (const room of resolveFloorRooms(p, floorId).rooms) {
      if (!room.polygon) continue;
      const inside = interiorPoint(room.polygon)!;
      expect(placeAt(p, floorId, inside, 0)).toMatchObject({ roomId: room.id, floorId });
      checked++;
    }
  expect(checked).toBeGreaterThan(0);
  for (const w of Object.values(p.walls)) {
    const a = p.wallNodes[w.startNode]!;
    const b = p.wallNodes[w.endNode]!;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    expect(placeAt(p, w.floorId, mid).wallId).toBe(w.id);
  }
  expect(placeAt(p, p.floorOrder[0]!, { x: 1e6, y: 1e6 })).toMatchObject({
    roomId: null,
    wallId: null,
  });
  expect(placeAt(p, 'x' as Id, { x: 0, y: 0 }).wallId).toBeNull();
});

it('prvek na společné stěně patří do místnosti na své straně', () => {
  const ids = createSeededIdGenerator(5);
  let q = createProject({ name: 'T' }, ids);
  const run = (c: Parameters<typeof execute>[1]) =>
    (q = execute(q, c, { ids, actor: 'user' }).state);
  run(addFloor({ name: '1.NP', clearHeightMm: 2600 }));
  const floorId = q.floorOrder[0]!;
  const wall = (points: Vec2[], closed: boolean) =>
    run(addWalls({ floorId, points, closed, thicknessMm: 200, type: 'partition' }));
  const at = (x: number, y: number) => ({ x, y });
  wall([at(0, 0), at(6000, 0), at(6000, 3000), at(0, 3000)], true);
  wall([at(2000, 0), at(2000, 3000)], false);
  const middle = Object.values(q.walls).find((w) =>
    [w.startNode, w.endNode].every((n) => q.wallNodes[n]!.x === 2000),
  )!;
  for (const x of [1000, 4000])
    run(addRoom({ floorId, boundary: { kind: 'auto', seed: at(x, 1500) } }));
  for (const side of ['left', 'right'] as const)
    run(
      placeDevice({
        floorId,
        catalogCode: 'GEN-ZAS-1',
        mounting: 'wall',
        placement: { kind: 'wall', wallId: middle.id, offsetMm: 1500, side },
        heightMm: 300,
      }),
    );
  const devices = Object.keys(q.devices) as Id[];
  const rooms = deviceRoomIds(q, devices);
  for (const id of devices) {
    const { x } = resolveDevice(q, q.devices[id]!)!.pose;
    const room = q.rooms[rooms.get(id)!]!;
    expect(room.boundary).toMatchObject({ seed: { x: x < 2000 ? 1000 : 4000 } });
  }
  expect(new Set(rooms.values()).size).toBe(2);
  expect(deviceRoomIds(q, ['x' as Id]).size).toBe(0);
});
