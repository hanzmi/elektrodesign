import { DEFAULT_CATALOG_CZ, type CatalogItem } from '@ed/catalog';
import {
  ACTUATOR_CHANNEL_TYPES,
  NO_OUTPUT_KINDS,
  type PanelDeviceKind,
  type ActuatorChannelType,
  AutomationGuardError,
  type Command,
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  applyPatches,
  createProject,
  createSeededIdGenerator,
  execute,
  removeFloor,
} from '@ed/core';
import { placeDevice, removeDevice } from '@ed/geometry';
import { billOfMaterials } from './bom';
import { describe, expect, it } from 'vitest';
import { addBusLine, setBusMember } from './wiring-commands';
import {
  addControlLink,
  addPanelDevice,
  connectDevice,
  createPanel,
  disconnectDevice,
  disconnectAll,
  disconnectPanelDevice,
  panelDeviceConnections,
  removePanel,
  removePanelDevice,
  replacePanelDevice,
  setConnectionLocked,
  updatePanel,
  updatePanelDevice,
  wouldCreateCycle,
} from './connection-commands';
import {
  channelName,
  circuitDevices,
  circuitLabels,
  channelFunction,
  connectToDeviceRule,
  connectToPanelDeviceRule,
  linkStatus,
  occupancy,
  outputPairRule,
  outputUsage,
  panelOccupancy,
  panelTree,
  terminalLabel,
  traceToPanel,
} from './connections';
import { cableSpecs } from './routing/specs';
import { planConnectBehind } from './switch-wiring';

const item = (code: string): CatalogItem => DEFAULT_CATALOG_CZ.items.find((i) => i.code === code)!;

function setup() {
  const ids = createSeededIdGenerator(77);
  const user: CommandContext = { ids, actor: 'user' };
  const auto: CommandContext = { ids, actor: 'automation' };
  let p: Project = createProject({ name: 'T' }, ids);
  p = execute(p, addFloor({ name: '1.NP' }), user).state;
  const floorId = p.floorOrder[0]!;
  const run = (cmd: Command, ctx = user) => (p = execute(p, cmd, ctx).state);
  const place = (code: string, x = 0): Id => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId,
        catalogCode: code,
        placement: { kind: 'free', x, y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: null,
      }),
    );
    return id;
  };
  const rzv = place('GEN-RZV');
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: rzv, label: 'RP' }));
  const pd = (label: string, kind: PanelDeviceKind, extra = {}) => {
    const id = ids.next();
    run(addPanelDevice({ id, panelId, kind, label, ...extra }));
    return id;
  };
  const codes = new Map<Id, string>();
  const placeC = (code: string, x = 0) => {
    const id = place(code, x);
    codes.set(id, code);
    return id;
  };
  const categoryOf = (id: Id) => {
    const c = codes.get(id);
    return c ? item(c).category : null;
  };
  return {
    get p() {
      return p;
    },
    run,
    ids,
    user,
    auto,
    rzv,
    panelId,
    pd,
    place: placeC,
    categoryOf,
    floorId,
  };
}

describe('rozvaděč a přístroje', () => {
  it('vytvoří rozvaděč nad prvkem a odmítne druhý nad stejným prvkem', () => {
    const s = setup();
    expect(s.p.panels[s.panelId]).toMatchObject({ label: 'RP', deviceId: s.rzv, origin: 'manual' });
    expect(() => s.run(createPanel({ deviceId: s.rzv, label: 'RG' }))).toThrow(/už je rozvaděčem/);
  });

  it('přístroj má hodnoty null, dokud je uživatel nezadá (nic se nevymýšlí)', () => {
    const s = setup();
    const fa = s.pd('FA20', 'breaker');
    expect(s.p.panelDevices[fa]).toMatchObject({
      label: 'FA20',
      kind: 'breaker',
      characteristic: null,
      ratedCurrentA: null,
      poles: null,
    });
    s.run(updatePanelDevice({ id: fa, characteristic: 'B', ratedCurrentA: 16, poles: 1 }));
    expect(s.p.panelDevices[fa]).toMatchObject({ characteristic: 'B', ratedCurrentA: 16 });
    expect(() => s.run(updatePanelDevice({ id: fa, ratedCurrentA: -1 }))).toThrow(/kladné/);
  });

  it('jistič pod chráničem; odkaz na nechránič se odmítne', () => {
    const s = setup();
    const fi = s.pd('FI02', 'rcd', { residualMa: 30, rcdType: 'A' });
    const fa = s.pd('FA20', 'breaker', { rcdId: fi });
    const fb = s.pd('FA21', 'breaker');
    expect(s.p.panelDevices[fa]!.rcdId).toBe(fi);
    expect(() => s.run(updatePanelDevice({ id: fb, rcdId: fa }))).toThrow(/není proudový chránič/);
    const tree = panelTree(s.p, s.panelId);
    expect(tree[0]!.rcd!.id).toBe(fi);
    expect(tree[0]!.devices.map((d) => d.id)).toEqual([fa]);
    expect(tree[1]!.devices.map((d) => d.id)).toEqual([fb]);
  });

  it('nadřazený rozvaděč: cyklus napájení se odmítne', () => {
    const s = setup();
    const rg = s.place('GEN-RZV', 2000);
    const rgId = createSeededIdGenerator(5).next();
    s.run(createPanel({ id: rgId, deviceId: rg, label: 'RG', fedFrom: s.panelId }));
    expect(() => s.run(updatePanel({ id: s.panelId, fedFrom: rgId }))).toThrow(/sám ze sebe/);
  });
});

