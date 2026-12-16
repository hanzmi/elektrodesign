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
import { placeDevice } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import {
  addPanelDevice,
  connectDevice,
  createPanel,
  disconnectDevice,
  setConnectionLocked,
  updatePanel,
  updatePanelDevice,
} from './connection-commands';
import { nextPanelDeviceLabel, nextPanelLabel } from './labels';
import {
  addBusLine,
  removeBusLine,
  removeBusMember,
  removeGroupAddress,
  setBusMember,
  setCircuitPhase,
  setDeviceInstallMode,
  setGroupAddress,
  setRuleOverride,
  updateBusLine,
} from './wiring-commands';

/** Chybové stavy příkazů: neplatný vstup se odmítne a model zůstane beze změny. */
function setup() {
  const ids = createSeededIdGenerator(77);
  const user: CommandContext = { ids, actor: 'user' };
  const auto: CommandContext = { ids, actor: 'automation' };
  let p: Project = createProject({ name: 'E' }, ids);
  const run = (cmd: Command, ctx = user) => (p = execute(p, cmd, ctx).state);
  const fails = (cmd: Command, msg: RegExp, ctx = user) => {
    const before = p;
    expect(() => execute(p, cmd, ctx)).toThrow(msg);
    expect(p).toBe(before);
  };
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
    fails,
    auto,
    place,
    pd,
    rzv,
    panelId,
    floorId,
  };
}

const missing = 'nope' as Id;

describe('chybové stavy příkazů rozvaděče a připojení', () => {
  it('rozvaděč', () => {
    const s = setup();
    s.fails(createPanel({ deviceId: missing, label: 'X' }), /neexistuje/);
    s.fails(createPanel({ deviceId: s.rzv, label: 'X' }), /už je rozvaděčem/);
    s.fails(
      createPanel({ id: s.panelId, deviceId: s.place('GEN-RZV'), label: 'X' }),
      /už existuje/,
    );
    s.fails(updatePanel({ id: missing, label: 'X' }), /neexistuje/);
    s.fails(updatePanel({ id: s.panelId, floorIds: [missing] }), /Podlaží neexistuje/);
    s.fails(updatePanel({ id: s.panelId, fedFrom: s.panelId }), /sám ze sebe/);
    const p2 = s.p.floorOrder[0]!;
    s.run(updatePanel({ id: s.panelId, floorIds: [p2, p2], label: ' RH ' }));
    expect(s.p.panels[s.panelId]!.floorIds).toEqual([p2]);
    expect(s.p.panels[s.panelId]!.label).toBe('RH');
  });

  it('přístroje v rozvaděči', () => {
    const s = setup();
    const fi = s.pd('rcd', 'FI1');
    const fa = s.pd('breaker', 'FA1');
    const ak = s.pd('knxActuator', 'AK1', { channels: 2 });
    s.fails(addPanelDevice({ id: fa, panelId: s.panelId, kind: 'breaker' }), /už existuje/);
    s.fails(updatePanelDevice({ id: missing, label: 'x' }), /neexistuje/);
    s.fails(updatePanelDevice({ id: fa, ratedCurrentA: 0 }), /kladné číslo/);
    s.fails(updatePanelDevice({ id: fa, poles: 1.5 }), /pólů/);
    s.fails(updatePanelDevice({ id: ak, channels: 0 }), /kanálů/);
    s.fails(updatePanelDevice({ id: fa, rcdId: fa }), /sám na sebe/);
    s.fails(updatePanelDevice({ id: fa, rcdId: ak }), /není proudový chránič/);
    s.fails(updatePanelDevice({ id: ak, supplyId: fi }), /není jistič/);
    const dev = s.place('GEN-ZAS');
    s.run(
      connectDevice({ deviceId: dev, to: { kind: 'panelDevice', panelDeviceId: ak, channel: 2 } }),
    );
    s.fails(updatePanelDevice({ id: ak, channels: 1 }), /obsazený/);
  });

  it('připojení prvku', () => {
    const s = setup();
    const fi = s.pd('rcd', 'FI1');
    const fa = s.pd('breaker', 'FA1');
    const ak = s.pd('knxActuator', 'AK1', { channels: 2 });
    const a = s.place('GEN-ZAS');
    const b = s.place('GEN-ZAS');
    const pdTo = (panelDeviceId: Id, channel = 1) =>
      ({ kind: 'panelDevice', panelDeviceId, channel }) as const;
    s.fails(connectDevice({ deviceId: missing, to: pdTo(fa) }), /neexistuje/);
    s.fails(connectDevice({ deviceId: s.rzv, to: pdTo(fa) }), /Rozvaděč se nepřipojuje/);
    s.fails(
      connectDevice({ deviceId: a, to: { kind: 'device', deviceId: missing } }),
      /neexistuje/,
    );
    s.fails(connectDevice({ deviceId: a, to: { kind: 'device', deviceId: a } }), /sám na sebe/);
    s.fails(
      connectDevice({ deviceId: a, to: { kind: 'device', deviceId: s.rzv } }),
      /přes jeho přístroj/,
    );
    s.fails(connectDevice({ deviceId: a, to: pdTo(fi) }), /Chránič nemá vývod/);
    s.fails(connectDevice({ deviceId: a, to: pdTo(fa, 2) }), /nemá vývod 2/);
    s.fails(connectDevice({ deviceId: a, to: pdTo(ak, 3) }), /nemá kanál 3/);
    s.run(connectDevice({ deviceId: a, to: pdTo(fa) }));
    s.run(connectDevice({ deviceId: b, to: { kind: 'device', deviceId: a } }));
    s.fails(connectDevice({ deviceId: a, to: { kind: 'device', deviceId: b } }), /smyčku/);
    const cid = Object.values(s.p.connections).find((c) => c.deviceId === a)!.id;
    s.fails(connectDevice({ id: cid, deviceId: s.place('GEN-ZAS'), to: pdTo(fa) }), /už existuje/);
    s.fails(setConnectionLocked({ deviceId: a, locked: true }), /jen uživatel/, s.auto);
    s.run(disconnectDevice({ deviceId: a }));
    s.fails(disconnectDevice({ deviceId: a }), /není připojený/);
    s.fails(setConnectionLocked({ deviceId: a, locked: true }), /není připojený/);
  });
});

