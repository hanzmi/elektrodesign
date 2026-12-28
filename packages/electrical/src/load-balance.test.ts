import { type CatalogItem, DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type Id,
  type LinePhase,
  type Project,
  type SocketLoadType,
  LINE_PHASES,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  updateProjectSettings,
} from '@ed/core';
import { createAssembly, placeDevice, updateDevice } from '@ed/geometry';
import { loadBuiltinProfile } from '@ed/rules';
import { describe, expect, it } from 'vitest';
import { setCableSizing } from './cable-sizing';
import {
  addPanelDevice,
  connectDevice,
  createPanel,
  duplicatePanelDevice,
} from './connection-commands';
import { collectFindings } from './findings';
import {
  loadReport,
  mainBreakerFor,
  proposePhaseBalance,
  setCircuitLoad,
  setLoadSettings,
  setPanelDemandFactor,
} from './load-balance';
import { setPanelFeed } from './panel/commands';
import { breakerLoad } from './proposal';
import { setCircuitPhase } from './wiring-commands';

const base = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
/** Testovací příkony, ne hodnoty z normy. */
const watts: Record<string, number> = {
  'GEN-ZAS-1': 2000,
  'GEN-SV-STROP': 100,
  'GEN-ZAS400-16': 9000,
};
const itemOf = (code: string): CatalogItem | null => {
  const i = base.get(code) ?? null;
  return i?.electrical && watts[code]
    ? { ...i, electrical: { ...i.electrical, powerW: watts[code] } }
    : i;
};
const profile = loadBuiltinProfile('CZ-2026-12');

function setup() {
  const ids = createSeededIdGenerator(95);
  let p: Project = createProject({ name: 'B' }, ids);
  const run = (c: Command, actor: 'user' | 'automation' = 'user') =>
    (p = execute(p, c, { ids, actor }).state);
  run(addFloor({ name: '1.NP' }));
  let x = 0;
  const place = (code: string) => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId: p.floorOrder[0]!,
        catalogCode: code,
        placement: { kind: 'free', x: (x += 500), y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: 300,
      }),
    );
    return id;
  };
  const panel = (label: string) => {
    const id = ids.next();
    run(createPanel({ id, deviceId: place('GEN-RZV'), label }));
    return id;
  };
  const pd = (panelId: Id, label: string, extra: object = {}) => {
    const id = ids.next();
    run(addPanelDevice({ id, panelId, kind: 'breaker', label, poles: 1, ...extra }));
    return id;
  };
  const connect = (code: string, panelDeviceId: Id) => {
    const id = place(code);
    run(connectDevice({ deviceId: id, to: { kind: 'panelDevice', panelDeviceId, channel: 1 } }));
    return id;
  };
  /** Obvod se zadaným příkonem; fázi zapisuje automatika, aby šla měnit. */
  const load = (panelId: Id, label: string, w: number, phase: LinePhase | '3f' | null = 'L1') => {
    const id = pd(panelId, label, { poles: phase === '3f' ? 3 : 1 });
    if (phase) run(setCircuitPhase({ panelDeviceId: id, phase }), 'automation');
    run(setCircuitLoad({ panelDeviceId: id, installedW: w }));
    return id;
  };
  return {
    get p() {
      return p;
    },
    ids,
    run,
    place,
    panel,
    pd,
    connect,
    load,
    report: () => loadReport(p, { itemOf }),
    balance: () => proposePhaseBalance(p, { itemOf, ids }),
    circuit: (id: Id) => loadReport(p, { itemOf }).circuits.find((c) => c.panelDeviceId === id)!,
  };
}