describe('připojení prvků (Připojit k)', () => {
  it('zásuvka na jistič: cesta, stav, štítek RP/FA20.1', () => {
    const s = setup();
    const fa = s.pd('FA20', 'breaker');
    const z = s.place('GEN-ZAS-1');
    expect(linkStatus(s.p, z)).toBe('none');
    s.run(
      connectDevice({ deviceId: z, to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 } }),
    );
    expect(traceToPanel(s.p, z)).toEqual({
      path: [z],
      terminal: { panelDeviceId: fa, channel: 1 },
      cycle: false,
    });
    expect(linkStatus(s.p, z)).toBe('connected');
    expect(circuitLabels(s.p, s.categoryOf).get(z)).toBe('RP/FA20.1');
    expect(Object.values(s.p.connections)[0]).toMatchObject({ origin: 'manual', locked: false });
  });

  it('průběžný obvod: zásuvky v řetězu se číslují od rozvaděče', () => {
    const s = setup();
    const fa = s.pd('FA20', 'breaker');
    const [a, b, c] = [s.place('GEN-ZAS-1'), s.place('GEN-ZAS-2'), s.place('GEN-ZAS-1')];
    s.run(
      connectDevice({ deviceId: a, to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 } }),
    );
    s.run(connectDevice({ deviceId: b, to: { kind: 'device', deviceId: a } }));
    s.run(connectDevice({ deviceId: c, to: { kind: 'device', deviceId: b } }));
    expect(traceToPanel(s.p, c).path).toEqual([c, b, a]);
    expect(circuitDevices(s.p, { panelDeviceId: fa, channel: 1 })).toEqual([a, b, c]);
    const labels = circuitLabels(s.p, s.categoryOf);
    expect([labels.get(a), labels.get(b), labels.get(c)]).toEqual([
      'RP/FA20.1',
      'RP/FA20.2',
      'RP/FA20.3',
    ]);
  });

  it('nedokončený řetěz je „open“ a nemá štítek', () => {
    const s = setup();
    const [a, b] = [s.place('GEN-ZAS-1'), s.place('GEN-ZAS-1')];
    s.run(connectDevice({ deviceId: b, to: { kind: 'device', deviceId: a } }));
    expect(linkStatus(s.p, b)).toBe('open');
    expect(circuitLabels(s.p, s.categoryOf).has(b)).toBe(false);
  });

  it('cyklus se odmítne', () => {
    const s = setup();
    const [a, b] = [s.place('GEN-ZAS-1'), s.place('GEN-ZAS-1')];
    s.run(connectDevice({ deviceId: b, to: { kind: 'device', deviceId: a } }));
    expect(wouldCreateCycle(s.p, a, { kind: 'device', deviceId: b })).toBe(true);
    expect(() =>
      s.run(connectDevice({ deviceId: a, to: { kind: 'device', deviceId: b } })),
    ).toThrow(/smyčku/);
    expect(() =>
      s.run(connectDevice({ deviceId: a, to: { kind: 'device', deviceId: a } })),
    ).toThrow(/sám na sebe/);
  });

  it('hromadné odpojení zachová zamčenou větev včetně přívodu', () => {
    const s = setup();
    const fa = s.pd('FA20', 'breaker');
    const [a, b, c] = [s.place('GEN-ZAS-1'), s.place('GEN-ZAS-1'), s.place('GEN-ZAS-1')] as const;
    s.run(
      connectDevice({ deviceId: a, to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 } }),
    );
    for (const deviceId of [b, c])
      s.run(connectDevice({ deviceId, to: { kind: 'device', deviceId: a } }));
    s.run(setConnectionLocked({ deviceId: b, locked: true }));
    s.run(disconnectAll({}));
    expect(
      Object.values(s.p.connections)
        .map((x) => x.deviceId)
        .sort(),
    ).toEqual([a, b].sort());
    s.run(setConnectionLocked({ deviceId: b, locked: false }));
    s.run(disconnectAll({}));
    expect(s.p.connections).toEqual({});
    expect(s.p.devices[c]).toBeDefined();
  });

  it('odpojení všech prvků z aktoru nechá ostatní přístroje, řetězy, tlačítka i zamčené větve', () => {
    const s = setup();
    const ak = s.pd('AK1', 'knxActuator', { channelType: 'switch', channels: 4 });
    const other = s.pd('AK2', 'knxActuator', { channelType: 'switch', channels: 4 });
    const [a, b, c, x, key] = [1, 2, 3, 4, 5].map(() => s.place('GEN-ZAS-1')) as [
      Id,
      Id,
      Id,
      Id,
      Id,
    ];
    const to = (deviceId: Id, panelDeviceId: Id, channel: number) =>
      s.run(connectDevice({ deviceId, to: { kind: 'panelDevice', panelDeviceId, channel } }));
    to(a, ak, 1);
    s.run(connectDevice({ deviceId: b, to: { kind: 'device', deviceId: a } }));
    to(c, ak, 2);
    to(x, other, 1);
    s.run(
      addControlLink({
        controllerId: key,
        target: { kind: 'channel', panelDeviceId: ak, channel: 1 },
        function: 'switch',
      }),
    );
    const off = disconnectPanelDevice({ panelDeviceId: ak });
    const connected = () => Object.values(s.p.connections).map((k) => k.deviceId);
    expect(() => execute(s.p, off, s.auto)).toThrow(/potvrzení uživatele/);

    // zámek na konci řetězu chrání i jeho přívod z aktoru
    s.run(setConnectionLocked({ deviceId: b, locked: true }));
    expect(panelDeviceConnections(s.p, ak).removable.map((k) => k.deviceId)).toEqual([c]);
    const before = s.p;
    const step = execute(s.p, off, s.user);
    s.run(off);
    expect(connected().sort()).toEqual([a, b, x].sort());
    expect(() => s.run(off)).toThrow(/chrání zámek/);
    expect(applyPatches(step.state, step.inversePatches)).toEqual(before);

    s.run(setConnectionLocked({ deviceId: b, locked: false }));
    s.run(off);
    expect(connected().sort()).toEqual([b, x].sort());
    expect(Object.values(s.p.controlLinks)).toHaveLength(1);
    expect(s.p.panelDevices[ak]).toBeDefined();
    expect(() => s.run(off)).toThrow(/není nic připojené/);
  });

  it('přepojení nahradí jediné připojení prvku; odpojení ho smaže', () => {
    const s = setup();
    const fa = s.pd('FA20', 'breaker');
    const fb = s.pd('FA21', 'breaker');
    const z = s.place('GEN-ZAS-1');
    s.run(
      connectDevice({ deviceId: z, to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 } }),
    );
    s.run(
      connectDevice({ deviceId: z, to: { kind: 'panelDevice', panelDeviceId: fb, channel: 1 } }),
    );
    expect(Object.values(s.p.connections)).toHaveLength(1);
    expect(circuitLabels(s.p, s.categoryOf).get(z)).toBe('RP/FA21.1');
    s.run(disconnectDevice({ deviceId: z }));
    expect(s.p.connections).toEqual({});
  });

  it('chránič nemá vývod, jistič má jen vývod 1, aktor kanály 1…n', () => {
    const s = setup();
    const fi = s.pd('FI02', 'rcd');
    const fa = s.pd('FA20', 'breaker');
    const ak = s.pd('AK1', 'knxActuator', { channelType: 'switch', channels: 4 });
    const z = s.place('GEN-ZAS-1');
    const to = (panelDeviceId: Id, channel: number) =>
      connectDevice({ deviceId: z, to: { kind: 'panelDevice', panelDeviceId, channel } });
    expect(() => s.run(to(fi, 1))).toThrow(/Chránič nemá vývod/);
    expect(() => s.run(to(fa, 2))).toThrow(/nemá vývod 2/);
    expect(() => s.run(to(ak, 5))).toThrow(/nemá kanál 5/);
    s.run(to(ak, 3));
    expect(circuitLabels(s.p, s.categoryOf).get(z)).toBe('RP/AK1.C.1');
    expect(occupancy(s.p, ak)).toEqual({ used: 1, total: 4 });
    expect(() => s.run(updatePanelDevice({ id: ak, channels: 2 }))).toThrow(/obsazený/);
  });

  it('rozvaděč se nepřipojuje a nelze na něj připojit prvek přímo', () => {
    const s = setup();
    const z = s.place('GEN-ZAS-1');
    expect(() =>
      s.run(connectDevice({ deviceId: s.rzv, to: { kind: 'device', deviceId: z } })),
    ).toThrow(/Rozvaděč se nepřipojuje/);
    expect(() =>
      s.run(connectDevice({ deviceId: z, to: { kind: 'device', deviceId: s.rzv } })),
    ).toThrow(/přes jeho přístroj/);
  });

  it('klasické světlo: jistič → spínač → svítidla s písmeny (44.4.A)', () => {
    const s = setup();
    const fa = s.pd('FA44', 'breaker');
    const z = s.place('GEN-ZAS-1');
    const sp = s.place('GEN-SP-1');
    const [l1, l2] = [s.place('GEN-SV-STROP'), s.place('GEN-SV-STROP')];
    s.run(
      connectDevice({ deviceId: z, to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 } }),
    );
    s.run(connectDevice({ deviceId: sp, to: { kind: 'device', deviceId: z } }));
    s.run(connectDevice({ deviceId: l1, to: { kind: 'device', deviceId: sp } }));
    s.run(connectDevice({ deviceId: l2, to: { kind: 'device', deviceId: l1 } }));
    s.run(
      addControlLink({
        controllerId: sp,
        target: { kind: 'device', deviceId: l1 },
        function: 'switch',
      }),
    );
    const labels = circuitLabels(s.p, s.categoryOf);
    expect(labels.get(sp)).toBe('RP/FA44.2');
    expect(labels.get(l1)).toBe('RP/FA44.2.A');
    expect(labels.get(l2)).toBe('RP/FA44.2.B');
    expect(() =>
      s.run(
        addControlLink({
          controllerId: sp,
          target: { kind: 'device', deviceId: l1 },
          function: 'switch',
        }),
      ),
    ).toThrow(/už existuje/);
  });

  it('KNX: tlačítko ovládá kanál aktoru, LED pásek visí na kanálu LED stmívače', () => {
    const s = setup();
    const ak = s.pd('AK3', 'knxActuator', { channelType: 'ledCv', channels: 4 });
    const led = s.place('GEN-SV-LED');
    const tl = s.place('GEN-KNX-TL2');
    s.run(
      connectDevice({ deviceId: led, to: { kind: 'panelDevice', panelDeviceId: ak, channel: 2 } }),
    );
    s.run(
      addControlLink({
        controllerId: tl,
        target: { kind: 'channel', panelDeviceId: ak, channel: 2 },
        function: 'dim',
      }),
    );
    const u = outputUsage(s.p, ak)[1]!;
    expect(u).toMatchObject({
      channel: 2,
      name: 'B',
      direct: [led],
      devices: [led],
      controllers: [tl],
    });
    expect(panelOccupancy(s.p, s.panelId)).toEqual({ used: 1, total: 4 });
  });
});

