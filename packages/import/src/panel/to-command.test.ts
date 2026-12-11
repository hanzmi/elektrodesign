import {
  type Id,
  History,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
} from '@ed/core';
import { createPanel, importPanel } from '@ed/electrical';
import { placeDevice } from '@ed/geometry';
import { describe, expect, it } from 'vitest';
import type { PanelImport } from './parse';
import { panelImportToPayload } from './to-command';

const at = { x: 0, y: 0 };
const imp: PanelImport = {
  panel: {
    designation: 'RX',
    fedFrom: null,
    network: 'TN-S',
    enclosure: {
      manufacturer: 'Hager',
      type: 'VF',
      modulesMin: null,
      modulesExtra: null,
      dimensionsMm: [550, 600, 100],
      ip: 'IP30',
      maxCurrentA: 63,
      mounting: 'flush',
      reserveNotes: [],
    },
    mainSwitch: { designation: 'QA1', poles: 3, ratedA: 40 },
    spd: { type: 'II' },
  },
  rcds: [
    {
      designation: 'FI01',
      ratedA: 40,
      poles: 4,
      residualMa: 30,
      type: 'A',
      outputs: ['FA2', 'FA3'],
      at,
    },
  ],
  outputs: [
    {
      number: '1',
      designation: 'FA1',
      description: 'WALL BOX (VÝVOD)',
      kind: 'feeder',
      breaker: { curve: 'B', ratedA: 16, poles: '3', breakingKa: 10 },
      rcd: null,
      cable: { type: 'CYKY-J', cores: 5, crossSectionMm2: 4 },
      at,
    },
    {
      number: '2',
      designation: 'FA2',
      description: 'ZÁSUVKY',
      kind: 'circuit',
      breaker: { curve: 'B', ratedA: 16, poles: '1' },
      rcd: 'FI01',
      cable: { type: 'CYKY-J', cores: 3, crossSectionMm2: 2.5 },
      at,
    },
    {
      number: '3',
      designation: 'FA2',
      description: 'ZÁSUVKY 2',
      kind: 'circuit',
      breaker: { curve: 'B', ratedA: 16, poles: '1+N' },
      rcd: 'FI01',
      cable: null,
      note: 'Pozor',
      at,
    },
    {
      number: '4',
      designation: 'FA4',
      description: 'VENKU',
      kind: 'circuit',
      breaker: { curve: 'C', ratedA: 10, poles: '1+N' },
      rcd: { integrated: true, residualMa: 30, type: 'A' },
      cable: null,
      at,
    },
    {
      number: '5',
      designation: 'FA5',
      description: 'REZERVA',
      kind: 'reserve',
      breaker: null,
      rcd: null,
      cable: null,
      at,
    },
  ],
};