describe('instalovaný a soudobý příkon', () => {
  it('soudobost podle druhu spotřeby, vlastní soudobost obvodu a smíšený obvod', () => {
    const s = setup();
    const rh = s.panel('RH');
    const sockets = s.pd(rh, 'FA01');
    s.connect('GEN-ZAS-1', sockets);
    s.connect('GEN-ZAS-1', sockets);
    const mixed = s.pd(rh, 'FA02');
    s.connect('GEN-ZAS-1', mixed);
    s.connect('GEN-SV-STROP', mixed);
    expect(s.circuit(sockets)).toMatchObject({ installedW: 4000, demandW: 4000, demandFactor: 1 });
    expect(s.circuit(sockets).gaps).toContain('demandFactor');

    s.run(setLoadSettings({ demand: { socket: 0.5, lighting: 0.8 } }));
    expect(s.circuit(sockets)).toMatchObject({ installedW: 4000, demandW: 2000, gaps: ['phase'] });
    // 2000 × 0,5 + 100 × 0,8
    expect(s.circuit(mixed).installedW).toBe(2100);
    expect(s.circuit(mixed).demandW).toBeCloseTo(1080, 9);
    s.run(setCircuitLoad({ panelDeviceId: sockets, demandFactor: 0.25 }));
    expect(s.circuit(sockets).demandW).toBe(1000);
    s.run(setCircuitLoad({ panelDeviceId: sockets, installedW: 3000 }));
    expect(s.circuit(sockets)).toMatchObject({ installedW: 3000, demandW: 750, declared: true });
    s.run(setCircuitLoad({ panelDeviceId: sockets, installedW: null, demandFactor: null }));
    expect(s.circuit(sockets).demandW).toBe(2000);
  });

  it('typ zatížení zásuvky: příkon i soudobost podle typu, hnízdo se stejným typem jednou', () => {
    const s = setup();
    s.run(setLoadSettings({ demand: { socket: 0.9 } }));
    const fa = s.pd(s.panel('RH'), 'FA01');
    const [a, b, c] = [1, 2, 3].map(() => s.connect('GEN-ZAS-2', fa));
    s.run(createAssembly({ deviceIds: [a!, b!], orientation: 'horizontal', pitchMm: 71 }));
    const type = (id: Id, socketLoad: SocketLoadType | null) =>
      s.run(updateDevice({ id, socketLoad }));
    type(a!, 'hotDrinks');
    type(b!, 'hotDrinks');
    expect(s.circuit(fa)).toMatchObject({ installedW: 3600, unknown: 1 });
    expect(s.circuit(fa).demandW).toBeCloseTo(1080, 9);
    expect(s.circuit(fa).gaps).toEqual(expect.arrayContaining(['power', 'estimate']));

    // různé typy v hnízdě a samostatná zásuvka se sčítají: 3600 × 0,3 + 500 × 0,6 + 100 × 0,1
    type(b!, 'media');
    type(c!, 'unused');
    expect(s.circuit(fa)).toMatchObject({ installedW: 4200, unknown: 0 });
    expect(s.circuit(fa).demandW).toBeCloseTo(1390, 9);
    expect(breakerLoad(s.p, s.p.panelDevices[fa]!, itemOf).watts).toBeCloseTo(1390, 9);

    // odhad hlavní jistič nepotvrdí ani nevyvrátí
    s.run(setCableSizing({ powerFactor: 1 }));
    s.run(setCircuitPhase({ panelDeviceId: fa, phase: 'L1' }));
    for (const mainBreakerA of [2, 25]) {
      s.run(updateProjectSettings({ mainBreakerA }));
      expect(s.report().main.status).toBe('unknown');
    }
    // hodnoty zadané u obvodu mají přednost před odhadem
    s.run(setCircuitLoad({ panelDeviceId: fa, installedW: 2000, demandFactor: 0.5 }));
    expect(s.circuit(fa)).toMatchObject({ demandW: 1000, gaps: [] });
    s.run(setCircuitLoad({ panelDeviceId: fa, installedW: null, demandFactor: null }));
    type(a!, null);
    expect(s.circuit(fa)).toMatchObject({ installedW: 600, unknown: 1 });
  });

  it('chybějící příkon se nedosazuje a nepřipojený prvek se přizná', () => {
    const s = setup();
    const fa = s.pd(s.panel('RH'), 'FA01');
    s.connect('GEN-ZAS-2', fa);
    const loose = s.place('GEN-ZAS-1');
    const r = s.report();
    expect(r.circuits[0]).toMatchObject({ installedW: 0, unknown: 1, gaps: ['power'] });
    expect(r.unconnected).toEqual([loose]);
    expect(r.main.gaps).toEqual(expect.arrayContaining(['power', 'unconnected', 'powerFactor']));
    expect(r.main.recommendedA).toBeNull();
  });

  it('podružné rozvaděče: součet přes stupně, každý se svou soudobostí', () => {
    const s = setup();
    const rh = s.panel('RH');
    const rp = s.panel('RP');
    const rg = s.panel('RG');
    const toRp = s.pd(rh, 'FA10', { poles: 3 });
    const toRg = s.pd(rp, 'FA11', { poles: 3 });
    s.run(setPanelFeed({ panelId: rp, feedDeviceId: toRp }));
    s.run(setPanelFeed({ panelId: rg, feedDeviceId: toRg }));
    s.load(rh, 'FA01', 1000, 'L1');
    s.load(rp, 'FA02', 2000, 'L2');
    s.load(rg, 'FA03', 6000, '3f');
    s.run(setPanelDemandFactor({ panelId: rg, demandFactor: 0.5 }));
    s.run(setPanelDemandFactor({ panelId: rp, demandFactor: 0.8 }));
    const of = (label: string) => s.report().panels.find((n) => n.label === label)!;
    expect(of('RG')).toMatchObject({ installedW: 6000, demandW: 3000, parentId: rp });
    // (2000 + 3000) × 0,8
    expect(of('RP')).toMatchObject({ installedW: 8000, demandW: 4000 });
    expect(of('RH')).toMatchObject({ installedW: 9000, demandW: 5000 });
    expect(s.report().building).toMatchObject({
      installedW: 9000,
      installed: { L1: 3000, L2: 4000, L3: 2000 },
      demand: { L1: 1800, L2: 2400, L3: 800 },
    });
    // soudobost chybí jen obvodu bez jakéhokoli součinitele nad sebou
    expect(s.report().circuits.map((c) => [c.circuit, c.gaps])).toEqual([
      ['RG/FA03', []],
      ['RH/FA01', ['demandFactor']],
      ['RP/FA02', []],
    ]);
  });

  it('pod jednofázovým přívodem jde vše na jeho fázi a nic se nepřesouvá', () => {
    const s = setup();
    const rh = s.panel('RH');
    const rg = s.panel('RG');
    const feed = s.pd(rh, 'FA10');
    s.run(setCircuitPhase({ panelDeviceId: feed, phase: 'L3' }));
    s.run(setPanelFeed({ panelId: rg, feedDeviceId: feed }));
    s.load(rg, 'FA01', 1000, 'L1');
    s.load(rg, 'FA02', 1000, 'L2');
    expect(s.report().building.demand).toEqual({ L1: 0, L2: 0, L3: 2000 });
    expect(s.balance().fixed.map((c) => c.fixed)).toEqual(['feed', 'feed']);
    expect(s.balance().changes).toEqual([]);
  });

  it('přívod bez vývodu a třífázový obvod s jednofázovými prvky jsou neúplné', () => {
    const s = setup();
    const rh = s.panel('RH');
    const fa = s.pd(rh, 'FA01', { poles: 3 });
    s.connect('GEN-ZAS-1', fa);
    expect(s.circuit(fa).gaps).toContain('phaseSplit');
    const three = s.pd(rh, 'FA02', { poles: 3 });
    s.connect('GEN-ZAS400-16', three);
    expect(s.circuit(three)).toMatchObject({ phase: '3f', installedW: 9000 });
    expect(s.circuit(three).gaps).not.toContain('phaseSplit');
  });
});