describe('úklid a undo', () => {
  it('smazání prvku uprostřed řetězu přepojí následující na předchozí bod; undo vrátí vše', () => {
    const s = setup();
    const fa = s.pd('FA20', 'breaker');
    const [a, b, c] = [s.place('GEN-ZAS-1'), s.place('GEN-ZAS-1'), s.place('GEN-ZAS-1')];
    s.run(
      connectDevice({ deviceId: a, to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 } }),
    );
    s.run(connectDevice({ deviceId: b, to: { kind: 'device', deviceId: a } }));
    s.run(connectDevice({ deviceId: c, to: { kind: 'device', deviceId: b } }));
    const before = s.p;
    const r = execute(s.p, removeDevice({ id: b }), s.user);
    expect(traceToPanel(r.state, c).path).toEqual([c, a]);
    expect(applyPatches(r.state, r.inversePatches)).toEqual(before);
    // smazání prvního: další visí přímo na jističi
    const r2 = execute(s.p, removeDevice({ id: a }), s.user);
    expect(traceToPanel(r2.state, b).terminal).toEqual({ panelDeviceId: fa, channel: 1 });
  });

  it('smazání prvku smaže jeho ovládací vazby; smazání rozvaděče smaže přístroje a připojení', () => {
    const s = setup();
    const fa = s.pd('FA20', 'breaker');
    const sp = s.place('GEN-SP-1');
    const l = s.place('GEN-SV-STROP');
    s.run(
      connectDevice({ deviceId: sp, to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 } }),
    );
    s.run(
      addControlLink({
        controllerId: sp,
        target: { kind: 'device', deviceId: l },
        function: 'switch',
      }),
    );
    s.run(removeDevice({ id: l }));
    expect(s.p.controlLinks).toEqual({});
    s.run(removeDevice({ id: s.rzv }));
    expect(s.p.panels).toEqual({});
    expect(s.p.panelDevices).toEqual({});
    expect(s.p.connections).toEqual({});
  });

  it('odebrání přístroje odpojí jeho prvky a zruší odkazy na chránič', () => {
    const s = setup();
    const fi = s.pd('FI02', 'rcd');
    const fa = s.pd('FA20', 'breaker', { rcdId: fi });
    const z = s.place('GEN-ZAS-1');
    s.run(
      connectDevice({ deviceId: z, to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 } }),
    );
    s.run(removePanelDevice({ id: fi }));
    expect(s.p.panelDevices[fa]!.rcdId).toBeNull();
    s.run(removePanelDevice({ id: fa }));
    expect(s.p.connections).toEqual({});
    s.run(removePanel({ id: s.panelId }));
    expect(s.p.panels).toEqual({});
  });

  it('smazání podlaží uklidí rozvaděče a připojení', () => {
    const s = setup();
    const fa = s.pd('FA20', 'breaker');
    const z = s.place('GEN-ZAS-1');
    s.run(
      connectDevice({ deviceId: z, to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 } }),
    );
    s.run(removeFloor({ id: s.floorId }));
    expect([s.p.panels, s.p.panelDevices, s.p.connections]).toEqual([{}, {}, {}]);
  });

  it('výměna přístroje zachová připojení, když se vejdou; jinak odmítne', () => {
    const s = setup();
    const ak = s.pd('AK1', 'knxActuator', { channelType: 'switch', channels: 8 });
    const z = s.place('GEN-ZAS-1');
    s.run(
      connectDevice({ deviceId: z, to: { kind: 'panelDevice', panelDeviceId: ak, channel: 5 } }),
    );
    expect(() => s.run(replacePanelDevice({ id: ak, kind: 'breaker' }))).toThrow(/dost vývodů/);
    s.run(replacePanelDevice({ id: ak, kind: 'knxActuator', channels: 6 }));
    expect(linkStatus(s.p, z)).toBe('connected');
  });

  it('aktor s připojeným prvkem nejde vyměnit za binární vstup, volný ano', () => {
    const s = setup();
    const ak = s.pd('AK1', 'knxActuator', { channelType: 'switch', channels: 4 });
    const z = s.place('GEN-ZAS-1');
    s.run(
      connectDevice({ deviceId: z, to: { kind: 'panelDevice', panelDeviceId: ak, channel: 1 } }),
    );
    const replace = replacePanelDevice({ id: ak, kind: 'knxBinaryInput' });
    expect(() => s.run(replace)).toThrow(/dost vývodů/);
    s.run(disconnectDevice({ deviceId: z }));
    s.run(replace);
    expect(s.p.panelDevices[ak]).toMatchObject({
      kind: 'knxBinaryInput',
      channelType: null,
      channels: 4,
    });
    // zpět na aktor rovnou s druhem kanálů
    s.run(replacePanelDevice({ id: ak, kind: 'knxActuator', channelType: 'blind' }));
    expect(s.p.panelDevices[ak]).toMatchObject({ channelType: 'blind', channels: 4 });
  });
});

