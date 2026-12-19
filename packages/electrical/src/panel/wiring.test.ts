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
  createPanel,
  duplicatePanelDevice,
  removePanelDevice,
  updatePanelDevice,
} from '../connection-commands';
import { setCircuitPhase } from '../wiring-commands';
import type { CircuitRow } from './circuits';
import { channelShare, panelConductors, poleShare } from './conductors';
import { channelGroups, channelSupply } from './supply';
import { layoutPanel, movePanelDevice, updateEnclosure } from './commands';
import {
  blindConductors,
  lowVoltageConductors,
  cableConductors,
  panelWiring,
  terminalBlock,
  terminalBodies,
} from './wiring';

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
  feederBlinds: [],
  feederLed: [],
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

describe('přívod a vývod jističe', () => {
  it('na propojce chrániče zespodu, s vlastním vodičem shora a vývod dole', () => {
    const s = setup();
    s.run(updateEnclosure({ panelId: s.panelId, rows: 2, modulesPerRow: 12 }));
    const fi = s.pd('rcd', 'FI01', { poles: 4 });
    const fa1 = s.pd('breaker', 'FA01', { rcdId: fi, phases: ['L1'] });
    const fa2 = s.pd('breaker', 'FA02', { rcdId: fi, phases: ['L1'] });
    const fr = s.pd('rcbo', 'FR01', { phases: ['L2'] });
    const gd = s.pd('dcSupply', 'GD1', { supplyId: fr, dcVoltageV: 24 });
    s.run(layoutPanel({ panelId: s.panelId }));
    s.run(movePanelDevice({ id: fa2, row: 1, index: 0 }));
    const w = panelWiring(s.p, s.panelId, [
      row('RP/FA01', fa1, { deviceIds: ['a' as Id], feederCables: ['CYKY-J 3×1,5'] }),
      row('RP/FA02', fa2, { deviceIds: ['b' as Id], feederCables: ['CYKY-J 3×1,5'] }),
    ]);
    const all = panelConductors(w, Object.values(s.p.panelDevices));
    const side = (id: Id, end: 'from' | 'to', use?: string) =>
      all.flatMap((c) => {
        const e = c[end];
        return e.at === 'device' && e.deviceId === id && (!use || c.use === use)
          ? [e.bottom ? 'dole' : 'nahoře']
          : [];
      });
    // FA01 na propojce: přívod zespodu, vývod nahoru ke svorkám
    expect(side(fa1, 'from', 'output')).toEqual(['nahoře']);
    // FA02 vodičem z chrániče: přívod nahoře, vývod dole
    expect(side(fa2, 'to', 'link')).toEqual(['nahoře']);
    expect(side(fa2, 'from', 'output')).toEqual(['dole']);
    // jistič s chráničem: přívod L i N nahoře, do zdroje L i N zdola
    expect(side(fr, 'to')).toEqual(['nahoře', 'nahoře']);
    expect(side(fr, 'from')).toEqual(['dole', 'dole']);
    expect(side(gd, 'to', 'link')).toEqual(['dole']);
  });
});

describe('N vývodů aktoru', () => {
  it('jde na N přípojnici chrániče, pod kterým je napájecí jistič', () => {
    const s = setup();
    const fi = s.pd('rcd', 'FI01');
    const fa = s.pd('breaker', 'FA01', { rcdId: fi });
    const fr = s.pd('rcbo', 'FR01');
    const ak1 = s.pd('knxActuator', 'AK1', { supplyId: fa });
    const ak2 = s.pd('knxActuator', 'AK2', { supplyId: fr });
    const ak3 = s.pd('knxActuator', 'AK3');
    const used = { deviceIds: ['a' as Id], feederCables: ['CYKY-J 4×1,5'], feederBlinds: [true] };
    const w = panelWiring(s.p, s.panelId, [
      row('RP/AK1.A', ak1, used),
      row('RP/AK2.A', ak2, used),
      row('RP/AK3.A', ak3, used),
    ]);
    expect(Object.fromEntries(w.terminals.map((g) => [g.label, g.nBar]))).toEqual({
      'AK1.A': fi,
      'AK2.A': 'device',
      'AK3.A': 'main',
    });
  });
});