describe('výsledek rozpoznání rozvaděče → příkaz importPanel', () => {
  it('převede vypínač, SPD, chrániče a vývody s jističem; rezervu bez jističe vynechá', () => {
    const p = panelImportToPayload(imp, 'P1' as Id);
    expect(p.devices.map((d) => `${d.kind}:${d.label}`)).toEqual([
      'mainSwitch:QA1',
      'spd:FV01',
      'rcd:FI01',
      'breaker:FA1',
      'breaker:FA2',
      'breaker:FA2',
      'rcbo:FA4',
    ]);
    expect(p.devices[3]).toMatchObject({
      characteristic: 'B',
      ratedCurrentA: 16,
      poles: 3,
      breakingKa: 10,
      description: 'WALL BOX (VÝVOD)',
      feederCable: 'CYKY-J 5x4',
      rcdLabel: null,
      reason: 'vývod 1 z výkresu',
    });
    expect(p.devices[4]).toMatchObject({ rcdLabel: 'FI01', feederCable: 'CYKY-J 3x2,5' });
    expect(p.devices[5]).toMatchObject({ poles: 2, note: 'Pozor', breakingKa: null });
    expect(p.devices[6]).toMatchObject({ residualMa: 30, rcdType: 'A', rcdLabel: null });
    expect(p.enclosure).toMatchObject({ manufacturer: 'Hager', ip: 'IP30', mounting: 'flush' });
  });

  it('fáze z počtu pólů: 3F = L1–L3, 1F rozdělené rovnoměrně v pořadí vývodů (výkres konkrétní fázi neuvádí)', () => {
    const d = panelImportToPayload(imp, 'P1' as Id).devices;
    const ph = (i: number) => d[i]!.phases;
    expect(ph(0)).toEqual(['L1', 'L2', 'L3']); // QA1 3P
    expect(ph(1)).toBeUndefined(); // SPD: póly výkres neuvádí
    expect(ph(2)).toEqual(['L1', 'L2', 'L3']); // FI01 4P
    expect(ph(3)).toEqual(['L1', 'L2', 'L3']); // FA1 /3
    expect(ph(4)).toEqual(['L1']); // FA2 /1
    expect(ph(5)).toEqual(['L2']); // FA2 /1+N
    expect(ph(6)).toEqual(['L3']); // FA4 RCBO /1+N
    // navržená fáze je v důvodu, ať je jasné, že ji výkres neuvádí
    expect(d[4]!.reason).toContain('fáze navržena');
    expect(d[3]!.reason).not.toContain('fáze navržena');
  });

  it('přístroje pod jednofázovým chráničem mají jeho fázi; /2 je 2F', () => {
    const one: PanelImport = {
      ...imp,
      rcds: [{ ...imp.rcds[0]!, designation: 'FI02', poles: 2, outputs: ['FA7', 'FA8'] }],
      outputs: [
        { ...imp.outputs[1]!, designation: 'FA6', rcd: null },
        { ...imp.outputs[1]!, designation: 'FA7', rcd: 'FI02' },
        { ...imp.outputs[2]!, designation: 'FA8', rcd: 'FI02' },
        {
          ...imp.outputs[1]!,
          designation: 'FA9',
          rcd: null,
          breaker: { curve: 'B', ratedA: 16, poles: '2' },
        },
        { ...imp.outputs[1]!, designation: 'FA10', rcd: null },
      ],
    };
    const by = Object.fromEntries(
      panelImportToPayload(one, 'P1' as Id).devices.map((x) => [x.label, x.phases]),
    );
    expect(by).toMatchObject({
      FI02: ['L1'],
      FA6: ['L2'],
      FA7: ['L1'],
      FA8: ['L1'],
      FA9: ['L1', 'L3'],
      FA10: ['L2'],
    });
  });

  it('import do rozvaděče: dvojí označení z výkresu zůstane jako dva přístroje, zpět jedním krokem', () => {
    const ids = createSeededIdGenerator(3);
    const user = { ids, actor: 'user' as const };
    let p = createProject({ name: 'X' }, ids);
    p = execute(p, addFloor({ name: '1.NP' }), user).state;
    const dev = ids.next();
    p = execute(
      p,
      placeDevice({
        id: dev,
        floorId: p.floorOrder[0]!,
        catalogCode: 'GEN-RZV',
        placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: 1500,
      }),
      user,
    ).state;
    const panelId = ids.next();
    p = execute(p, createPanel({ id: panelId, deviceId: dev, label: 'RX' }), user).state;
    const h = new History(p);
    h.execute(importPanel(panelImportToPayload(imp, panelId)), user);
    expect(Object.values(h.state.panelDevices)).toHaveLength(7);
    const fa2 = Object.values(h.state.panelDevices).filter((d) => d.label === 'FA2');
    expect(fa2.map((d) => d.description)).toEqual(['ZÁSUVKY', 'ZÁSUVKY 2']);
    const fi = Object.values(h.state.panelDevices).find((d) => d.label === 'FI01')!;
    for (const d of fa2) expect(d.rcdId).toBe(fi.id);
    h.undo();
    expect(h.state).toEqual(p);
  });
});