describe('ochrana ručních připojení (CLAUDE.md)', () => {
  it('automatika nepřepíše ruční ani zamčené připojení', () => {
    const s = setup();
    const fa = s.pd('FA20', 'breaker');
    const fb = s.pd('FA21', 'breaker');
    const z = s.place('GEN-ZAS-1');
    s.run(
      connectDevice({ deviceId: z, to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 } }),
    );
    const move = connectDevice({
      deviceId: z,
      to: { kind: 'panelDevice', panelDeviceId: fb, channel: 1 },
    });
    expect(() => execute(s.p, move, s.auto)).toThrow(AutomationGuardError);
    expect(() => execute(s.p, disconnectDevice({ deviceId: z }), s.auto)).toThrow(
      AutomationGuardError,
    );
    // automatické připojení automatika měnit smí, dokud ho uživatel nezamkne
    const y = s.place('GEN-ZAS-1');
    s.run(
      connectDevice({ deviceId: y, to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 } }),
      s.auto,
    );
    expect(Object.values(s.p.connections).find((c) => c.deviceId === y)!.origin).toBe('auto');
    s.run(
      connectDevice({ deviceId: y, to: { kind: 'panelDevice', panelDeviceId: fb, channel: 1 } }),
      s.auto,
    );
    s.run(setConnectionLocked({ deviceId: y, locked: true }));
    expect(() =>
      execute(
        s.p,
        connectDevice({ deviceId: y, to: { kind: 'panelDevice', panelDeviceId: fa, channel: 1 } }),
        s.auto,
      ),
    ).toThrow(AutomationGuardError);
  });
});

