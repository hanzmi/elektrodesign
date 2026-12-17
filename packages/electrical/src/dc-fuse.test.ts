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
import {
  addPanelDevice,
  connectDevice,
  createPanel,
  updatePanelDevice,
} from './connection-commands';
import { dcFuse, dcFuseIssues, railDevices } from './dc-fuse';
import { fuseRailId, insertInRow } from './panel/layout';
import {
  movePanelDevice,
  parkPanelFuse,
  previewPanelLayout,
  updateEnclosure,
} from './panel/commands';
import { panelConductors } from './panel/conductors';
import { panelScene } from './panel/scene3d';
import { panelWiring } from './panel/wiring';

function setup() {
  const ids = createSeededIdGenerator(5);
  const user: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'F' }, ids);
  const run = (cmd: Parameters<typeof execute>[1]) => {
    p = execute(p, cmd, user).state;
  };
  run(addFloor({ name: '1.NP' }));
  const deviceId = ids.next();
  run(
    placeDevice({
      id: deviceId,
      floorId: p.floorOrder[0]!,
      catalogCode: 'GEN-RZV',
      placement: { kind: 'free', x: 0, y: 0, rotationDeg: 0 },
      mounting: 'wall',
      heightMm: 1500,
    }),
  );
  const panelId = ids.next();
  run(createPanel({ id: panelId, deviceId, label: 'RP' }));
  const add = (f: Omit<Parameters<typeof addPanelDevice>[0], 'id' | 'panelId'>) => {
    const id = ids.next();
    run(addPanelDevice({ id, panelId, place: true, ...f }));
    return id;
  };
  const gd = add({ kind: 'dcSupply', label: 'GD1', dcVoltageV: 24, dcPowerW: 240 });
  const ak = add({ kind: 'knxActuator', label: 'AK1', channelType: 'ledCv', channels: 4 });
  const strip = (catalogCode: string) => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId: p.floorOrder[0]!,
        catalogCode,
        placement: { kind: 'free', x: 500, y: 500, rotationDeg: 0 },
        mounting: 'ceiling',
        heightMm: 2500,
      }),
    );
    return id;
  };
  return {
    run,
    strip,
    add,
    panelId,
    gd,
    ak,
    get p() {
      return p;
    },
    fuse: (id: Id = ak) => dcFuse(p, p.panelDevices[id]!),
  };
}

