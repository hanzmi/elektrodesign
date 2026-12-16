import {
  type Command,
  type CommandContext,
  type Id,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { placeDevice, removeDevice } from '@ed/geometry';
import { busChain } from './routing/specs';
import { describe, expect, it } from 'vitest';
import {
  addControlLink,
  addPanelDevice,
  createPanel,
  removePanelDevice,
  updatePanel,
  updatePanelDevice,
} from './connection-commands';
import {
  addBusLine,
  parseGroupAddress,
  removeBusLine,
  removeBusMember,
  setBusLineOrder,
  setBusMember,
  setCircuitPhase,
  setDeviceInstallMode,
  setGroupAddress,
  setInstallMode,
  setRuleOverride,
  updateBusLine,
} from './wiring-commands';

function setup() {
  const ids = createSeededIdGenerator(9);
  const user: CommandContext = { ids, actor: 'user' };
  const auto: CommandContext = { ids, actor: 'automation' };
  let p: Project = createProject({ name: 'W' }, ids);
  const run = (cmd: Command, ctx = user) => (p = execute(p, cmd, ctx).state);
  run(addFloor({ name: '1.NP' }));
  const floorId = p.floorOrder[0]!;
  const place = (code: string) => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId,
        catalogCode: code,
        placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: null,
      }),
    );
    return id;
  };
  const rzv = place('GEN-RZV');
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: rzv, label: 'RP' }));
  const pd = (kind: 'breaker' | 'knxActuator' | 'rcd', label: string, extra = {}) => {
    const id = ids.next();
    run(addPanelDevice({ id, panelId, kind, label, ...extra }));
    return id;
  };
  return {
    get p() {
      return p;
    },
    run,
    user,
    auto,
    ids,
    floorId,
    panelId,
    place,
    pd,
  };
}

describe('nastavení projektu (M3b B1)', () => {
  it('režim projektu a přepis u prvku mění jen uživatel', () => {
    const s = setup();
    const z = s.place('GEN-ZAS-1');
    s.run(setInstallMode({ mode: 'hybrid' }));
    s.run(setDeviceInstallMode({ deviceId: z, mode: 'classic' }));
    expect(s.p.installMode).toBe('hybrid');
    expect(s.p.devices[z]!.installMode).toBe('classic');
    expect(() => s.run(setInstallMode({ mode: 'knx' }), s.auto)).toThrow(/jen uživatel/);
  });

  it('přepis parametru pravidla: nastaví, null zruší', () => {
    const s = setup();
    s.run(setRuleOverride({ ruleId: 'CIRCUIT.MAX_OUTLETS_SOCKET', key: 'maxOutlets', value: 8 }));
    expect(s.p.rulesOverrides).toEqual({ 'CIRCUIT.MAX_OUTLETS_SOCKET': { maxOutlets: 8 } });
    s.run(
      setRuleOverride({ ruleId: 'CIRCUIT.MAX_OUTLETS_SOCKET', key: 'maxOutlets', value: null }),
    );
    expect(s.p.rulesOverrides).toEqual({});
  });

  it('rozvaděč napájí vybraná podlaží; smazání podlaží ho z výběru vyřadí', () => {
    const s = setup();
    s.run(updatePanel({ id: s.panelId, floorIds: [s.floorId] }));
    expect(s.p.panels[s.panelId]!.floorIds).toEqual([s.floorId]);
    expect(() =>
      s.run(updatePanel({ id: s.panelId, floorIds: ['01KBM8Z00Z0000000000000009' as Id] })),
    ).toThrow(/Podlaží/);
  });
});