describe('hlavní jistič', () => {
  it('ověřené body: vztah ERÚ a řada a mez 1×25 A z podmínek ČEZ', () => {
    // ERÚ: EPH1f = P/230 × 1000, EPH3f = P/(400·√3) × 1000; ČEZ: do 5,5 kW stačí 1×25 A
    expect(mainBreakerFor(5500 / 230)).toBe(25);
    const s = setup();
    const rh = s.panel('RH');
    s.run(setCableSizing({ powerFactor: 1 }));
    s.load(rh, 'FA01', 17000, '3f');
    const { main } = s.report();
    // 17 kW: 24,54 A podle ERÚ; 230 V místo 400/√3 dělá 0,4 %
    expect(main.loadA! / (17000 / (400 * Math.sqrt(3)))).toBeCloseTo(1, 2);
    expect(main.recommendedA).toBe(25);
    expect([24.9, 25, 25.1, 125, 126].map(mainBreakerFor)).toEqual([25, 25, 32, 125, null]);
  });

  it('ručně spočítaný dům s garáží', () => {
    const s = setup();
    const rh = s.panel('RH');
    const rg = s.panel('RG');
    s.run(setPanelFeed({ panelId: rg, feedDeviceId: s.pd(rh, 'FA20', { poles: 3 }) }));
    s.run(setCableSizing({ powerFactor: 0.95 }));
    s.run(setLoadSettings({ demand: { fixed: 0.6 }, reservePct: 10 }));
    s.load(rh, 'FA01', 7500, '3f'); // varná deska
    s.load(rh, 'FA02', 3000, 'L1');
    s.load(rh, 'FA03', 2000, 'L2');
    s.load(rh, 'FA04', 1000, 'L3');
    s.load(rg, 'FA05', 11000, '3f'); // nabíječka
    s.load(rg, 'FA06', 1500, 'L1');
    s.run(setPanelDemandFactor({ panelId: rg, demandFactor: 0.8 }));
    const r = s.report();
    expect(r.building.installedW).toBe(26000);
    // L1: (2500 + 3000)·0,6 + (3666,67 + 1500)·0,6·0,8 = 3300 + 2480
    expect(r.building.demand.L1).toBeCloseTo(5780, 6);
    expect(r.building.demand.L2).toBeCloseTo(4460, 6);
    expect(r.building.demand.L3).toBeCloseTo(3860, 6);
    // 5780 / (230 · 0,95) = 26,4531 A, s rezervou 29,0984 A
    expect(r.main.loadA).toBeCloseTo(26.4531, 3);
    expect(r.main.requiredA).toBeCloseTo(29.0984, 3);
    expect(r.main).toMatchObject({ recommendedA: 32, gaps: [], status: 'unknown' });
    s.run(updateProjectSettings({ mainBreakerA: 25 }));
    expect(s.report().main.status).toBe('over');
    expect(
      collectFindings(s.p, { itemOf, profile }).filter((f) => f.code === 'mainBreakerOver'),
    ).toHaveLength(1);
    s.run(updateProjectSettings({ mainBreakerA: 32 }));
    expect(s.report().main.status).toBe('ok');
  });

  it('bez soudobosti vyhoví jen s plným příkonem, překročení netvrdí', () => {
    const s = setup();
    const rh = s.panel('RH');
    s.run(setCableSizing({ powerFactor: 1 }));
    s.load(rh, 'FA01', 5000, 'L1');
    s.run(updateProjectSettings({ mainBreakerA: 25 }));
    expect(s.report().main).toMatchObject({ status: 'ok', gaps: ['demandFactor'] });
    s.run(updateProjectSettings({ mainBreakerA: 16 }));
    expect(s.report().main.status).toBe('unknown');
    s.run(setPanelDemandFactor({ panelId: rh, demandFactor: 1 }));
    expect(s.report().main.status).toBe('over');
    // obvod bez fáze by proud mohl zvýšit
    s.run(updateProjectSettings({ mainBreakerA: 25 }));
    s.load(rh, 'FA02', 100, null);
    expect(s.report().main.status).toBe('unknown');
  });
});