describe('fáze vodičů v rozvaděči', () => {
  it('chránič 3F dostane všechny fáze, jističe pod ním svou; nezadaná fáze zůstane neznámá', () => {
    const s = setup();
    const fi = s.pd('rcd', 'FI01', { phases: ['L1', 'L2', 'L3'] });
    const fa1 = s.pd('breaker', 'FA01', { rcdId: fi, phases: ['L2'] });
    const fa2 = s.pd('breaker', 'FA02', { rcdId: fi, poles: 1 });
    const fa3 = s.pd('breaker', 'FA03', { poles: 3 });
    const ak = s.pd('knxActuator', 'AK1', { supplyId: fa1 });
    const fi1 = s.pd('rcd', 'FI02', { phases: ['L3'] });
    const fa4 = s.pd('breaker', 'FA04', { rcdId: fi1 });
    const fa5 = s.pd('breaker', 'FA05');
    s.run(setCircuitPhase({ panelDeviceId: fa5, channel: 1, phase: 'L1' }));
    expect(panelWiring(s.p, s.panelId, []).phases).toEqual({
      [fi]: ['L1', 'L2', 'L3'],
      [fa1]: ['L2'],
      [fa2]: [],
      [fa3]: ['L1', 'L2', 'L3'],
      [ak]: ['L2'],
      [fi1]: ['L3'],
      [fa4]: ['L3'],
      [fa5]: ['L1'],
    });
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
    expect(terminalBlock(['L', 'N', 'PE'], 'CYKY-J 3×6')).toBe('feedThrough');
    expect(terminalBlock(['L', 'N', 'PE'], 'CYKY-J 3×4')).toBe('lnpe');
    expect(terminalBlock(['L1', 'L2', 'L3', 'N', 'PE'], 'CYKY-J 5×2,5')).toBe('lnpe');
    expect(terminalBlock(['L1', 'L2', 'L3', 'N', 'PE'], 'CYKY-J 5×6')).toBe('feedThrough');
    expect(terminalBlock(['L1', 'L2', 'L3', 'PE'], 'CYKY-J 4×2,5')).toBe('feedThrough');
    expect(terminalBlock(['L', 'N'], 'CYKY-O 2×1,5')).toBe('feedThrough');
  });

  it('žaluzie: černá, hnědá, modrá a zelenožlutá mají každá svou svorku', () => {
    expect(blindConductors('CYKY-J 4×1,5')).toEqual(['BK', 'BN', 'N', 'PE']);
    expect(blindConductors('CYKY-J 5×1,5')).toEqual(['BK', 'BN', 'N', '1', 'PE']);
    expect(blindConductors(null)).toEqual(['BK', 'BN', 'N', 'PE']);
    expect(blindConductors('CYKY-J 3×1,5')).toBeNull();

    const s = setup();
    const typed = s.pd('knxActuator', 'AK1', { channelType: 'blind', channels: 4 });
    const untyped = s.pd('knxActuator', 'AK2', { channels: 4 });
    const fa = s.pd('breaker', 'FA01');
    const cable = { deviceIds: ['a' as Id], feederCables: ['CYKY-J 4×1,5'] };
    const w = panelWiring(s.p, s.panelId, [
      row('RP/AK1.A', typed, cable),
      // aktor bez zadaného druhu kanálů: rozhodne připojený motor žaluzie
      row('RP/AK2.A', untyped, { ...cable, feederBlinds: [true] }),
      row('RP/AK2.B', untyped, { ...cable, channel: 2, feederBlinds: [false] }),
      row('RP/FA01', fa, { ...cable, feederBlinds: [true] }),
    ]);
    const of = (label: string) => w.terminals.find((g) => g.label === label);
    for (const label of ['AK1.A', 'AK2.A'])
      expect(of(label)).toMatchObject({
        conductors: ['BK', 'BN', 'N', 'PE'],
        ownNPe: true,
        block: 'lnpe',
      });
    for (const label of ['AK2.B', 'FA01'])
      expect(of(label)).toMatchObject({ conductors: ['L', 'N', '1', 'PE'], ownNPe: false });
    // černá na průchozí svorce, hnědá s N a PE na patrové
    expect(terminalBodies(of('AK1.A')!)).toEqual([['BK'], ['BN', 'N', 'PE']]);
    expect(terminalBodies(of('FA01')!)).toEqual([['L'], ['1']]);
    // žaluzie 2 × (patrová + průchozí), ostatní 2 × (L a další žíla); N a PE na přípojnice
    expect(w.blocks).toEqual({ lnpe: 2, ll: 0, feedThrough: 6, fuse: 0 });
    // přímo na PE přípojnici: PEN, propojka na N, MET a PE z průchozích svorek; zbytek jde lištou
    expect([w.peCount, w.peRail]).toEqual([5, 2]);
  });

  it('žaluzie na univerzálním aktoru: každý směr z vlastního výstupu dvojice', () => {
    const s = setup();
    const ak = s.pd('knxActuator', 'AK1', { channelType: 'universal', channels: 8, place: true });
    const w = panelWiring(s.p, s.panelId, [
      { ...row('RP/AK1.D', ak, { deviceIds: ['a' as Id], feederBlinds: [true] }), channel: 4 },
    ]);
    const out = panelConductors(w, [s.p.panelDevices[ak]!]).filter((c) => c.use === 'output');
    // zapsaná na D, dvojice C a D = třetí a čtvrtá z osmi svorek
    expect(out.map((c) => [c.core, c.from.at === 'device' && c.from.share])).toEqual([
      ['BK', 2.5 / 8],
      ['BN', 3.5 / 8],
    ]);
  });

  it('malé napětí (žaluzie 24 V DC, LED): očíslované žíly bez N přípojnice', () => {
    expect(lowVoltageConductors('CYKY-O 2×1,5')).toEqual(['1', '2']);
    expect(lowVoltageConductors('CYKY-J 5×1,5')).toEqual(['1', '2', '3', '4', 'PE']);
    expect(lowVoltageConductors(null)).toEqual(['1', '2']);
    const s = setup();
    const ak = s.pd('knxActuator', 'AK1', { channelType: 'blindDc', channels: 4 });
    const w = panelWiring(s.p, s.panelId, [
      row('RP/AK1.A', ak, {
        deviceIds: ['a' as Id],
        feederCables: ['CYKY-O 2×1,5'],
        feederBlinds: [true],
      }),
    ]);
    expect(w.terminals[0]).toMatchObject({ conductors: ['1', '2'], block: 'feedThrough' });
    expect(w.nBars[0]!.count).toBe(1); // jen propojka z PE
  });

  it('LED aktor: kanály, V+ a GND; napájí ho zdroj 12/24 V a ten jeho jistič', () => {
    const s = setup();
    const fa = s.pd('breaker', 'FA01', { place: true, phases: ['L2'] });
    const gd = s.pd('dcSupply', 'GD1', { place: true, supplyId: fa, dcVoltageV: 24 });
    const led = s.pd('knxActuator', 'AK1', { channelType: 'ledCv', channels: 4, place: true });
    const w = panelWiring(s.p, s.panelId, [
      row('RP/AK1.A', led, {
        deviceIds: ['a' as Id],
        feederCables: [null],
        feederLed: [[1, 2, 4]],
      }),
    ]);
    // bez volby jediný zdroj v rozvaděči
    expect(w.links).toContainEqual({ from: gd, to: led, kind: 'dc' });
    expect(w.links).toContainEqual({ from: fa, to: gd, kind: 'supply' });
    expect(w.phases[gd]).toEqual(['L2']);
    expect(w.phases[led]).toEqual([]);
    // N zdroje na hlavní přípojnici: propojka z PE + zdroj
    expect(w.nBars[0]!.count).toBe(2);
    const all = panelConductors(w, Object.values(s.p.panelDevices));
    // ochranný vodič zdroje z přípojnice PE
    expect(w.supplyEarths).toEqual([gd]);
    expect(all.filter((c) => c.use === 'peFeed').map((c) => [c.core, c.ids])).toEqual([
      ['PE', [gd]],
    ]);
    const share = (e: (typeof all)[number]['from']) => (e.at === 'device' ? e.share * 6 : null);
    expect(all.filter((c) => c.link?.kind === 'dc').map((c) => [c.core, share(c.to)])).toEqual([
      ['V+', expect.closeTo(4.5)],
      ['GND', expect.closeTo(5.5)],
    ]);
    // společný plus pásku ze svorky V+, barvy z vybraných kanálů A, B, D
    expect(all.filter((c) => c.use === 'output').map((c) => [c.core, share(c.from)])).toEqual([
      ['V+', expect.closeTo(4.5)],
      ['2', expect.closeTo(0.5)],
      ['3', expect.closeTo(1.5)],
      ['4', expect.closeTo(3.5)],
    ]);
    // jistič přímo do LED aktoru nejde; se dvěma zdroji se nehádá
    expect(() => s.run(updatePanelDevice({ id: led, supplyId: fa }))).toThrow('zdroj 12/24 V');
    s.pd('dcSupply', 'GD2', { place: true });
    expect(panelWiring(s.p, s.panelId, []).links.some((l) => l.kind === 'dc')).toBe(false);
    s.run(updatePanelDevice({ id: led, supplyId: gd }));
    expect(panelWiring(s.p, s.panelId, []).links).toContainEqual({ from: gd, to: led, kind: 'dc' });
    // změna druhu kanálů zruší napájení, které už nedává smysl
    s.run(updatePanelDevice({ id: led, channelType: 'switch' }));
    expect(s.p.panelDevices[led]!.supplyId).toBeNull();
  });

  it('hlavní vypínač bez zadaných pólů je na všech fázích přívodu', () => {
    const s = setup();
    const q = s.pd('mainSwitch', 'Q01', { place: true });
    expect(panelWiring(s.p, s.panelId, []).phases[q]).toEqual(['L1', 'L2', 'L3']);
    const wires = () => {
      const w = panelWiring(s.p, s.panelId, []);
      return panelConductors(w, Object.values(s.p.panelDevices)).filter((c) => c.use === 'link');
    };
    expect(wires().map((c) => c.core)).toEqual(['L1', 'L2', 'L3']);
    // jednofázový přívod podle elektroměru: fázi nehádáme
    s.pd('meter', 'PM1', { poles: 1 });
    expect(panelWiring(s.p, s.panelId, []).phases[q]).toEqual([]);
  });

  it('duplikát přístroje má stejné nastavení, další volné označení a vlastní místo na liště', () => {
    const s = setup();
    const fi = s.pd('rcd', 'FI01', { place: true });
    const fa = s.pd('breaker', 'FA09', {
      place: true,
      characteristic: 'B',
      ratedCurrentA: 16,
      poles: 1,
      rcdId: fi,
      description: 'Lednice',
      feederCable: 'CYKY-J 3x2,5',
    });
    s.pd('breaker', 'FA10', { place: true });
    s.run(setCircuitPhase({ panelDeviceId: fa, phase: 'L2' }));
    const copy = 'COPY' as Id;
    s.run(duplicatePanelDevice({ id: fa, newId: copy }));
    const d = s.p.panelDevices[copy]!;
    expect(d).toMatchObject({
      label: 'FA11',
      characteristic: 'B',
      ratedCurrentA: 16,
      poles: 1,
      rcdId: fi,
      origin: 'manual',
      // popis a kabel patří ke konkrétnímu vývodu
      description: null,
      feederCable: null,
    });
    expect(d.slot).not.toBeNull();
    expect(d.slot).not.toEqual(s.p.panelDevices[fa]!.slot);
    expect(Object.values(s.p.circuits).find((c) => c.panelDeviceId === copy)?.phase).toBe('L2');
    // aktor: kanály i proud kanálu; vlastní označení bez čísla dostane výchozí
    const ak = s.pd('knxActuator', 'Obývák', {
      channelType: 'ledCv',
      channels: 4,
      channelMaxA: 4,
    });
    s.run(duplicatePanelDevice({ id: ak, newId: 'AK' as Id }));
    expect(s.p.panelDevices['AK' as Id]).toMatchObject({
      label: 'AK1',
      channelType: 'ledCv',
      channels: 4,
      channelMaxA: 4,
      slot: null,
    });
  });

  it('sběrnice KNX propojí zdroj se všemi účastníky v rozvaděči', () => {
    const s = setup();
    const ak = s.pd('knxActuator', 'AK1', { channels: 8, place: true });
    const bi = s.pd('knxBinaryInput', 'BI1', { channels: 4, place: true });
    s.pd('breaker', 'FA01', { place: true });
    const gk = s.pd('knxPsu', 'GK1', { place: true });
    const w = panelWiring(s.p, s.panelId, []);
    expect(w.buses).toEqual([{ lineId: null, ids: [gk, ak, bi] }]);
    const bus = panelConductors(w, Object.values(s.p.panelDevices)).filter((c) => c.use === 'bus');
    expect(bus.map((c) => c.ids)).toEqual([
      [gk, ak],
      [gk, bi],
    ]);
  });

  it('zdroj KNX na 230 V: L z jističe, N a PE z přípojnic', () => {
    const s = setup();
    const fa = s.pd('breaker', 'FA01', { place: true, phases: ['L3'] });
    const gk = s.pd('knxPsu', 'GK1', { place: true });
    const before = panelWiring(s.p, s.panelId, []);
    expect(before.links.some((l) => l.to === gk)).toBe(false);
    s.run(updatePanelDevice({ id: gk, supplyId: fa }));
    const w = panelWiring(s.p, s.panelId, []);
    expect(w.links).toContainEqual({ from: fa, to: gk, kind: 'supply' });
    expect(w.nBars[0]!.count).toBe(before.nBars[0]!.count + 1);
    expect(w.peCount).toBe(before.peCount + 1);
    const ends = panelConductors(w, Object.values(s.p.panelDevices)).flatMap((c) =>
      c.to.at === 'device' && c.to.deviceId === gk ? [[c.core, c.to.share, c.to.bottom]] : [],
    );
    expect(ends).toEqual([
      ['L3', 1 / 8, true],
      ['N', 3 / 8, true],
      ['PE', 5 / 8, true],
    ]);
  });

  it('řadové svorky skupiny: náhradní žíla zvlášť, velký průřez bez patrových svorek', () => {
    const g = { conductors: ['BK', 'BN', 'N', '1', 'PE'], ownNPe: true };
    expect(terminalBodies({ ...g, block: 'lnpe' })).toEqual([['BK'], ['1'], ['BN', 'N', 'PE']]);
    expect(terminalBodies({ ...g, block: 'feedThrough' })).toHaveLength(5);
    expect(terminalBodies({ conductors: ['L', 'N', 'PE'], ownNPe: true, block: 'lnpe' })).toEqual([
      ['L', 'N', 'PE'],
    ]);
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
        block: 'lnpe',
        nBar: 'main',
        ownNPe: true,
      },
      {
        panelDeviceId: fa1,
        channel: 1,
        circuit: 'RP/FA01',
        label: 'FA01.2',
        cable: null,
        conductors: ['L', 'N', 'PE'],
        block: 'lnpe',
        nBar: 'main',
        ownNPe: true,
      },
      {
        panelDeviceId: fa3,
        channel: 1,
        circuit: 'RP/FA03',
        label: 'FA03',
        cable: 'CYKY-J 5×4',
        conductors: ['L1', 'L2', 'L3', 'N', 'PE'],
        block: 'lnpe',
        nBar: 'main',
        ownNPe: true,
      },
    ]);
    // L/N/PE kabel do 4 mm² → jedna patrová svorka, 3F kabel k ní navíc svorku pro L2 a L3
    expect(terminalBodies(w.terminals[2]!)).toEqual([
      ['L1', 'N', 'PE'],
      ['L2', 'L3'],
    ]);
    expect(w.blocks).toEqual({ lnpe: 3, ll: 1, feedThrough: 0, fuse: 0 });
    // přímo na PE přípojnici: PEN, propojka na N, MET a PE z průchozích svorek; zbytek jde lištou
    expect([w.peCount, w.peRail]).toEqual([3, 3]);
    expect(w.nBars).toEqual([{ id: 'main', label: 'N', count: 4 }]);
  });
});