describe('fáze obvodu', () => {
  it('jen u jističe; uživatel ji zamkne jako ruční, automatika jako auto', () => {
    const s = setup();
    const fa = s.pd('breaker', 'FA01');
    const ak = s.pd('knxActuator', 'AK1', { channels: 4 });
    s.run(setCircuitPhase({ panelDeviceId: fa, phase: 'L2' }), s.auto);
    expect(Object.values(s.p.circuits)[0]).toMatchObject({ phase: 'L2', origin: 'auto' });
    s.run(setCircuitPhase({ panelDeviceId: fa, phase: 'L3' }));
    expect(Object.values(s.p.circuits)[0]).toMatchObject({ phase: 'L3', origin: 'manual' });
    expect(() => s.run(setCircuitPhase({ panelDeviceId: fa, phase: 'L1' }), s.auto)).toThrow(
      /ruční nebo zamčenou/,
    );
    expect(() => s.run(setCircuitPhase({ panelDeviceId: ak, phase: 'L1' }))).toThrow(/u jističe/);
    s.run(removePanelDevice({ id: fa }));
    expect(s.p.circuits).toEqual({});
  });

  it('ruční úprava navrženého přístroje ho převezme jako ruční', () => {
    const s = setup();
    const id = s.ids.next();
    s.run(addPanelDevice({ id, panelId: s.panelId, kind: 'breaker', label: 'FA02' }), s.auto);
    expect(s.p.panelDevices[id]!.origin).toBe('auto');
    s.run(updatePanelDevice({ id, ratedCurrentA: 16 }));
    expect(s.p.panelDevices[id]!.origin).toBe('manual');
  });
});

describe('KNX linie a účastníci', () => {
  it('adresa linie 0–15 a jedinečná; účastník s jedinečnou fyzickou adresou', () => {
    const s = setup();
    const t = s.place('GEN-KNX-TL2');
    const ak = s.pd('knxActuator', 'AK1', { channels: 4 });
    const fa = s.pd('breaker', 'FA01');
    const l1 = s.ids.next();
    s.run(addBusLine({ id: l1, area: 1, line: 1, panelId: s.panelId }));
    expect(() => s.run(addBusLine({ area: 1, line: 1 }))).toThrow(/už existuje/);
    expect(() => s.run(addBusLine({ area: 16, line: 1 }))).toThrow(/0–15/);
    s.run(
      setBusMember({ member: { kind: 'panelDevice', panelDeviceId: ak }, lineId: l1, index: 1 }),
    );
    s.run(setBusMember({ member: { kind: 'device', deviceId: t }, lineId: l1, index: 2 }));
    expect(() =>
      s.run(setBusMember({ member: { kind: 'device', deviceId: t }, lineId: l1, index: 1 })),
    ).toThrow(/obsazená/);
    expect(() =>
      s.run(
        setBusMember({ member: { kind: 'panelDevice', panelDeviceId: fa }, lineId: l1, index: 3 }),
      ),
    ).toThrow(/KNX přístroj/);
    s.run(updateBusLine({ id: l1, supplyMa: 640 }));
    expect(s.p.busLines[l1]!.supplyMa).toBe(640);
    // smazání prvku a aktoru účastníky uklidí; smazání linie zbytek
    s.run(removeDevice({ id: t }));
    expect(Object.values(s.p.busMembers)).toHaveLength(1);
    s.run(removeBusLine({ id: l1 }));
    expect(s.p.busMembers).toEqual({});
  });
});