describe('vyvážení fází', () => {
  it('rozloží obvody, přiřadí chybějící fázi a ukáže stav před a po', () => {
    const s = setup();
    const rh = s.panel('RH');
    for (const [i, w] of [3000, 3000, 3000].entries()) s.load(rh, `FA0${i + 1}`, w, 'L1');
    const none = s.load(rh, 'FA04', 300, null);
    const r = s.balance();
    expect(r.before.building.demand).toEqual({ L1: 9000, L2: 0, L3: 0 });
    expect(Object.values(r.after.building.demand).sort()).toEqual([3000, 3000, 3300]);
    expect(r.changes).toHaveLength(3);
    expect(r.changes.find((c) => c.panelDeviceId === none)!.from).toBeNull();
    // čistý výpočet; podruhé už není co měnit
    expect(s.report().building.demand.L1).toBe(9000);
    for (const c of r.commands) s.run(c, 'automation');
    expect(s.balance().commands).toEqual([]);
  });

  it('nesáhne na ruční, zamčené, vícefázové ani přístrojem určené obvody', () => {
    const s = setup();
    const rh = s.panel('RH');
    const manual = s.load(rh, 'FA01', 3000, null);
    s.run(setCircuitPhase({ panelDeviceId: manual, phase: 'L1' }));
    const locked = s.load(rh, 'FA02', 3000, 'L1');
    const lockedDevice = s.load(rh, 'FA03', 3000, 'L1');
    const three = s.load(rh, 'FA04', 3000, '3f');
    const device = s.pd(rh, 'FA05', { phases: ['L1'] });
    const two = s.pd(rh, 'FA06', { phases: ['L1', 'L2'], poles: 2 });
    for (const x of [device, two]) s.run(setCircuitLoad({ panelDeviceId: x, installedW: 3000 }));
    const fi = s.ids.next();
    s.run(addPanelDevice({ id: fi, panelId: rh, kind: 'rcd', label: 'FI1', phases: ['L1'] }));
    const rcd = s.pd(rh, 'FA07', { rcdId: fi });
    s.run(setCircuitLoad({ panelDeviceId: rcd, installedW: 3000 }));
    const free = s.load(rh, 'FA08', 1000, 'L1');
    const lockedCircuit = Object.values(s.p.circuits).find((c) => c.panelDeviceId === locked)!;
    const p: Project = {
      ...s.p,
      circuits: { ...s.p.circuits, [lockedCircuit.id]: { ...lockedCircuit, locked: true } },
      panelDevices: {
        ...s.p.panelDevices,
        [lockedDevice]: { ...s.p.panelDevices[lockedDevice]!, locked: true },
      },
    };
    const r = proposePhaseBalance(p, { itemOf, ids: s.ids });
    expect(Object.fromEntries(r.fixed.map((c) => [c.panelDeviceId, c.fixed]))).toEqual({
      [manual]: 'manual',
      [locked]: 'locked',
      [lockedDevice]: 'locked',
      [three]: 'multiPhase',
      [device]: 'devicePhases',
      [two]: 'multiPhase',
      [rcd]: 'devicePhases',
    });
    expect(r.changes.map((c) => c.panelDeviceId)).toEqual([free]);
    for (const c of r.fixed)
      expect(r.after.circuits.find((x) => x.panelDeviceId === c.panelDeviceId)!.phase).toBe(
        c.phase,
      );
  });

  it('nejvyšší fáze je do 5 % od optima z úplného prohledání a nikdy se nezhorší', () => {
    let seed = 7;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let round = 0; round < 12; round++) {
      const s = setup();
      const rh = s.panel('RH');
      const loads = Array.from({ length: 7 }, () => 100 + Math.round(random() * 3000));
      loads.forEach((w, i) => s.load(rh, `FA${i}`, w, LINE_PHASES[Math.floor(random() * 3)]!));
      let best = Infinity;
      for (let n = 0; n < 3 ** loads.length; n++) {
        const sum = [0, 0, 0];
        loads.forEach((w, i) => (sum[Math.floor(n / 3 ** i) % 3]! += w));
        best = Math.min(best, Math.max(...sum));
      }
      const r = s.balance();
      const peak = (x: typeof r.before) => Math.max(...Object.values(x.building.demand));
      expect(peak(r.after)).toBeLessThanOrEqual(best * 1.05);
      expect(peak(r.after)).toBeLessThanOrEqual(peak(r.before));
    }
  });
});

