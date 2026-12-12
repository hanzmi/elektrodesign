import { type CatalogItem, DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  AutomationGuardError,
  type Command,
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { moveAssembly, createAssembly, placeDevice, splitAssembly } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import { assemblyGroups, bridgeCategory, syncAssemblyBridges } from './assembly-bridges';
import {
  addPanelDevice,
  bridgeAssembly,
  connectDevice,
  createPanel,
  disconnectDevice,
} from './connection-commands';
import { circuitDevices, traceToPanel } from './connections';
import { cableSpecs } from './routing';

const byCode = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const itemOf = (code: string): CatalogItem | null => byCode.get(code) ?? null;

function setup() {
  const ids = createSeededIdGenerator(919);
  const user: CommandContext = { ids, actor: 'user' };
  const auto: CommandContext = { ids, actor: 'automation' };
  let p: Project = createProject({ name: 'R' }, ids);
  const run = (cmd: Command, ctx = user) => (p = execute(p, cmd, ctx).state);
  run(addFloor({ name: '1.NP' }));
  const floorId = p.floorOrder[0]!;
  const place = (code: string, x: number): Id => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId,
        catalogCode: code,
        placement: { kind: 'free', x, y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: 300,
      }),
    );
    return id;
  };
  const rzv = place('GEN-RZV', 5000);
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: rzv, label: 'RP' }));
  const fa1 = ids.next();
  run(addPanelDevice({ id: fa1, panelId, kind: 'breaker', label: 'FA1' }));
  const fa2 = ids.next();
  run(addPanelDevice({ id: fa2, panelId, kind: 'breaker', label: 'FA2' }));
  // rámeček: zásuvka, zásuvka s USB, spínač (spínač patří jinému obvodu)
  const z1 = place('GEN-ZAS-1', 1000);
  const z2 = place('GEN-ZAS-USB', 1070);
  const sp = place('GEN-SP-1', 1140);
  const asmId = ids.next();
  run(
    createAssembly({ id: asmId, deviceIds: [z1, z2, sp], orientation: 'horizontal', pitchMm: 71 }),
  );
  return {
    get p() {
      return p;
    },
    run,
    auto,
    z1,
    z2,
    sp,
    fa1,
    fa2,
    asmId,
    place,
    toFa: (pd: Id) => ({ kind: 'panelDevice' as const, panelDeviceId: pd, channel: 1 }),
  };
}

