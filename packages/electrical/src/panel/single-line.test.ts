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
import { setPanelFeed } from './commands';
import type { CircuitRow } from './circuits';
import { SLD, singleLineDiagram } from './single-line';

function setup() {
  const ids = createSeededIdGenerator(91);
  const user: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'S' }, ids);
  p = execute(p, addFloor({ name: '1.NP' }), user).state;
  const run = (cmd: Parameters<typeof execute>[1]) => {
    p = execute(p, cmd, user).state;
  };
  const panel = (label: string, x: number) => {
    const dev = ids.next();
    run(
      placeDevice({
        id: dev,
        floorId: p.floorOrder[0]!,
        catalogCode: 'GEN-RZV',
        placement: { kind: 'free', x, y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: 1500,
      }),
    );
    const id = ids.next();
    run(createPanel({ id, deviceId: dev, label }));
    return id;
  };
  const pd = (
    panelId: Id,
    kind: Parameters<typeof addPanelDevice>[0]['kind'],
    label: string,
    extra = {},
  ) => {
    const id = ids.next();
    run(addPanelDevice({ id, panelId, kind, label, ...extra }));
    return id;
  };
  return {
    get p() {
      return p;
    },
    run,
    panel,
    pd,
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

describe('jednopólové schéma (M5b R6)', () => {
  it('přívod → elektroměr → hlavní vypínač → sběrnice; přepěťová ochrana, chránič se skupinou, samostatný jistič', () => {
    const s = setup();
    const rp = s.panel('RP', 0);
    const q = s.pd(rp, 'mainSwitch', 'Q1', { poles: 3, ratedCurrentA: 40 });
    s.pd(rp, 'meter', 'P1');
    const fv = s.pd(rp, 'spd', 'FV1');
    const fi = s.pd(rp, 'rcd', 'FI01', { poles: 4, ratedCurrentA: 40, residualMa: 30 });
    const fa1 = s.pd(rp, 'breaker', 'FA01', { characteristic: 'B', ratedCurrentA: 16, rcdId: fi });
    const fa2 = s.pd(rp, 'breaker', 'FA02', { characteristic: 'B', ratedCurrentA: 10, rcdId: fi });
    const fa3 = s.pd(rp, 'breaker', 'FA03', { poles: 3, characteristic: 'C', ratedCurrentA: 20 });
    s.pd(rp, 'terminalN', 'XN');
    const rows = [
      row('RP/FA01', fa1, { cableTypes: ['CYKY-J 3×2,5'], rooms: ['1.01 Obývák'], phase: 'L1' }),
      row('RP/FA02', fa2),
      row('RP/FA03', fa3, { phase: '3f' }),
    ];
    const d = singleLineDiagram(s.p, rp, rows);

    // vstupní řetěz pod sebou v pořadí přívod, elektroměr, hlavní vypínač
    const chain = d.symbols.filter((x) => x.y < d.busbars[0]!.y).sort((a, b) => a.y - b.y);
    expect(chain.map((x) => x.kind)).toEqual(['supply', 'meter', 'mainSwitch']);
    expect(chain[0]!.label).toBe('');
    expect(chain[2]).toMatchObject({ panelDeviceId: q, label: 'Q1', text: '40 A · 3P' });

    // větve na hlavní sběrnici zleva: FV1, FI01 (2 sloupce), FA03
    const sym = (label: string) => d.symbols.find((x) => x.label === label)!;
    expect(sym('FV1')).toMatchObject({ kind: 'spd', panelDeviceId: fv });
    expect(sym('FV1').x).toBeLessThan(sym('FA01').x);
    expect(sym('FI01')).toMatchObject({ kind: 'rcd', text: '40 A · 30 mA · 4P' });
    expect(sym('FI01').x).toBe((sym('FA01').x + sym('FA02').x) / 2);
    expect(sym('FA02').x - sym('FA01').x).toBe(SLD.col);
    expect(sym('FA03').x).toBeGreaterThan(sym('FA02').x);
    expect(sym('FA01').y).toBe(sym('FA03').y);
    expect(d.symbols.some((x) => x.label === 'XN')).toBe(false);

    // podružná sběrnice chrániče jen přes jeho jističe
    const sub = d.busbars.find((b) => b.y > d.busbars[0]!.y)!;
    expect(sub).toMatchObject({ x1: sym('FA01').x, x2: sym('FA02').x });

    // vývody s popisem obvodu, kabelu a místností pod jističi
    expect(d.outputs.map((o) => o.circuit)).toEqual(['RP/FA01', 'RP/FA02', 'RP/FA03']);
    expect(d.outputs[0]).toMatchObject({
      x: sym('FA01').x,
      lines: ['L1', 'CYKY-J 3×2,5', '1.01 Obývák'],
    });
    expect(d.outputs[2]!.lines).toEqual(['3f']);
    expect(d.width).toBeGreaterThanOrEqual(sym('FA03').x + SLD.col / 2);
  });

  it('podružný rozvaděč má přívod z vývodu nadřazeného; je deterministické', () => {
    const s = setup();
    const rh = s.panel('RH', 0);
    const rp = s.panel('RP1', 1000);
    const fa = s.pd(rh, 'breaker', 'FA30', { poles: 3, characteristic: 'B', ratedCurrentA: 25 });
    s.run(setPanelFeed({ panelId: rp, feedDeviceId: fa }));
    s.pd(rp, 'breaker', 'FA01');
    const a = singleLineDiagram(s.p, rp, []);
    expect(a.symbols[0]).toMatchObject({ kind: 'supply', label: '', text: 'RH/FA30' });
    expect(singleLineDiagram(s.p, rp, [])).toEqual(a);
  });
});
