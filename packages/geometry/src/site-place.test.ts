import { readFileSync } from 'node:fs';
import type { Id } from '@ed/core';
import { expect, it } from 'vitest';
import { loadEdc } from '../../io/src/edc';
import { interiorPoint } from './interior';
import { resolveFloorRooms } from './resolve';
import { placeAt } from './site-place';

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