describe('zásuvky sloučené v rámečku se připojují jednou', () => {
  it('skupina: zásuvky stejného druhu, vedoucí první; spínač zůstává samostatně', () => {
    const s = setup();
    expect(itemOf('GEN-ZAS-USB')!.category).toBe('socket');
    expect(assemblyGroups(s.p, itemOf)).toEqual([
      { assemblyId: s.asmId, leadId: s.z1, memberIds: [s.z2], missing: [s.z2] },
    ]);
  });

  it('propojení: člen na vedoucího, vedoucí převezme připojení člena; jeden kabel', () => {
    const s = setup();
    s.run(connectDevice({ deviceId: s.z2, to: s.toFa(s.fa1) }));
    // vedoucí je ten, kdo je připojený ven
    const [g] = assemblyGroups(s.p, itemOf);
    expect(g).toMatchObject({ leadId: s.z2, memberIds: [s.z1] });
    s.run(bridgeAssembly({ leadId: s.z1, memberIds: [s.z2] }));
    expect(traceToPanel(s.p, s.z1).terminal).toEqual({ panelDeviceId: s.fa1, channel: 1 });
    expect(traceToPanel(s.p, s.z2).terminal).toEqual({ panelDeviceId: s.fa1, channel: 1 });
    expect(circuitDevices(s.p, { panelDeviceId: s.fa1, channel: 1 }).sort()).toEqual(
      [s.z1, s.z2].sort(),
    );
    const power = cableSpecs(s.p, itemOf).filter((c) => c.kind === 'power');
    expect(power.map((c) => c.deviceId)).toEqual([s.z1]);
    expect(assemblyGroups(s.p, itemOf)[0]!.missing).toEqual([]);
  });

  it('připojení člena se přesměruje na vedoucího – rámeček se připojuje jen jednou', () => {
    const s = setup();
    s.run(bridgeAssembly({ leadId: s.z1, memberIds: [s.z2] }));
    s.run(connectDevice({ deviceId: s.z2, to: s.toFa(s.fa2) }));
    expect(Object.values(s.p.connections).find((c) => c.deviceId === s.z1)!.to).toEqual(
      s.toFa(s.fa2),
    );
    expect(Object.values(s.p.connections).find((c) => c.deviceId === s.z2)!.to).toEqual({
      kind: 'device',
      deviceId: s.z1,
    });
    // spínač v témže rámečku se připojuje samostatně
    s.run(connectDevice({ deviceId: s.sp, to: s.toFa(s.fa1) }));
    expect(traceToPanel(s.p, s.sp).terminal!.panelDeviceId).toBe(s.fa1);
    // odpojení člena zruší propojku (samostatné připojení je pak možné)
    s.run(disconnectDevice({ deviceId: s.z2 }));
    s.run(connectDevice({ deviceId: s.z2, to: s.toFa(s.fa1) }));
    expect(traceToPanel(s.p, s.z2).terminal!.panelDeviceId).toBe(s.fa1);
  });

  it('jen členové stejného rámečku; automatika ruční připojení nepřepíše', () => {
    const s = setup();
    const other = s.place('GEN-ZAS-1', 3000);
    expect(() => s.run(bridgeAssembly({ leadId: s.z1, memberIds: [other] }))).toThrow();
    s.run(connectDevice({ deviceId: s.z2, to: s.toFa(s.fa1) }));
    expect(() => s.run(bridgeAssembly({ leadId: s.z1, memberIds: [s.z2] }), s.auto)).toThrow(
      AutomationGuardError,
    );
  });

  it('po rozdělení rámečku zůstane propojka jako běžné připojení za prvek (s kabelem)', () => {
    const s = setup();
    s.run(connectDevice({ deviceId: s.z1, to: s.toFa(s.fa1) }));
    s.run(bridgeAssembly({ leadId: s.z1, memberIds: [s.z2] }));
    s.run(splitAssembly({ id: s.asmId }));
    expect(traceToPanel(s.p, s.z2).terminal!.panelDeviceId).toBe(s.fa1);
    expect(
      cableSpecs(s.p, itemOf)
        .filter((c) => c.kind === 'power')
        .map((c) => c.deviceId)
        .sort(),
    ).toEqual([s.z1, s.z2].sort());
  });

  it('syncAssemblyBridges po sloučení propojí zásuvky rámečku podle druhů z katalogu', () => {
    const s = setup();
    s.run(connectDevice({ deviceId: s.z2, to: s.toFa(s.fa1) }));
    const categories = Object.fromEntries(
      Object.values(s.p.devices).map((d) => [d.id, bridgeCategory(itemOf(d.catalogCode))]),
    );
    s.run(syncAssemblyBridges({ deviceId: s.sp, categories }));
    expect(Object.values(s.p.connections).find((c) => c.deviceId === s.z1)!.to).toEqual({
      kind: 'device',
      deviceId: s.z2,
    });
    expect(Object.values(s.p.connections).some((c) => c.deviceId === s.sp)).toBe(false);
    expect(assemblyGroups(s.p, itemOf)[0]!.missing).toEqual([]);
  });
});

it('posun rámečku zachová pořadí členů a zapojení obou okruhů', () => {
  const s = setup();
  s.run(connectDevice({ deviceId: s.z1, to: s.toFa(s.fa1) }));
  s.run(bridgeAssembly({ leadId: s.z1, memberIds: [s.z2] }));
  s.run(connectDevice({ deviceId: s.sp, to: s.toFa(s.fa2) }));
  s.run(
    moveAssembly({ id: s.asmId, placement: { kind: 'free', x: 2000, y: 500, rotationDeg: 0 } }),
  );
  expect(s.p.assemblies[s.asmId]?.members).toEqual([s.z1, s.z2, s.sp]);
  for (const id of [s.z1, s.z2, s.sp])
    expect(traceToPanel(s.p, id).terminal).toEqual({
      panelDeviceId: id === s.sp ? s.fa2 : s.fa1,
      channel: 1,
    });
});