describe('pravidla vhodnosti cíle', () => {
  const fa = { kind: 'breaker' as const, channelType: null };
  const act = (channelType: ActuatorChannelType) => ({
    kind: 'knxActuator' as const,
    channelType,
  });

  it.each([
    ['GEN-ZAS-1', fa, true],
    ['GEN-ZAS-1', { kind: 'rcd' as const, channelType: null }, false],
    ['GEN-ZAS-1', { kind: 'knxBinaryInput' as const, channelType: null }, false],
    ['GEN-ZAS-1', act('switch'), true],
    ['GEN-ZAS-1', act('dimmer'), false],
    ['GEN-SV-LED', act('ledCv'), true],
    ['GEN-SV-STROP', act('dimmer'), true],
    ['GEN-SV-STROP', act('blind'), false],
    ['GEN-ZAL-MOTOR', act('blind'), true],
    ['GEN-ZAL-MOTOR', act('switch'), false],
    ['GEN-ZAL-MOTOR', act('universal'), true],
    ['GEN-ZAL-MOTOR', act('blindDc'), true],
    ['GEN-ZAS-1', act('switchCurrent'), true],
    ['GEN-ZAS-1', act('heating'), false],
    ['GEN-SV-STROP', act('dim110'), true],
    ['GEN-SV-STROP', act('fanCoil'), false],
    ['GEN-VYVOD', act('heating'), true],
    ['GEN-VYVOD', act('fanCoil'), true],
    ['GEN-VYVOD', act('analog'), true],
    ['GEN-VYVOD', act('blind'), false],
    ['GEN-KNX-TL2', fa, false],
    ['GEN-RZV', fa, false],
  ])('%s na %o → %s', (code, pd, ok) => {
    expect(connectToPanelDeviceRule(item(code), pd).ok).toBe(ok);
  });

  it('funkce vazby podle druhu kanálu', () => {
    const of = (f: string) => ACTUATOR_CHANNEL_TYPES.filter((c) => channelFunction(c) === f);
    expect(of('blind')).toEqual(['blind', 'blindDc']);
    expect(of('dim')).toEqual(['dimmer', 'dim110', 'ledCv', 'ledCc', 'dali']);
    expect(channelFunction(null)).toBe('switch');
  });

  it('za prvek jen silový prvek za silový', () => {
    expect(connectToDeviceRule(item('GEN-ZAS-1'), item('GEN-ZAS-2')).ok).toBe(true);
    expect(connectToDeviceRule(item('GEN-SV-STROP'), item('GEN-SP-1')).ok).toBe(true);
    expect(connectToDeviceRule(item('GEN-ZAS-1'), item('GEN-KNX-TL2'))).toEqual({
      ok: false,
      reason: 'targetNotPowered',
    });
  });

  it('kanály se jmenují A, B, … Z, AA', () => {
    expect([1, 2, 26, 27].map(channelName)).toEqual(['A', 'B', 'Z', 'AA']);
  });
});