describe('přívodní svorky', () => {
  it('hlavní rozvaděč v TN-C-S: L1–L3 a PEN, rozdělení na N a PE, MET', () => {
    const s = setup();
    expect(panelWiring(s.p, s.panelId, []).incoming).toEqual({
      source: null,
      conductors: ['L1', 'L2', 'L3', 'PEN'],
      penSplit: true,
      met: true,
    });
    s.pd('mainSwitch', 'Q1', { poles: 2 });
    expect(panelWiring(s.p, s.panelId, []).incoming.conductors).toEqual(['L', 'PEN']);
  });

  it('TT: L a N, PE z uzemnění přes MET; TN-S: L, N, PE', () => {
    const s = setup();
    expect(panelWiring({ ...s.p, network: 'TT' }, s.panelId, []).incoming).toMatchObject({
      conductors: ['L1', 'L2', 'L3', 'N'],
      penSplit: false,
      met: true,
    });
    expect(panelWiring({ ...s.p, network: 'TN-S' }, s.panelId, []).incoming.conductors).toEqual([
      'L1',
      'L2',
      'L3',
      'N',
      'PE',
    ]);
  });

  it('podružný rozvaděč: přívod s N a PE z vývodu, bez rozdělení a MET', () => {
    const s = setup();
    const fa = s.pd('breaker', 'FA30', { poles: 3 });
    const p = {
      ...s.p,
      panels: { ...s.p.panels, [s.panelId]: { ...s.p.panels[s.panelId]!, feedDeviceId: fa } },
    };
    expect(panelWiring(p, s.panelId, []).incoming).toMatchObject({
      conductors: ['L1', 'L2', 'L3', 'N', 'PE'],
      penSplit: false,
      met: false,
    });
  });
});