describe('chybové stavy příkazů zapojení a KNX', () => {
  it('režim, parametry pravidel a fáze', () => {
    const s = setup();
    const fi = s.pd('rcd', 'FI1');
    const fa = s.pd('breaker', 'FA1');
    s.fails(setDeviceInstallMode({ deviceId: missing, mode: null }), /neexistuje/);
    s.fails(setRuleOverride({ ruleId: 'r', key: 'k', value: Number.NaN }), /číslo/);
    s.fails(setRuleOverride({ ruleId: 'r', key: 'k', value: 1 }), /jen uživatel/, s.auto);
    s.fails(setCircuitPhase({ panelDeviceId: missing, phase: 'L1' }), /neexistuje/);
    s.fails(setCircuitPhase({ panelDeviceId: fi, phase: 'L1' }), /u jističe/);
    s.fails(setCircuitPhase({ panelDeviceId: fa, channel: 2, phase: 'L1' }), /nemá vývod 2/);
    s.run(setCircuitPhase({ panelDeviceId: fa, phase: 'L1' }));
    const cid = Object.keys(s.p.circuits)[0]! as Id;
    s.run(setCircuitPhase({ panelDeviceId: fa, phase: 'L2' }));
    expect(s.p.circuits[cid]!.phase).toBe('L2');
    const fb = s.pd('breaker', 'FA2');
    s.fails(setCircuitPhase({ panelDeviceId: fb, phase: 'L1', id: cid }), /už existuje/);
  });

  it('linie, účastníci a skupinové adresy', () => {
    const s = setup();
    const fa = s.pd('breaker', 'FA1');
    const ak = s.pd('knxActuator', 'AK1', { channels: 2 });
    s.fails(addBusLine({ area: 16, line: 0 }), /0–15/);
    s.fails(addBusLine({ area: 1, line: 1, panelId: missing }), /Rozvaděč neexistuje/);
    s.fails(addBusLine({ area: 1, line: 1, supplyMa: 0 }), /kladný/);
    const line = 'L1' as Id;
    s.run(addBusLine({ id: line, area: 1, line: 1 }));
    s.fails(addBusLine({ area: 1, line: 1 }), /už existuje/);
    s.fails(addBusLine({ id: line, area: 1, line: 2 }), /už existuje/);
    s.fails(updateBusLine({ id: missing, area: 1, line: 3 }), /neexistuje/);
    s.fails(updateBusLine({ id: line, supplyMa: -1 }), /kladný/);
    s.fails(updateBusLine({ id: line, panelId: missing }), /Rozvaděč neexistuje/);
    s.fails(removeBusLine({ id: missing }), /neexistuje/);
    const dev = s.place('GEN-ZAS');
    const m = (deviceId: Id) => ({ kind: 'device', deviceId }) as const;
    s.fails(setBusMember({ member: m(dev), lineId: missing, index: 1 }), /neexistuje/);
    s.fails(setBusMember({ member: m(missing), lineId: line, index: 1 }), /neexistuje/);
    s.fails(
      setBusMember({ member: { kind: 'panelDevice', panelDeviceId: fa }, lineId: line, index: 1 }),
      /jen KNX přístroj/,
    );
    s.fails(setBusMember({ member: m(dev), lineId: line, index: 256 }), /0–255/);
    s.run(setBusMember({ member: m(dev), lineId: line, index: 1 }));
    s.fails(setBusMember({ member: m(s.place('GEN-ZAS')), lineId: line, index: 1 }), /obsazená/);
    s.fails(removeBusMember({ id: missing }), /neexistuje/);
    const fn = 'switch' as const;
    s.fails(setGroupAddress({ target: m(dev), function: fn, address: '32/0/0' }), /H\/S\/P/);
    s.fails(setGroupAddress({ target: m(missing), function: fn, address: '1/0/1' }), /Cíl/);
    s.fails(
      setGroupAddress({
        target: { kind: 'channel', panelDeviceId: fa, channel: 1 },
        function: fn,
        address: '1/0/1',
      }),
      /Cíl/,
    );
    s.run(
      setGroupAddress({
        target: { kind: 'channel', panelDeviceId: ak, channel: 1 },
        function: fn,
        address: '1/0/1',
      }),
    );
    s.fails(setGroupAddress({ target: m(dev), function: fn, address: '1/0/1' }), /jiné funkci/);
    s.fails(removeGroupAddress({ id: missing }), /neexistuje/);
  });
});

describe('výchozí označení', () => {
  it('rozvaděče RP, R2… a přístroje s pořadovým číslem', () => {
    const s = setup();
    expect(nextPanelLabel(s.p)).toBe('R2');
    expect(nextPanelLabel(createProject({ name: 'x' }, createSeededIdGenerator(1)))).toBe('RP');
    s.pd('breaker', 'FA01');
    expect(nextPanelDeviceLabel(s.p, s.panelId, 'breaker')).toBe('FA02');
    expect(nextPanelDeviceLabel(s.p, s.panelId, 'rcbo', ['FA02'])).toBe('FA03');
    expect(nextPanelDeviceLabel(s.p, s.panelId, 'knxActuator')).toBe('AK1');
    expect(nextPanelDeviceLabel(s.p, s.panelId, 'rcd')).toBe('FI01');
  });
});