describe('soupis přístrojů rozvaděče', () => {
  it('seskupí přístroje se stejnými parametry a uvede označení', () => {
    const s = setup();
    const fi = s.pd('FI01', 'rcd', { residualMa: 30, rcdType: 'A', poles: 4, ratedCurrentA: 40 });
    s.pd('FA02', 'breaker', { characteristic: 'B', ratedCurrentA: 16, poles: 1, rcdId: fi });
    s.pd('FA01', 'breaker', { characteristic: 'B', ratedCurrentA: 16, poles: 1, rcdId: fi });
    s.pd('FA03', 'breaker', { characteristic: 'B', ratedCurrentA: 10, poles: 1 });
    s.pd('AK1', 'knxActuator', { channelType: 'switch', channels: 8 });
    const rows = billOfMaterials(s.p, DEFAULT_CATALOG_CZ).panelDevices;
    const panelId = Object.values(s.p.panels)[0]!.deviceId;
    expect(
      billOfMaterials(s.p, DEFAULT_CATALOG_CZ, undefined, undefined, new Set([panelId]))
        .panelDevices,
    ).toEqual(rows);
    expect(
      billOfMaterials(s.p, DEFAULT_CATALOG_CZ, undefined, undefined, new Set()).panelDevices,
    ).toEqual([]);
    expect(rows.map((r) => [r.kind, r.ratedCurrentA, r.labels, r.count])).toEqual([
      ['rcd', 40, ['RP/FI01'], 1],
      ['breaker', 10, ['RP/FA03'], 1],
      ['breaker', 16, ['RP/FA01', 'RP/FA02'], 2],
      ['knxActuator', null, ['RP/AK1'], 1],
    ]);
  });
});

