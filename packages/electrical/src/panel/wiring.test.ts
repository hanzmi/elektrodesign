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
import { addPanelDevice, createPanel } from '../connection-commands';
import type { CircuitRow } from './circuits';
import { layoutPanel, movePanelDevice, updateEnclosure } from './commands';
import { cableConductors, panelWiring } from './wiring';

function setup() {
  const ids = createSeededIdGenerator(13);
  const user: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'W' }, ids);
  p = execute(p, addFloor({ name: '1.NP' }), user).state;
  const run = (cmd: Parameters<typeof execute>[1]) => {
    p = execute(p, cmd, user).state;
  };
  const dev = ids.next();
  run(
    placeDevice({
      id: dev,
      floorId: p.floorOrder[0]!,
      catalogCode: 'GEN-RZV',
      placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
      mounting: 'wall',
      heightMm: 1500,
    }),
  );
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId: dev, label: 'RP' }));
  const pd = (kind: Parameters<typeof addPanelDevice>[0]['kind'], label: string, extra = {}) => {
    const id = ids.next();
    run(addPanelDevice({ id, panelId, kind, label, ...extra }));
    return id;
  };
  return {
    get p() {
      return p;
    },
    run,
    pd,
    panelId,
  };
}

const row = (circuit: string, panelDeviceId: Id, extra: Partial<CircuitRow> = {}): CircuitRow => ({
  circuit,
  panelDeviceId,
  channel: 1,
  protection: null,
  poles: null,
  rcd: null,
  phase: null,
  deviceIds: [],
  rooms: [],
  cableTypes: [],
  feederCables: [],
  lengthMm: null,
  powerW: null,
  powerMissing: 0,
  ibA: null,
  ...extra,
});

describe('zapojení v čelním pohledu', () => {
  it('přívod → elektroměr → hlavní vypínač → větve; chránič s jističi propojkou; aktor z napájecího jističe', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 3, modulesPerRow: 18 }));
    const p1 = s.pd('meter', 'P1');
    const q = s.pd('mainSwitch', 'Q1', { poles: 3 });
    const fv = s.pd('spd', 'FV1');
    const fi = s.pd('rcd', 'FI01', { poles: 4 });
    const fa1 = s.pd('breaker', 'FA01', { rcdId: fi });
    const fa2 = s.pd('breaker', 'FA02', { rcdId: fi });
    const fa3 = s.pd('breaker', 'FA03', { poles: 3 });
    const ak = s.pd('knxActuator', 'AK1', { channels: 4, supplyId: fa3 });
    s.pd('terminalN', 'XN');
    s.run(layoutPanel({ panelId: s.panelId }));

    const w = panelWiring(s.p, s.panelId, [
      row('RP/FA01', fa1, {
        deviceIds: ['a' as Id, 'b' as Id],
        rooms: ['1.01 Obývák'],
        cableTypes: ['CYKY-J 3×2,5'],
      }),
      row('RP/FA02', fa2),
      row('RP/AK1.A', ak, { deviceIds: ['c' as Id] }),
      row('RP/AK1.B', ak, { channel: 2 }),
    ]);
    expect(w.links).toEqual([
      { from: null, to: p1, kind: 'wire' },
      { from: p1, to: q, kind: 'wire' },
      { from: q, to: fv, kind: 'wire' },
      { from: q, to: fi, kind: 'wire' },
      { from: q, to: fa3, kind: 'wire' },
      { from: fi, to: fa1, kind: 'busbar' },
      { from: fi, to: fa2, kind: 'busbar' },
      { from: fa3, to: ak, kind: 'supply' },
    ]);
    // jen obsazené vývody, v pořadí obvodu
    expect(w.outputs).toEqual([
      {
        panelDeviceId: fa1,
        circuit: 'RP/FA01',
        devices: 2,
        rooms: ['1.01 Obývák'],
        cable: 'CYKY-J 3×2,5',
      },
      { panelDeviceId: ak, circuit: 'RP/AK1.A', devices: 1, rooms: [], cable: null },
    ]);
  });

  it('jistič odsunutý od svého chrániče je připojený vodičem, ne propojkou', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 2, modulesPerRow: 12 }));
    const fi = s.pd('rcd', 'FI01', { poles: 4 });
    const fa1 = s.pd('breaker', 'FA01', { rcdId: fi });
    const fa2 = s.pd('breaker', 'FA02', { rcdId: fi });
    s.run(layoutPanel({ panelId: s.panelId }));
    s.run(movePanelDevice({ id: fa2, row: 1, index: 0 }));
    const w = panelWiring(s.p, s.panelId, []);
    expect(w.links).toEqual([
      { from: null, to: fi, kind: 'wire' },
      { from: fi, to: fa1, kind: 'busbar' },
      { from: fi, to: fa2, kind: 'wire' },
    ]);
  });
});

