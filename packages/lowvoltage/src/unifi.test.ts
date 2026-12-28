import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type CommandContext,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import { needsPoe } from './cabling';
import { addRackDevice, createRack, updateRackDevice } from './rack-commands';
import { portIssues } from './rack-links';
import { unifiModels } from './unifi';

const model = (code: string) => unifiModels.find((m) => m.code === code)!;
const speeds = (code: string) => {
  const out: Record<string, number> = {};
  for (const x of model(code).portSettings) {
    const key = `${x.sfp ? 'SFP' : 'RJ45'} ${x.speedMbps}${x.poeW ? ` ${x.poeW} W` : ''}`;
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
};

describe('modely UniFi podle technických listů', () => {
  it('porty, rychlosti a výkon PoE', () => {
    expect(speeds('USW-Pro-Max-24-PoE')).toEqual({
      'RJ45 1000 32 W': 8,
      'RJ45 1000 60 W': 8,
      'RJ45 2500 60 W': 8,
      'SFP 10000': 2,
    });
    expect(speeds('USW-Pro-Aggregation')).toEqual({ 'SFP 10000': 28, 'SFP 25000': 4 });
    expect(speeds('UDM-Pro')).toEqual({ 'RJ45 1000': 9, 'SFP 10000': 2 });
    expect(model('USW-Pro-Max-24-PoE')).toMatchObject({
      depthMm: 325,
      powerW: 50,
      poeBudgetW: 400,
    });
    expect(model('UNVR-Pro')).toMatchObject({ kind: 'nvr', heightU: 2, driveBays: 7 });
  });

  it('kódy jsou jedinečné, porty číslované od 1 a SFP bez PoE', () => {
    expect(new Set(unifiModels.map((m) => m.code)).size).toBe(unifiModels.length);
    for (const m of unifiModels) {
      expect(m.portSettings.map((x) => x.port)).toEqual(
        Array.from({ length: m.ports }, (_, i) => i + 1),
      );
      expect(m.portSettings.some((x) => x.sfp && x.poe)).toBe(false);
      expect(m.datasheetUrl).toMatch(/^https:\/\/techspecs\.ui\.com\/unifi\/[a-z0-9/-]+$/);
    }
  });

  it('nové AP, kamery a přístup jsou v katalogu s PoE a rychlostí', () => {
    const item = (code: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code)!;
    for (const code of [
      'U7-Pro-Wall',
      'U7-Outdoor',
      'UVC-G6-Bullet',
      'UVC-G6-Turret',
      'UVC-G5-Pro',
    ])
      expect(needsPoe(item(code))).toBe(true);
    expect(item('UA-Hub-Door')).toMatchObject({ category: 'access', symbol: 'access' });
    // řídicí jednotka dveří chce PoE++, port PoE+ nestačí
    const [plus, plusPlus] = [1, 9].map((n) => model('USW-Pro-Max-24-PoE').portSettings[n - 1]!);
    expect(portIssues(item('UA-Hub-Door'), plus!).map((x) => x.code)).toEqual(['portPoeTooLow']);
    expect(portIssues(item('UA-Hub-Door'), plusPlus!)).toEqual([]);
  });

  it('disky jen do záznamníku a nejvýš podle počtu pozic', () => {
    const ids = createSeededIdGenerator(5);
    const user: CommandContext = { ids, actor: 'user' };
    let p: Project = createProject({ name: 'NVR' }, ids);
    const run = (c: Parameters<typeof execute>[1]) => (p = execute(p, c, user).state);
    run(addFloor({ name: '1.NP' }));
    const [dev, rackId, nvr, sw] = [ids.next(), ids.next(), ids.next(), ids.next()] as const;
    run(
      placeDevice({
        id: dev,
        floorId: p.floorOrder[0]!,
        catalogCode: 'GEN-DR',
        placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: 300,
      }),
    );
    run(createRack({ id: rackId, deviceId: dev, label: 'DR1', heightU: 12 }));
    run(addRackDevice({ id: nvr, rackId, kind: 'nvr', modelCode: 'UNVR' }));
    run(addRackDevice({ id: sw, rackId, kind: 'switch', modelCode: 'USW-Aggregation' }));
    expect(p.rackDevices[nvr]).toMatchObject({ label: 'NVR1', ports: 2 });
    const drives = { count: 4, capacityTb: 8 };
    run(updateRackDevice({ id: nvr, drives }));
    expect(p.rackDevices[nvr]!.drives).toEqual(drives);
    expect(() => run(updateRackDevice({ id: nvr, drives: { ...drives, count: 5 } }))).toThrow(/4/);
    expect(() => run(updateRackDevice({ id: sw, drives }))).toThrow(/záznamníku/);
    run(updateRackDevice({ id: nvr, drives: null }));
    expect(p.rackDevices[nvr]!.drives).toBeUndefined();
  });
});