describe('žaluzie na univerzálním aktoru zabere dvojici výstupů', () => {
  const build = (channels: number | null) => {
    const s = setup();
    const ak = s.pd('AK1', 'knxActuator', { channelType: 'universal', channels });
    const { categoryOf } = s;
    const put = (code: string, channel: number) => {
      const id = s.place(code);
      s.run(
        connectDevice({ deviceId: id, to: { kind: 'panelDevice', panelDeviceId: ak, channel } }),
      );
      return id;
    };
    const rule = (code: string, channel: number) =>
      outputPairRule(s.p, s.place(code), { panelDeviceId: ak, channel }, categoryOf);
    return { s, ak, categoryOf, put, rule };
  };

  it('obsazenost počítá oba výstupy, ať je žaluzie zapsaná na A nebo B', () => {
    const { s, ak, categoryOf, put } = build(8);
    put('GEN-ZAL-MOTOR', 1);
    put('GEN-ZAL-MOTOR', 4);
    put('GEN-ZAS-1', 5);
    expect(occupancy(s.p, ak, categoryOf)).toEqual({ used: 5, total: 8 });
    expect(panelOccupancy(s.p, s.panelId, categoryOf)).toEqual({ used: 5, total: 8 });
    expect(outputUsage(s.p, ak, categoryOf).map((u) => u.pair)).toEqual([
      2,
      1,
      4,
      3,
      null,
      null,
      null,
      null,
    ]);
    // žaluziový aktor má na kanál oba směry, dvojice se netýká
    s.run(updatePanelDevice({ id: ak, channelType: 'blind' }));
    expect(occupancy(s.p, ak, categoryOf).used).toBe(3);
  });

  it('pravidlo: oba výstupy volné, souběh žaluzií projde, chybějící výstup ne', () => {
    const { put, rule } = build(5);
    const taken = { ok: false, reason: 'pairTaken' };
    put('GEN-ZAL-MOTOR', 1);
    put('GEN-ZAS-1', 3);
    expect(rule('GEN-ZAL-MOTOR', 1)).toEqual({ ok: true });
    expect(rule('GEN-ZAL-MOTOR', 2)).toEqual(taken);
    expect(rule('GEN-ZAS-1', 2)).toEqual(taken);
    expect(rule('GEN-ZAL-MOTOR', 4)).toEqual(taken);
    expect(rule('GEN-ZAS-1', 4)).toEqual({ ok: true });
    expect(rule('GEN-ZAL-MOTOR', 5)).toEqual({ ok: false, reason: 'pairMissing' });
    expect(rule('GEN-ZAS-1', 5)).toEqual({ ok: true });
    expect(build(null).rule('GEN-ZAL-MOTOR', 1)).toEqual({ ok: true });
  });
});

