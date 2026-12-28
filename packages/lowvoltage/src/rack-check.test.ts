import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import { rackCheck } from './rack-check';
import { addRackDevice, createRack, updateRack, updateRackDevice } from './rack-commands';

const itemOf = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code) ?? null;

function setup() {
  const ids = createSeededIdGenerator(100);
  const user: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'RACK' }, ids);
  const run = (c: Parameters<typeof execute>[1]) => (p = execute(p, c, user).state);
  run(addFloor({ name: '1.NP' }));
  const deviceId = ids.next();
  run(
    placeDevice({
      id: deviceId,
      floorId: p.floorOrder[0]!,
      catalogCode: 'GEN-DR',
      placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
      mounting: 'wall',
      heightMm: 300,
    }),
  );
  const rackId = ids.next();
  run(createRack({ id: rackId, deviceId, label: 'DR1', heightU: 18 }));
  const add = (f: Omit<Parameters<typeof addRackDevice>[0], 'rackId'>): Id => {
    const id = ids.next();
    run(addRackDevice({ ...f, id, rackId }));
    return id;
  };
  return { run, add, rackId, check: () => rackCheck(p, rackId, itemOf) };
}

describe('kontrola racku', () => {
  it('prázdný rack bez údajů nic netvrdí', () => {
    const { check } = setup();
    expect(check()).toMatchObject({
      depth: { status: 'unknown', needMm: 0, haveMm: null },
      heat: { status: 'unknown', heatW: 0, maxW: null },
      ups: null,
      needsShelf: [],
    });
  });

  it('hloubka: mez vyhoví, překročení platí i s chybějícím údajem', () => {
    const { run, add, rackId, check } = setup();
    add({ kind: 'router', modelCode: 'UDM-Pro' });
    run(updateRack({ id: rackId, depthMm: 285.6 }));
    expect(check().depth).toMatchObject({ status: 'ok', needMm: 285.6 });
    const pp = add({ kind: 'patchPanel', ports: 24 });
    expect(check().depth.status).toBe('unknown');
    expect(check().depth.missing).toHaveLength(1);
    run(updateRack({ id: rackId, depthMm: 285 }));
    expect(check().depth.status).toBe('over');
    // ručně zadaná hloubka doplní chybějící údaj
    run(updateRackDevice({ id: pp, depthMm: 100 }));
    expect(check().depth.missing).toEqual([]);
  });

  it('teplo: součet příkonů proti limitu skříně, pasivní prvky se nepočítají', () => {
    const { run, add, rackId, check } = setup();
    add({ kind: 'router', modelCode: 'UDM-Pro' }); // 33 W
    add({ kind: 'switch', modelCode: 'USW-Pro-Max-24-PoE' }); // 50 W
    add({ kind: 'patchPanel', ports: 24 });
    run(updateRack({ id: rackId, maxHeatW: 83 }));
    expect(check().heat).toMatchObject({ status: 'ok', heatW: 83, missing: [] });
    run(updateRack({ id: rackId, maxHeatW: 82 }));
    expect(check().heat.status).toBe('over');
    for (const bad of [0, -5, NaN])
      expect(() => run(updateRack({ id: rackId, maxHeatW: bad }))).toThrow('kladné');
    run(updateRack({ id: rackId, maxHeatW: null }));
    expect(check().heat.status).toBe('unknown');
  });

  it('UPS: doba zálohy je jen z bodů výrobce', () => {
    const { run, add, check } = setup();
    add({ kind: 'ups', modelCode: 'UPS-2U' });
    const nvr = add({ kind: 'nvr', modelCode: 'UNVR' }); // 100 W
    expect(check().ups).toMatchObject({
      status: 'ok',
      loadW: 100,
      maxW: 1000,
      runtime: { loadW: 500, minutes: 8 },
    });
    run(updateRackDevice({ id: nvr, powerW: 500 }));
    expect(check().ups!.runtime).toEqual({ loadW: 500, minutes: 8 });
    run(updateRackDevice({ id: nvr, powerW: 501 }));
    expect(check().ups!.runtime).toEqual({ loadW: 1000, minutes: 2.3 });
    run(updateRackDevice({ id: nvr, powerW: 1001 }));
    expect(check().ups).toMatchObject({ status: 'over', runtime: null });
  });

  it('UPS s neznámou zátěží nebo bez údajů dobu zálohy neuvede', () => {
    const { add, check } = setup();
    add({ kind: 'ups', modelCode: 'UPS-2U' });
    add({ kind: 'router', ports: 4 });
    expect(check().ups).toMatchObject({ status: 'unknown', runtime: null });
    expect(check().ups!.missing).toHaveLength(1);
    // dvě UPS: rozdělení zátěže není známé
    const two = setup();
    two.add({ kind: 'ups', modelCode: 'UPS-2U' });
    two.add({ kind: 'ups', modelCode: 'UPS-2U' });
    expect(two.check().ups).toMatchObject({ status: 'unknown', maxW: null, runtime: null });
  });

  it('stolní přístroj potřebuje polici', () => {
    const { add, check } = setup();
    add({ kind: 'router', modelCode: 'UCG-Ultra' });
    expect(check().needsShelf).toHaveLength(1);
    add({ kind: 'shelf' });
    expect(check().needsShelf).toEqual([]);
  });
});