describe('svorky vývodů podle kabelu', () => {
  it('žíly podle typu kabelu a fází obvodu', () => {
    expect(cableConductors('CYKY-J 3×2,5', false)).toEqual(['L', 'N', 'PE']);
    expect(cableConductors('CYKY-J 5×2,5', true)).toEqual(['L1', 'L2', 'L3', 'N', 'PE']);
    expect(cableConductors('CYKY-J 4×10', true)).toEqual(['L1', 'L2', 'L3', 'PE']);
    expect(cableConductors('CYKY-O 2×1,5', false)).toEqual(['L', 'N']);
    // jednofázový obvod s vícežilovým kabelem (např. žaluzie): další žíly očíslované
    expect(cableConductors('CYKY-J 5×1,5', false)).toEqual(['L', 'N', '1', '2', 'PE']);
    // neznámý kabel: výchozí podle fází (s ochranným vodičem)
    expect(cableConductors(null, false)).toEqual(['L', 'N', 'PE']);
    expect(cableConductors(null, true)).toEqual(['L1', 'L2', 'L3', 'N', 'PE']);
    expect(cableConductors('neznámý', false)).toEqual(['L', 'N', 'PE']);
  });

  it('svorkovnice: skupina na každý odcházející kabel, zleva podle polohy přístroje', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 1, modulesPerRow: 12 }));
    const fa3 = s.pd('breaker', 'FA03', { poles: 3 });
    const fa1 = s.pd('breaker', 'FA01');
    s.run(layoutPanel({ panelId: s.panelId }));
    const w = panelWiring(s.p, s.panelId, [
      row('RP/FA01', fa1, {
        deviceIds: ['a' as Id, 'b' as Id],
        feederCables: ['CYKY-J 3×2,5', null],
      }),
      row('RP/FA03', fa3, { deviceIds: ['c' as Id], phase: '3f', feederCables: ['CYKY-J 5×4'] }),
    ]);
    expect(w.terminals).toEqual([
      {
        panelDeviceId: fa1,
        channel: 1,
        circuit: 'RP/FA01',
        label: 'FA01.1',
        cable: 'CYKY-J 3×2,5',
        conductors: ['L', 'N', 'PE'],
      },
      {
        panelDeviceId: fa1,
        channel: 1,
        circuit: 'RP/FA01',
        label: 'FA01.2',
        cable: null,
        conductors: ['L', 'N', 'PE'],
      },
      {
        panelDeviceId: fa3,
        channel: 1,
        circuit: 'RP/FA03',
        label: 'FA03',
        cable: 'CYKY-J 5×4',
        conductors: ['L1', 'L2', 'L3', 'N', 'PE'],
      },
    ]);
    // N a PE vývodů končí na společných můstcích; počet připojených vodičů
    expect(w.bridges).toEqual({ n: 3, pe: 3 });
  });
});

describe('přívodní svorky', () => {
  it('podle pólů přívodního jističe, jinak hlavního vypínače; bez údaje třífázově', () => {
    const s = setup();
    expect(panelWiring(s.p, s.panelId, []).incoming).toEqual({
      source: null,
      conductors: ['L1', 'L2', 'L3', 'N', 'PE'],
    });
    s.pd('mainSwitch', 'Q1', { poles: 2 });
    expect(panelWiring(s.p, s.panelId, []).incoming.conductors).toEqual(['L', 'N', 'PE']);
  });
});