describe('kontakty na binárním vstupu', () => {
  const build = (channels: number | null = 4) => {
    const s = setup();
    const bi = s.pd('BI1', 'knxBinaryInput', { channels });
    const to = (channel: number) => ({ kind: 'panelDevice', panelDeviceId: bi, channel }) as const;
    return { s, bi, to };
  };

  it('okenní kontakt se připojí na vstup a vstup je obsazený', () => {
    const { s, bi, to } = build();
    const k = s.place('GEN-OKNO-KONTAKT');
    s.run(connectDevice({ deviceId: k, to: to(3) }));
    expect(linkStatus(s.p, k)).toBe('connected');
    expect(terminalLabel(s.p, { panelDeviceId: bi, channel: 3 })).toBe('RP/BI1.3');
    expect(occupancy(s.p, bi)).toEqual({ used: 1, total: 4 });
    expect(outputUsage(s.p, bi).map((u) => u.name)).toEqual(['1', '2', '3', '4']);
    expect(circuitLabels(s.p, () => null).get(k)).toBe('RP/BI1.3.1');
  });

  it('neexistující vstup a vstup bez zadaného počtu odmítne', () => {
    const a = build(2);
    const k = a.s.place('GEN-OKNO-KONTAKT');
    expect(() => a.s.run(connectDevice({ deviceId: k, to: a.to(3) }))).toThrow(/nemá vývod 3/);
    const b = build(null);
    const k2 = b.s.place('GEN-OKNO-KONTAKT');
    expect(() => b.s.run(connectDevice({ deviceId: k2, to: b.to(1) }))).toThrow(/počet vstupů/);
  });

  it('obsazené vstupy nejde odebrat ani přístroj vyměnit za aktor; ovládat vstup nejde', () => {
    const { s, bi, to } = build();
    const k = s.place('GEN-OKNO-KONTAKT');
    s.run(connectDevice({ deviceId: k, to: to(3) }));
    expect(() => s.run(updatePanelDevice({ id: bi, channels: 2 }))).toThrow(/obsazený/);
    expect(() => s.run(updatePanelDevice({ id: bi, channels: null }))).toThrow(/počet vstupů/);
    expect(() => s.run(replacePanelDevice({ id: bi, kind: 'knxActuator' }))).toThrow(/dost vývodů/);
    expect(() =>
      s.run(
        addControlLink({
          controllerId: k,
          target: { kind: 'channel', panelDeviceId: bi, channel: 1 },
          function: 'switch',
        }),
      ),
    ).toThrow(/nemá vývod/);
  });

  it('kontakt jde jen na vstup, spotřebič na vstup ne', () => {
    const bi = { kind: 'knxBinaryInput' as const, channelType: null };
    const fa = { kind: 'breaker' as const, channelType: null };
    for (const code of ['GEN-OKNO-KONTAKT', 'GEN-EZS-MK', 'GEN-ZVONEK-TL']) {
      expect(connectToPanelDeviceRule(item(code), bi)).toEqual({ ok: true });
      expect(connectToPanelDeviceRule(item(code), fa)).toEqual({ ok: false, reason: 'inputOnly' });
    }
    expect(connectToPanelDeviceRule(item('GEN-ZAS-1'), bi).ok).toBe(false);
    expect(connectToDeviceRule(item('GEN-OKNO-KONTAKT'), item('GEN-ZAS-1')).ok).toBe(false);
    expect(connectToDeviceRule(item('GEN-OKNO-KONTAKT'), item('GEN-KNX-HLAV')).ok).toBe(false);
    expect(connectToDeviceRule(item('GEN-ZAS-1'), item('GEN-KNX-BI4')).ok).toBe(false);
  });

  it('šestivstupové rozhraní KNX přijme šest kontaktů a odmítne sedmý', () => {
    const s = setup();
    const mod = s.place('GEN-KNX-BI6');
    for (let i = 0; i < 6; i++) {
      const id = s.place('GEN-OKNO-KONTAKT');
      const plan = planConnectBehind(s.p, item, id, mod);
      if (!plan.ok) throw new Error(plan.reason);
      plan.commands.forEach((c) => s.run(c));
    }
    const extra = s.place('GEN-OKNO-KONTAKT');
    expect(planConnectBehind(s.p, item, extra, mod)).toEqual({ ok: false, reason: 'inputsFull' });
  });

  it('modul v krabici vezme jen tolik kontaktů, kolik má vstupů; kabel je signální', () => {
    const s = setup();
    const mod = s.place('GEN-KNX-BI2');
    const ks = [1, 2, 3].map(() => s.place('GEN-OKNO-KONTAKT'));
    for (const k of ks.slice(0, 2)) {
      const plan = planConnectBehind(s.p, item, k, mod);
      if (!plan.ok) throw new Error(plan.reason);
      plan.commands.forEach((c) => s.run(c));
    }
    expect(planConnectBehind(s.p, item, ks[2]!, mod)).toEqual({ ok: false, reason: 'inputsFull' });
    const itemOfDevice = (id: Id) => item(s.p.devices[id]!.catalogCode);
    expect(linkStatus(s.p, ks[0]!, itemOfDevice)).toBe('connected');
    // další kontakt jde zapojit za první
    expect(planConnectBehind(s.p, item, ks[2]!, ks[0]!).ok).toBe(true);
    const specs = cableSpecs(s.p, item);
    expect(specs.map((c) => [c.kind, c.defaultType])).toEqual([
      ['signal', 'EIB-YStY 2×2×0,8 Eca (4 kV)'],
      ['signal', 'EIB-YStY 2×2×0,8 Eca (4 kV)'],
    ]);
  });
});

describe('systémové přístroje KNX a přístroje bez vývodu', () => {
  it('IP rozhraní, binární vstup a brána jdou na sběrnici, spojka a jistič ne', () => {
    const s = setup();
    const lineId = s.ids.next();
    s.run(addBusLine({ id: lineId, area: 1, line: 1, panelId: s.panelId }));
    const put = (label: string, kind: PanelDeviceKind, index: number) => {
      const id = s.ids.next();
      s.run(addPanelDevice({ id, panelId: s.panelId, kind, label }));
      return () =>
        s.run(setBusMember({ member: { kind: 'panelDevice', panelDeviceId: id }, lineId, index }));
    };
    put('IP01', 'knxIp', 1)();
    put('BI01', 'knxBinaryInput', 2)();
    put('GW01', 'knxGateway', 3)();
    expect(Object.values(s.p.busMembers)).toHaveLength(3);
    expect(put('LK01', 'knxCoupler', 4)).toThrow(/KNX přístroj/);
    expect(put('FA01', 'breaker', 5)).toThrow(/KNX přístroj/);
  });

  it('na brány, AFDD a další přístroje bez vývodu prvek připojit nejde', () => {
    for (const kind of NO_OUTPUT_KINDS)
      expect(connectToPanelDeviceRule(item('GEN-ZAS-1'), { kind, channelType: null })).toEqual({
        ok: false,
        reason: 'noOutput',
      });
  });
});