describe('ruční pořadí řetězu linie (M4b, Q27)', () => {
  it('pořadí zadá jen uživatel, jen z účastníků linie; null vrátí automatiku', () => {
    const s = setup();
    const line = 'L' as Id;
    s.run(addBusLine({ id: line, area: 1, line: 1 }));
    expect(s.p.busLines[line]!.order).toBeNull();
    const [a, b, c] = [s.place('GEN-ZAS-1'), s.place('GEN-ZAS-1'), s.place('GEN-ZAS-1')];
    [a, b, c].forEach((d, i) =>
      s.run(setBusMember({ lineId: line, member: { kind: 'device', deviceId: d }, index: i + 1 })),
    );
    s.run(setBusLineOrder({ lineId: line, order: [c, a, b] }));
    expect(s.p.busLines[line]!.order).toEqual([c, a, b]);
    expect(busChain(s.p, null, [a, b, c], s.p.busLines[line]!.order)).toEqual([c, a, b]);
    expect(() => s.run(setBusLineOrder({ lineId: line, order: [a] }), s.auto)).toThrow(
      /jen uživatel/,
    );
    expect(() => s.run(setBusLineOrder({ lineId: line, order: [a, a] }))).toThrow(/dvakrát/);
    const stranger = s.place('GEN-ZAS-1');
    expect(() => s.run(setBusLineOrder({ lineId: line, order: [stranger] }))).toThrow(
      /není účastníkem/,
    );
    expect(() => s.run(setBusLineOrder({ lineId: 'x' as Id, order: null }))).toThrow(/neexistuje/);
    s.run(setBusLineOrder({ lineId: line, order: null }));
    expect(s.p.busLines[line]!.order).toBeNull();
  });

  it('smazaný prvek nebo odebraný účastník z pořadí zmizí; chybějící se připojí na konec', () => {
    const s = setup();
    const line = 'L' as Id;
    s.run(addBusLine({ id: line, area: 1, line: 1 }));
    const [a, b, c] = [s.place('GEN-ZAS-1'), s.place('GEN-ZAS-1'), s.place('GEN-ZAS-1')];
    const mid = (d: Id) =>
      Object.values(s.p.busMembers).find(
        (m) => m.member.kind === 'device' && m.member.deviceId === d,
      )!.id;
    [a, b, c].forEach((d, i) =>
      s.run(setBusMember({ lineId: line, member: { kind: 'device', deviceId: d }, index: i + 1 })),
    );
    s.run(setBusLineOrder({ lineId: line, order: [c, b, a] }));
    s.run(removeDevice({ id: b }));
    expect(s.p.busLines[line]!.order).toEqual([c, a]);
    s.run(removeBusMember({ id: mid(a) }));
    expect(s.p.busLines[line]!.order).toEqual([c]);
    // účastník mimo ruční pořadí jde za něj
    const d = s.place('GEN-ZAS-1');
    expect(busChain(s.p, null, [c, d], [c])).toEqual([c, d]);
    expect(busChain(s.p, null, [c, d], [d])).toEqual([d, c]);
  });
});

describe('skupinové adresy', () => {
  it('tvar H/S/P s rozsahy, jedinečná adresa, sdílená cílem a funkcí', () => {
    expect(parseGroupAddress('1/0/1')).toEqual([1, 0, 1]);
    expect(parseGroupAddress('32/0/1')).toBeNull();
    expect(parseGroupAddress('1/8/1')).toBeNull();
    expect(parseGroupAddress('1.0.1')).toBeNull();
    const s = setup();
    const t = s.place('GEN-KNX-TL2');
    const ak = s.pd('knxActuator', 'AK1', { channels: 2 });
    const target = { kind: 'channel' as const, panelDeviceId: ak, channel: 1 };
    s.run(addControlLink({ controllerId: t, target, function: 'switch' }));
    s.run(setGroupAddress({ target, function: 'switch', address: '1/0/1', name: 'A' }));
    s.run(setGroupAddress({ target, function: 'switch', address: '1/0/5' }));
    expect(Object.values(s.p.groupAddresses)).toHaveLength(1);
    expect(Object.values(s.p.groupAddresses)[0]).toMatchObject({ address: '1/0/5', name: 'A' });
    expect(() =>
      s.run(
        setGroupAddress({
          target: { ...target, channel: 2 },
          function: 'switch',
          address: '1/0/5',
        }),
      ),
    ).toThrow(/jiné funkci/);
    expect(() => s.run(setGroupAddress({ target, function: 'dim', address: 'x' }))).toThrow(
      /H\/S\/P/,
    );
    s.run(removePanelDevice({ id: ak }));
    expect(s.p.groupAddresses).toEqual({});
  });
});