describe('N přípojnice podle chráničů', () => {
  it('N obvodů pod chráničem na N svorkovnici chrániče, RCBO přímo z přístroje', () => {
    const s = setup();
    const fi = s.pd('rcd', 'FI01');
    const fa1 = s.pd('breaker', 'FA01', { rcdId: fi });
    const fa2 = s.pd('breaker', 'FA02');
    const fa3 = s.pd('rcbo', 'FA03');
    const w = panelWiring(s.p, s.panelId, [
      row('RP/FA01', fa1, { deviceIds: ['a' as Id, 'b' as Id], feederCables: [null, null] }),
      row('RP/FA02', fa2, { deviceIds: ['c' as Id] }),
      row('RP/FA03', fa3, { deviceIds: ['d' as Id] }),
    ]);
    expect(w.terminals.map((g) => [g.label, g.nBar])).toEqual([
      ['FA01.1', fi],
      ['FA01.2', fi],
      ['FA02', 'main'],
      ['FA03', 'device'],
    ]);
    // vstupní N dostává chránič i jistič s chráničem z hlavní N přípojnice, jistič ne
    expect(w.neutralFeeds).toEqual([
      { id: fi, bar: 'main' },
      { id: fa3, bar: 'main' },
    ]);
    expect(w.nBars).toEqual([
      // propojka z PE, jeden vývod a vstupní N chrániče a RCBO
      { id: 'main', label: 'N', count: 4 },
      // N z chrániče a dva vývody
      { id: fi, label: 'N FI01', count: 3 },
    ]);
    // přímo na PE přípojnici: PEN, propojka na N, MET a PE z průchozích svorek; zbytek jde lištou
    expect([w.peCount, w.peRail]).toEqual([3, 4]);
  });
});

