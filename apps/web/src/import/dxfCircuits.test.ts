import { readFileSync } from 'node:fs';
import { addFloor, createProject, createSeededIdGenerator, execute } from '@ed/core';
import { addPanelDevice, createPanel, planCircuitLabels } from '@ed/electrical';
import { placeDevice } from '@ed/geometry';
import { dxfDrawing, dxfMmPerPt } from '@ed/import';
import { expect, it } from 'vitest';
import { drawingCircuits } from './dxfCircuits';

it('čísla obvodů z výkresu připojí prvky u značek, bez rozvaděče se nenabízejí', () => {
  const dxf = dxfDrawing(
    new Uint8Array(readFileSync(new URL('../../../../fixtures/dxf/elektro.dxf', import.meta.url))),
  );
  const mm = dxfMmPerPt(dxf, dxf.unit);
  const ids = createSeededIdGenerator(3);
  const ctx = { ids, actor: 'user' as const };
  let p = createProject({ name: 'O' }, ids);
  const run = (c: Parameters<typeof execute>[1]) => (p = execute(p, c, ctx).state);
  run(addFloor({ name: '1.NP' }));
  const floorId = p.floorOrder[0]!;
  const placement = { offsetMm: { x: 500, y: -200 }, rotationDeg: 0 };
  expect(drawingCircuits(p, floorId, dxf, mm, placement)).toBeNull();

  const place = (catalogCode: string, x: number, y: number) => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId,
        catalogCode,
        mounting: 'wall',
        heightMm: null,
        placement: { kind: 'free', x, y, rotationDeg: 0 },
      }),
    );
    return id;
  };
  const board = place('GEN-RZV', -9000, 0);
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: board, label: 'RP' }));
  run(addPanelDevice({ panelId, kind: 'breaker', label: 'FA1' } as never));
  const sockets = dxf.inserts
    .filter((i) => i.attributes['OBVOD'])
    .map((i) => place('GEN-ZAS-1', i.at.x * mm + 500, i.at.y * mm - 200));
  const payload = drawingCircuits(p, floorId, dxf, mm, placement)!;
  expect(payload.labels.map((l) => l.text)).toEqual(['RP/FA1.1', 'RP/FA1.2']);
  expect(planCircuitLabels(p, payload).connections.map((c) => c.deviceId)).toEqual(sockets);
});