describe('pojistka mezi zdrojem 12/24 V a LED aktorem', () => {
  it('je potřeba, když zdroj dá větší proud, než aktor snese', () => {
    const s = setup();
    // bez proudu aktoru nejde rozhodnout
    expect(s.fuse()).toMatchObject({ supplyMaxA: 10, actuatorMaxA: null, needed: null });
    expect(s.fuse()!.fitted).toBe(false);
    // součet kanálů 4 × 2 A
    s.run(updatePanelDevice({ id: s.ak, channelMaxA: 2 }));
    expect(s.fuse()).toMatchObject({
      actuatorMaxA: 8,
      fromChannels: true,
      needed: true,
      fitted: true,
      fuseMaxA: 8,
    });
    // zadaný celkový proud má přednost; stejný proud jistit není potřeba
    s.run(updatePanelDevice({ id: s.ak, inputMaxA: 10 }));
    expect(s.fuse()).toMatchObject({ actuatorMaxA: 10, fromChannels: false, needed: false });
    expect(s.fuse()!.fitted).toBe(false);
    s.run(updatePanelDevice({ id: s.ak, inputMaxA: 6 }));
    expect(s.fuse()).toMatchObject({ needed: true, fuseMaxA: 6 });
    // zdroj bez výkonu se nehádá, jiný přístroj pojistku nemá
    s.run(updatePanelDevice({ id: s.gd, dcPowerW: null }));
    expect(s.fuse()).toMatchObject({ supplyMaxA: null, needed: null });
    expect(s.fuse(s.gd)).toBeNull();
  });

  it('vložka se počítá: nejvyšší proud kanálu × kanály s pásky', () => {
    const s = setup();
    s.run(updatePanelDevice({ id: s.ak, channelMaxA: 2 }));
    // bez pásků všechny kanály
    expect(s.fuse()).toMatchObject({ fuseA: 8, auto: true, channels: 4, noStrips: true });
    const strip = s.strip('GEN-LED24-RGB');
    const to = { kind: 'panelDevice' as const, panelDeviceId: s.ak, channel: 1 };
    s.run(connectDevice({ deviceId: strip, to: { ...to, more: [2, 4] } }));
    expect(s.fuse()).toMatchObject({ fuseA: 6, channels: 3, noStrips: false });
    // druhý pásek na stejném kanálu ho nepočítá dvakrát
    s.run(connectDevice({ deviceId: s.strip('GEN-LED24-1'), to }));
    expect(s.fuse()).toMatchObject({ fuseA: 6, channels: 3 });
    // víc než svorka (10 A) vložka mít nesmí; zadaná hodnota má přednost
    s.run(updatePanelDevice({ id: s.gd, dcPowerW: 600 }));
    s.run(updatePanelDevice({ id: s.ak, channelMaxA: 4 }));
    expect(s.fuse()).toMatchObject({ fuseA: 10, channelsA: 12 });
    s.run(updatePanelDevice({ id: s.ak, fuseA: 8 }));
    expect(s.fuse()).toMatchObject({ fuseA: 8, auto: false });
    expect(panelWiring(s.p, s.panelId, []).fuses[0]!.fuseA).toBe(8);
  });

  it('kontrola vložky proti aktoru, svorce i zátěži', () => {
    const s = setup();
    s.run(updatePanelDevice({ id: s.ak, inputMaxA: 6 }));
    // bez zadané vložky platí vypočtená
    expect(s.fuse()).toMatchObject({ fuseA: 6, auto: true });
    expect(dcFuseIssues(s.fuse()!, 3)).toEqual([]);
    s.run(updatePanelDevice({ id: s.ak, fuseA: 5 }));
    expect(dcFuseIssues(s.fuse()!, 3)).toEqual([]);
    expect(dcFuseIssues(s.fuse()!, 5.5)).toEqual(['dcFuseUnder']);
    s.run(updatePanelDevice({ id: s.ak, fuseA: 12 }));
    expect(dcFuseIssues(s.fuse()!, 3)).toEqual(['dcFuseOver', 'dcFuseTerminal']);
    expect(() => s.run(updatePanelDevice({ id: s.ak, fuseA: 0 }))).toThrow('kladné');
  });

  it('paralelní zdroje se propojí, sečtou proud a aktor je vybere sám', () => {
    const s = setup();
    s.run(updatePanelDevice({ id: s.ak, inputMaxA: 15 }));
    const gd2 = s.add({ kind: 'dcSupply', label: 'GD2', dcVoltageV: 24, dcPowerW: 240 });
    // dva samostatné zdroje: nehádáme, který aktor napájí
    expect(s.fuse()).toBeNull();
    s.run(updatePanelDevice({ id: s.gd, parallel: true }));
    expect(s.fuse()).toBeNull();
    s.run(updatePanelDevice({ id: gd2, parallel: true }));
    expect(s.fuse()).toMatchObject({ supplyIds: [s.gd, gd2], supplyMaxA: 20, needed: true });
    // svorka snese nejvýš 10 A, i když aktor 15 A
    expect(s.fuse()!.fuseMaxA).toBe(10);
    const w = panelWiring(s.p, s.panelId, []);
    expect(w.links).toContainEqual({ from: s.gd, to: gd2, kind: 'dcParallel' });
    const bridge = panelConductors(w, Object.values(s.p.panelDevices)).filter(
      (c) => c.link?.kind === 'dcParallel',
    );
    expect(bridge.map((c) => c.core)).toEqual(['V+', 'GND']);
    // jiné napětí se nepropojí
    s.run(updatePanelDevice({ id: gd2, dcVoltageV: 12 }));
    expect(panelWiring(s.p, s.panelId, []).links.some((l) => l.kind === 'dcParallel')).toBe(false);
  });

  it('V+ vede přes pojistkovou svorku, GND přímo; i ve 3D', () => {
    const s = setup();
    const dc = () => {
      const w = panelWiring(s.p, s.panelId, []);
      return {
        w,
        wires: panelConductors(w, Object.values(s.p.panelDevices)).filter(
          (c) => c.link?.kind === 'dc',
        ),
      };
    };
    expect(dc().w.fuses).toEqual([]);
    expect(dc().wires.map((c) => c.core)).toEqual(['V+', 'GND']);
    s.run(updatePanelDevice({ id: s.ak, inputMaxA: 6, fuseA: 5 }));
    const { w, wires } = dc();
    expect(w.fuses).toHaveLength(1);
    expect(w.fuses[0]).toMatchObject({ panelDeviceId: s.ak, block: 'fuse', fuseA: 5 });
    expect(w.terminals).toEqual([]);
    expect(wires.map((c) => [c.core, c.from.at, c.to.at])).toEqual([
      ['V+', 'device', 'terminal'],
      ['V+', 'terminal', 'device'],
      ['GND', 'device', 'device'],
    ]);
    const scene = panelScene(s.p, s.panelId, w);
    expect(scene.terminals.filter((t) => t.deviceId === s.ak)).toHaveLength(2);
    expect(scene.wires.filter((x) => x.core === 'V+')).toHaveLength(2);
  });

  it('pojistka jde přesunout na lištu: zabere místo, sousedé uhnou a vodiče vedou k ní', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 2, modulesPerRow: 12 }));
    const id = fuseRailId(s.ak);
    expect(() => s.run(movePanelDevice({ id, row: 0, index: 0 }))).toThrow(
      'nemá v přívodu pojistku',
    );
    s.run(updatePanelDevice({ id: s.ak, inputMaxA: 6, fuseA: 5 }));
    // GD1 0–3, AK1 4–5; pojistka mezi ně
    s.run(movePanelDevice({ id, row: 0, index: 4 }));
    expect(s.p.panelDevices[s.ak]).toMatchObject({
      fuseSlot: { row: 0, index: 4, manual: true },
      slot: { row: 0, index: 5 },
    });
    expect(previewPanelLayout(s.p, s.panelId).usedModules).toBe(6.5);
    const w = panelWiring(s.p, s.panelId, []);
    const ends = panelConductors(w, railDevices(s.p, s.panelId))
      .filter((c) => c.link?.kind === 'dc' && c.core === 'V+')
      .map((c) => [c.from, c.to].map((e) => (e.at === 'device' ? e.deviceId : e.at)));
    expect(ends).toEqual([
      [s.gd, id],
      [id, s.ak],
    ]);
    const scene = panelScene(s.p, s.panelId, w);
    expect(scene.devices.map((d) => d.label)).toEqual(['GD1', 'F AK1', 'AK1']);
    expect(scene.terminals.some((t) => t.deviceId === s.ak)).toBe(false);
    // nový přístroj se na místo pojistky nepoloží, přetažený ji odsune
    const fa = s.add({ kind: 'breaker', label: 'FA01' });
    expect(s.p.panelDevices[fa]!.slot!.index).toBe(7);
    s.run(movePanelDevice({ id: fa, row: 0, index: 4 }));
    expect(s.p.panelDevices[s.ak]!.fuseSlot!.index).toBe(5);
    // zpět mezi svorky; kopie aktoru místo pojistky nepřebírá
    s.run(parkPanelFuse({ id: s.ak }));
    expect(railDevices(s.p, s.panelId)).toHaveLength(3);
    expect(panelWiring(s.p, s.panelId, []).fuses[0]!.railId).toBeNull();
  });

  it('pojistka zabere půl modulu: dvě se vejdou na jeden, přístroje drží celý rastr', () => {
    const f = (id: string, index: number) => ({ id, index, w: 0.5, fixed: false });
    const b = (id: string, index: number) => ({ id, index, w: 1, fixed: false });
    // druhá pojistka vedle první do téhož modulu, jistič se nehne
    expect(insertInRow([f('f1', 2), b('fa', 3)], { w: 0.5, from: null }, 2.5, 12)).toEqual({
      self: 2.5,
      others: { f1: 2, fa: 3 },
    });
    // třetí se vloží před ně: pojistky uhnou o půl, jistič o celý modul
    expect(
      insertInRow([f('f1', 2), f('f2', 2.5), b('fa', 3)], { w: 0.5, from: null }, 2, 12),
    ).toEqual({ self: 2, others: { f1: 2.5, f2: 3, fa: 4 } });
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 2, modulesPerRow: 12 }));
    s.run(updatePanelDevice({ id: s.ak, inputMaxA: 6 }));
    s.run(movePanelDevice({ id: fuseRailId(s.ak), row: 1, index: 3.5 }));
    expect(s.p.panelDevices[s.ak]!.fuseSlot).toEqual({ row: 1, index: 3.5, manual: true });
    expect(previewPanelLayout(s.p, s.panelId).issues).toEqual([]);
    expect(() => s.run(movePanelDevice({ id: s.gd, row: 1, index: 0.5 }))).toThrow('Neplatná');
    const w = panelWiring(s.p, s.panelId, []);
    const box = panelScene(s.p, s.panelId, w).devices.find((d) => d.label === 'F AK1')!;
    expect(box.w).toBeCloseTo(8.75);
  });
});