describe('jistič s chráničem pod chráničem', () => {
  it('L i vstupní N vedou z chrániče, N vývodu zůstane u přístroje', () => {
    const s = setup();
    const fi = s.pd('rcd', 'FI01', { phases: ['L1'], place: true });
    const fa = s.pd('rcbo', 'FA06', { rcdId: fi, phases: ['L1'], place: true });
    const build = () =>
      panelWiring(s.p, s.panelId, [row('RP/FA06', fa, { deviceIds: ['a' as Id] })]);
    const w = build();
    expect(w.links.filter((l) => l.to === fa)).toEqual([{ from: fi, to: fa, kind: 'wire' }]);
    expect(w.neutralFeeds).toContainEqual({ id: fa, bar: fi });
    expect(w.terminals[0]!.nBar).toBe('device');
    // N přípojnice chrániče: N z chrániče a vstup RCBO; hlavní: propojka z PE a vstup chrániče
    expect(w.nBars.map((b) => b.count)).toEqual([2, 2]);
    const wires = panelConductors(
      w,
      [fi, fa].map((id) => s.p.panelDevices[id]!),
    ).filter((c) => c.ids.at(-1) === fa && (c.use === 'link' || c.use === 'nFeed'));
    expect(wires.map((c) => [c.use, c.from.at === 'bar' ? 'bar' : 'device', c.to])).toEqual([
      ['link', 'device', { at: 'device', deviceId: fa, bottom: false, share: 0.25 }],
      ['nFeed', 'bar', { at: 'device', deviceId: fa, bottom: false, share: 0.75 }],
    ]);
    // zpět na přívod
    s.run(updatePanelDevice({ id: fa, rcdId: null }));
    const main = build();
    expect(main.links.filter((l) => l.to === fa)).toEqual([{ from: null, to: fa, kind: 'wire' }]);
    expect(main.neutralFeeds).toContainEqual({ id: fa, bar: 'main' });
  });
});