describe('příkazy', () => {
  it('automatika podklady nemění, zámek platí i pro uživatele, výchozí se neukládá', () => {
    const s = setup();
    const rh = s.panel('RH');
    const fa = s.pd(rh, 'FA01');
    for (const c of [
      setLoadSettings({ reservePct: 10 }),
      setCircuitLoad({ panelDeviceId: fa, installedW: 1 }),
      setPanelDemandFactor({ panelId: rh, demandFactor: 1 }),
    ])
      expect(() => s.run(c, 'automation')).toThrow(/uživatel/);
    s.run(setLoadSettings({ reservePct: 10 }));
    s.run(setLoadSettings({ reservePct: null }));
    expect(s.p.loads).toBeUndefined();
    s.run(setCircuitLoad({ panelDeviceId: fa, demandFactor: null }));
    expect(s.p.circuits).toEqual({});
    const locked = {
      ...s.p,
      panelDevices: { [fa]: { ...s.p.panelDevices[fa]!, locked: true } },
    };
    expect(() =>
      execute(locked, setCircuitLoad({ panelDeviceId: fa, installedW: 1 }), {
        ids: s.ids,
        actor: 'user',
      }),
    ).toThrow(/zamčený/);
  });

  it('kopie jističe nepřevezme příkon původního vývodu', () => {
    const s = setup();
    const fa = s.load(s.panel('RH'), 'FA01', 2000, 'L2');
    s.run(duplicatePanelDevice({ id: fa }));
    const copy = Object.values(s.p.circuits).find((c) => c.panelDeviceId !== fa)!;
    expect(copy.phase).toBe('L2');
    expect(copy.installedW).toBeUndefined();
    expect(s.report().building.installedW).toBe(2000);
  });
});