describe('žaluziový aktor s jističem u každého kanálu (JM 8 T)', () => {
  const build = (channelSupplies?: (fa1: Id, fa2: Id) => (Id | null)[]) => {
    const s = setup();
    const fa1 = s.pd('rcbo', 'FA14', { ratedCurrentA: 6, phases: ['L1'], place: true });
    const fa2 = s.pd('rcbo', 'FA15', { ratedCurrentA: 6, phases: ['L2'], place: true });
    const ak = s.pd('knxActuator', 'AK1', {
      channelType: 'blind',
      channels: 8,
      supplyId: fa1,
      place: true,
    });
    s.run(
      updatePanelDevice({
        id: ak,
        channelSupplies: channelSupplies?.(fa1, fa2) ?? [
          null,
          null,
          null,
          null,
          fa2,
          fa2,
          fa2,
          fa2,
        ],
      }),
    );
    const cable = { deviceIds: ['a' as Id], feederCables: ['CYKY-J 5×1,5'] };
    const w = panelWiring(s.p, s.panelId, [
      row('RP/AK1.A', ak, cable),
      row('RP/AK1.E', ak, { ...cable, channel: 5 }),
    ]);
    return { s, fa1, fa2, ak, w };
  };

  it('kanál napájí jeho jistič, bez něj jistič aktoru', () => {
    const { s, fa1, fa2, ak } = build();
    const pd = s.p.panelDevices[ak]!;
    expect([1, 4, 5, 8].map((c) => channelSupply(s.p, pd, c)?.id)).toEqual([fa1, fa1, fa2, fa2]);
    expect(channelGroups(s.p, pd).map((g) => [g.channels, g.supply?.id])).toEqual([
      [[1, 2, 3, 4], fa1],
      [[5, 6, 7, 8], fa2],
    ]);
  });

  it('kanály se stejným jističem nemusí jít po sobě', () => {
    const { s, fa1, fa2, ak } = build((_, fa2) => [fa2, null, fa2]);
    expect(
      channelGroups(s.p, s.p.panelDevices[ak]!).map((g) => [g.channels, g.supply?.id]),
    ).toEqual([
      [[1, 3], fa2],
      [[2, 4, 5, 6, 7, 8], fa1],
    ]);
  });

  it('elektronika L/N dole z jističe aktoru, L kanálů z jejich jističe, N vývodů z jističe kanálu', () => {
    const { fa1, fa2, ak, w } = build();
    expect(w.links.filter((l) => l.to === ak)).toEqual([
      { from: fa1, to: ak, kind: 'supply' },
      { from: fa1, to: ak, kind: 'supply', channels: [1, 2, 3, 4] },
      { from: fa2, to: ak, kind: 'supply', channels: [5, 6, 7, 8] },
    ]);
    expect(w.supplyNeutrals).toContainEqual({ id: ak, bar: 'device', breakerId: fa1 });
    const of = (label: string) => w.terminals.find((g) => g.label === label)!;
    expect([of('AK1.A').supplyId, of('AK1.E').supplyId]).toEqual([fa1, fa2]);
    expect(w.phases[ak]).toEqual(['L1']);
  });

  it('vodiče: přívod na L prvního kanálu, propojky L–L, ▲ a ▼ vedle L, N od jističe kanálu', () => {
    const { s, fa1, fa2, ak, w } = build();
    const devs = [fa1, fa2, ak].map((id) => s.p.panelDevices[id]!);
    const pd = s.p.panelDevices[ak]!;
    const all = panelConductors(w, devs);
    const at = (e: (typeof all)[number]['from']) =>
      e.at === 'device' ? [e.deviceId, e.bottom, +e.share.toFixed(4)] : [e.at];
    const L = (c: number) => +channelShare(w, pd, c, 1, 3).toFixed(4);
    const links = all.filter((c) => c.use === 'link' && c.ids.includes(ak));
    expect(links.map((c) => [at(c.from), at(c.to), c.core])).toEqual([
      // napájení elektroniky dole vlevo
      [[fa1, true, 0.25], [ak, true, +poleShare(w, pd, 'L').toFixed(4)], 'L1'],
      [[fa1, true, 0.25], [ak, false, L(1)], 'L1'],
      [[ak, false, L(1)], [ak, false, L(2)], 'L1'],
      [[ak, false, L(2)], [ak, false, L(3)], 'L1'],
      [[ak, false, L(3)], [ak, false, L(4)], 'L1'],
      [[fa2, true, 0.25], [ak, false, L(5)], 'L2'],
      [[ak, false, L(5)], [ak, false, L(6)], 'L2'],
      [[ak, false, L(6)], [ak, false, L(7)], 'L2'],
      [[ak, false, L(7)], [ak, false, L(8)], 'L2'],
    ]);
    const out = all.filter((c) => c.use === 'output');
    expect(out.map((c) => [c.group!.label, c.core, at(c.from)])).toEqual([
      ['AK1.A', 'BK', [ak, false, +channelShare(w, pd, 1, 0, 3).toFixed(4)]],
      ['AK1.A', 'BN', [ak, false, +channelShare(w, pd, 1, 2, 3).toFixed(4)]],
      ['AK1.A', 'N', [fa1, true, 0.75]],
      ['AK1.E', 'BK', [ak, false, +channelShare(w, pd, 5, 0, 3).toFixed(4)]],
      ['AK1.E', 'BN', [ak, false, +channelShare(w, pd, 5, 2, 3).toFixed(4)]],
      ['AK1.E', 'N', [fa2, true, 0.75]],
    ]);
    // N elektroniky ze svorky N jističe aktoru
    expect(
      all.filter((c) => c.use === 'nFeed' && c.ids.includes(ak)).map((c) => [at(c.from), at(c.to)]),
    ).toEqual([
      [
        [fa1, true, 0.75],
        [ak, true, +poleShare(w, pd, 'N').toFixed(4)],
      ],
    ]);
  });

  it('bez vlastních jističů napájí jistič aktoru elektroniku i všechny kanály', () => {
    const { fa1, ak, w, s } = build(() => []);
    expect(s.p.panelDevices[ak]!.channelSupplies).toBeUndefined();
    expect(w.links.filter((l) => l.to === ak)).toEqual([
      { from: fa1, to: ak, kind: 'supply' },
      { from: fa1, to: ak, kind: 'supply', channels: [1, 2, 3, 4, 5, 6, 7, 8] },
    ]);
  });

  it('příkaz hlídá jističe kanálů; smazání jističe vrátí kanály k jističi aktoru', () => {
    const { s, fa2, ak } = build();
    const bad = (channelSupplies: unknown) => () =>
      s.run(updatePanelDevice({ id: ak, channelSupplies } as never));
    expect(bad([null, ak])).toThrow('jistič');
    // nad počet kanálů a koncové prázdné položky se zahodí
    s.run(updatePanelDevice({ id: ak, channelSupplies: [fa2, null, ...Array(8).fill(fa2)] }));
    expect(s.p.panelDevices[ak]!.channelSupplies).toEqual([
      fa2,
      null,
      fa2,
      fa2,
      fa2,
      fa2,
      fa2,
      fa2,
    ]);
    s.run(updatePanelDevice({ id: ak, channels: 2 }));
    expect(s.p.panelDevices[ak]!.channelSupplies).toEqual([fa2]);
    // jiný než žaluziový aktor jističe kanálů nemá
    s.run(updatePanelDevice({ id: ak, channelType: 'switch' }));
    expect(s.p.panelDevices[ak]!.channelSupplies).toBeUndefined();
    s.run(updatePanelDevice({ id: ak, channelType: 'blind', channels: 8 }));
    s.run(updatePanelDevice({ id: ak, channelSupplies: [null, fa2] }));
    s.run(removePanelDevice({ id: fa2 }));
    expect(s.p.panelDevices[ak]!.channelSupplies).toBeUndefined();
  });
});
