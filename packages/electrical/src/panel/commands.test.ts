import {
  AutomationGuardError,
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
  removePanelDevice,
  setPanelDeviceModel,
  updatePanel,
  updatePanelDevice,
} from '../connection-commands';
import {
  layoutPanel,
  movePanelDevice,
  previewPanelLayout,
  setPanelAccessory,
  setPanelFeed,
  unpinPanelDevice,
  updateEnclosure,
} from './commands';

function setup() {
  const ids = createSeededIdGenerator(55);
  const user: CommandContext = { ids, actor: 'user' };
  const auto: CommandContext = { ids, actor: 'automation' };
  let p: Project = createProject({ name: 'R' }, ids);
  p = execute(p, addFloor({ name: '1.NP' }), user).state;
  const floorId = p.floorOrder[0]!;
  const run = (cmd: Parameters<typeof execute>[1], ctx = user) => {
    p = execute(p, cmd, ctx).state;
  };
  const panel = (label: string, x: number): Id => {
    const dev = ids.next();
    run(
      placeDevice({
        id: dev,
        floorId,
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
  const device = (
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
    lock: (id: Id) => {
      p = {
        ...p,
        panelDevices: { ...p.panelDevices, [id]: { ...p.panelDevices[id]!, locked: true } },
      };
    },
    panel,
    device,
    user,
    auto,
  };
}

describe('rozvaděč M5a: skříň, rozložení, přesun', () => {
  it('nový rozvaděč má nezadanou skříň; úprava skříně a kontrola hodnot', () => {
    const s = setup();
    const rp = s.panel('RP', 0);
    expect(s.p.panels[rp]!.enclosure).toEqual({
      rows: null,
      modulesPerRow: null,
      mounting: null,
      reservePct: null,
      manufacturer: null,
      type: null,
      dimensionsMm: null,
      ip: null,
      maxCurrentA: null,
      modulesExtra: null,
      reserveNotes: [],
    });
    s.run(
      updateEnclosure({
        panelId: rp,
        rows: 3,
        modulesPerRow: 18,
        mounting: 'flush',
        reservePct: 20,
      }),
    );
    expect(s.p.panels[rp]!.enclosure).toMatchObject({
      rows: 3,
      modulesPerRow: 18,
      mounting: 'flush',
      reservePct: 20,
    });
    expect(() => s.run(updateEnclosure({ panelId: rp, rows: 0 }))).toThrow('kladné celé');
    expect(() => s.run(updateEnclosure({ panelId: rp, reservePct: 150 }))).toThrow('0–100');
  });

  it('rozložení doplní nezadanou skříň a rozmístí přístroje; ruční poloha zůstane', () => {
    const s = setup();
    const rp = s.panel('RP', 0);
    const fi = s.device(rp, 'rcd', 'FI01', { poles: 4 });
    const fa1 = s.device(rp, 'breaker', 'FA01', { poles: 1, rcdId: fi });
    const fa2 = s.device(rp, 'breaker', 'FA02', { poles: 1, rcdId: fi });
    s.run(layoutPanel({ panelId: rp }));
    const pd = s.p.panelDevices;
    expect(s.p.panels[rp]!.enclosure).toMatchObject({ rows: 1, modulesPerRow: 12 });
    expect(pd[fi]!.slot).toEqual({ row: 0, index: 0, manual: false });
    expect(pd[fa2]!.slot).toEqual({ row: 0, index: 5, manual: false });

    // přetažení FA01 na konec řady: ruční poloha, další rozložení ji nezmění
    s.run(movePanelDevice({ id: fa1, row: 0, index: 11 }));
    expect(s.p.panelDevices[fa1]!.slot).toEqual({ row: 0, index: 11, manual: true });
    s.run(layoutPanel({ panelId: rp }));
    expect(s.p.panelDevices[fa1]!.slot).toEqual({ row: 0, index: 11, manual: true });
    expect(s.p.panelDevices[fa2]!.slot).toEqual({ row: 0, index: 4, manual: false });

    // zrušení ruční polohy vrátí přístroj rozložení
    s.run(unpinPanelDevice({ id: fa1 }));
    s.run(layoutPanel({ panelId: rp }));
    expect(s.p.panelDevices[fa1]!.slot).toEqual({ row: 0, index: 4, manual: false });

    // resetManual zahodí ruční polohy
    s.run(movePanelDevice({ id: fa1, row: 0, index: 10 }));
    s.run(layoutPanel({ panelId: rp, resetManual: true }));
    expect(s.p.panelDevices[fa1]!.slot).toEqual({ row: 0, index: 4, manual: false });
  });

  it('přesun odmítne výjezd z lišty, plnou řadu a místo zamčeného přístroje', () => {
    const s = setup();
    const rp = s.panel('RP', 0);
    s.run(updateEnclosure({ panelId: rp, rows: 1, modulesPerRow: 12 }));
    const q = s.device(rp, 'mainSwitch', 'Q1', { poles: 3 });
    const fa = s.device(rp, 'breaker', 'FA01', { poles: 1 });
    s.run(layoutPanel({ panelId: rp }));
    expect(() => s.run(movePanelDevice({ id: q, row: 0, index: 10 }))).toThrow('nevejde');
    expect(() => s.run(movePanelDevice({ id: fa, row: 1, index: 0 }))).toThrow('nevejde');
    s.run(updateEnclosure({ panelId: rp, rows: 2, modulesPerRow: 4 }));
    const fb = s.device(rp, 'breaker', 'FA02', { poles: 1, slot: { row: 1, index: 0 } });
    expect(() => s.run(movePanelDevice({ id: fb, row: 0, index: 1 }))).toThrow('řada je plná');
    s.lock(q);
    expect(() => s.run(movePanelDevice({ id: fa, row: 0, index: 1 }))).toThrow('Místo zabírá Q1');
  });

  it('přesun mezi přístroje je rozestoupí a zpět jde jedním krokem', () => {
    const s = setup();
    const rp = s.panel('RP', 0);
    s.run(updateEnclosure({ panelId: rp, rows: 2, modulesPerRow: 12 }));
    const at = (label: string, row: number, index: number, poles = 1) =>
      s.device(rp, 'breaker', label, { poles, slot: { row, index } });
    const a = at('FA01', 0, 0);
    const b = at('FA02', 0, 1);
    const c = at('FA03', 0, 2);
    const q = at('FA04', 1, 0, 3);
    const row = () =>
      [a, b, c, q].map(
        (id) => `${s.p.panelDevices[id]!.slot!.row}:${s.p.panelDevices[id]!.slot!.index}`,
      );
    // třípólový z druhé řady za FA01: FA02 a FA03 uhnou doprava
    s.run(movePanelDevice({ id: q, row: 0, index: 1 }));
    expect(row()).toEqual(['0:0', '0:4', '0:5', '0:1']);
    // v téže řadě: FA01 za FA04, mezera po něm se zaplní
    s.run(movePanelDevice({ id: a, row: 0, index: 3 }));
    expect(row()).toEqual(['0:3', '0:4', '0:5', '0:0']);
  });

  it('náhled rozložení hlásí nedostatek místa s návrhem větší skříně', () => {
    const s = setup();
    const rp = s.panel('RP', 0);
    s.run(updateEnclosure({ panelId: rp, rows: 1, modulesPerRow: 12 }));
    for (let i = 1; i <= 14; i++) s.device(rp, 'breaker', `FA${i}`, { poles: 1 });
    const r = previewPanelLayout(s.p, rp);
    expect(r.issues).toContainEqual({
      kind: 'noSpace',
      missingModules: 2,
      suggested: { rows: 1, modulesPerRow: 18 },
    });
  });

  it('automatika ruční přístroje nepřepíše (rozložení spouští uživatel)', () => {
    const s = setup();
    const rp = s.panel('RP', 0);
    s.device(rp, 'breaker', 'FA01', { poles: 1 });
    expect(() => s.run(layoutPanel({ panelId: rp }), s.auto)).toThrow(AutomationGuardError);
  });
});

describe('hierarchie rozvaděčů (M5 Q34)', () => {
  it('přívod podružného z jističe nadřazeného; cyklus a obsazený vývod se odmítnou', () => {
    const s = setup();
    const rh = s.panel('RH', 0);
    const rp1 = s.panel('RP1', 1000);
    const rp2 = s.panel('RP2', 2000);
    const fRh = s.device(rh, 'breaker', 'FA30', { poles: 3 });
    const fRh2 = s.device(rh, 'rcd', 'FI01');
    const fRp1 = s.device(rp1, 'breaker', 'FA01', { poles: 3 });

    s.run(setPanelFeed({ panelId: rp1, feedDeviceId: fRh }));
    expect(s.p.panels[rp1]).toMatchObject({ fedFrom: rh, feedDeviceId: fRh });
    s.run(setPanelFeed({ panelId: rp2, feedDeviceId: fRp1 }));
    expect(s.p.panels[rp2]).toMatchObject({ fedFrom: rp1, feedDeviceId: fRp1 });

    expect(() => s.run(setPanelFeed({ panelId: rh, feedDeviceId: fRp1 }))).toThrow('sám ze sebe');
    expect(() => s.run(setPanelFeed({ panelId: rp2, feedDeviceId: fRh2 }))).toThrow('není jistič');
    expect(() => s.run(setPanelFeed({ panelId: rp2, feedDeviceId: fRh }))).toThrow(
      'už napájí rozvaděč RP1',
    );

    // změna nadřazeného rozvaděče ručně zruší vývod, který k němu nepatří
    s.run(updatePanel({ id: rp2, fedFrom: rh }));
    expect(s.p.panels[rp2]).toMatchObject({ fedFrom: rh, feedDeviceId: null });

    // smazání vývodu: podružný zůstane pod nadřazeným bez určeného vývodu
    s.run(removePanelDevice({ id: fRh }));
    expect(s.p.panels[rp1]).toMatchObject({ fedFrom: rh, feedDeviceId: null });

    s.run(setPanelFeed({ panelId: rp1, feedDeviceId: null }));
    expect(s.p.panels[rp1]).toMatchObject({ fedFrom: null, feedDeviceId: null });
  });

  it('fáze přístroje: zadání, seřazení, kontrola hodnot', () => {
    const s = setup();
    const rh = s.panel('RH', 0);
    const fa = s.device(rh, 'breaker', 'FA01', { phases: ['L3', 'L1'] });
    expect(s.p.panelDevices[fa]!.phases).toEqual(['L1', 'L3']);
    s.run(updatePanelDevice({ id: fa, phases: null }));
    expect(s.p.panelDevices[fa]!.phases).toBeNull();
    expect(() => s.run(updatePanelDevice({ id: fa, phases: ['L1', 'L1'] }))).toThrow(/fáze/i);
    expect(() => s.run(updatePanelDevice({ id: fa, phases: [] }))).toThrow(/fáze/i);
    expect(() => s.run(updatePanelDevice({ id: fa, phases: ['L4' as 'L1'] }))).toThrow(/fáze/i);
  });
});

describe('přidání přístroje rovnou na lištu (place)', () => {
  it('přidání přetažením: na zadané místo, ručně; soused uhne, konec lišty odmítne', () => {
    const s = setup();
    const rp = s.panel('RP', 0);
    s.run(updateEnclosure({ panelId: rp, rows: 2, modulesPerRow: 12 }));
    const fi = s.device(rp, 'rcd', 'FI01', { slot: { row: 1, index: 3 } });
    expect(s.p.panelDevices[fi]!.slot).toEqual({ row: 1, index: 3, manual: true });
    // na obsazené místo se vloží a soused uhne
    expect(() => s.device(rp, 'breaker', 'FA01', { slot: { row: 1, index: 5 } })).not.toThrow();
    expect(() => s.device(rp, 'rcd', 'FI02', { slot: { row: 0, index: 10 } })).toThrow(/nevejde/);
    expect(Object.keys(s.p.panelDevices)).toHaveLength(2);
    expect(s.p.panelDevices[fi]!.slot).toEqual({ row: 1, index: 6, manual: true });
  });

  it('první volné místo za ručně umístěným; bez skříně v náhledové velikosti; plno → nerozmístěný', () => {
    const s = setup();
    const rp = s.panel('RP', 0);
    const fa1 = s.device(rp, 'breaker', 'FA01');
    s.run(updateEnclosure({ panelId: rp, rows: 1, modulesPerRow: 4 }));
    s.run(movePanelDevice({ id: fa1, row: 0, index: 1 }));
    const add = (kind: Parameters<typeof addPanelDevice>[0]['kind'], label: string) => {
      const id = s.device(rp, kind, label, { place: true });
      return s.p.panelDevices[id]!.slot;
    };
    // jistič (1 TE) do mezery před FA01, ručně umístěný FA01 se nehne
    expect(add('breaker', 'FA02')).toEqual({ row: 0, index: 0, manual: false });
    expect(s.p.panelDevices[fa1]!.slot).toEqual({ row: 0, index: 1, manual: true });
    // chránič 4P (4 TE) se už nevejde → zůstane nerozmístěný
    expect(add('rcd', 'FI01')).toBeNull();
    // skříň nezadaná: místo podle náhledové velikosti, skříň se nemění
    const rg = s.panel('RG', 5000);
    const id = s.device(rg, 'breaker', 'FA01', { place: true });
    expect(s.p.panelDevices[id]!.slot).toEqual({ row: 0, index: 0, manual: false });
    expect(s.p.panels[rg]!.enclosure.rows).toBeNull();
  });
});

describe('konkrétní výrobek přístroje', () => {
  const placed = () => {
    const s = setup();
    const rp = s.panel('RP', 0);
    const id = s.device(rp, 'breaker', 'FA1', { ratedCurrentA: 10, characteristic: 'B' });
    return { ...s, id, pd: () => s.p.panelDevices[id]! };
  };

  it('převezme parametry a nechá označení, null zruší jen výrobek', () => {
    const s = placed();
    s.run(setPanelDeviceModel({ id: s.id, modelCode: 'OEZ-41640' }));
    const expected = { label: 'FA1', ratedCurrentA: 16, characteristic: 'B', poles: 1, modules: 1 };
    expect(s.pd()).toMatchObject({ ...expected, modelCode: 'OEZ-41640', breakingKa: 10 });
    s.run(setPanelDeviceModel({ id: s.id, modelCode: null }));
    expect(s.pd()).toMatchObject(expected);
    expect(s.pd().modelCode).toBeUndefined();
  });

  it('změna parametru výrobek zruší, změna popisu ne', () => {
    const s = placed();
    s.run(setPanelDeviceModel({ id: s.id, modelCode: 'OEZ-41640' }));
    s.run(updatePanelDevice({ id: s.id, description: 'Kuchyň', ratedCurrentA: 16 }));
    expect(s.pd().modelCode).toBe('OEZ-41640');
    s.run(updatePanelDevice({ id: s.id, ratedCurrentA: 20 }));
    expect(s.pd()).toMatchObject({ ratedCurrentA: 20, characteristic: 'B' });
    expect(s.pd().modelCode).toBeUndefined();
  });

  it('odmítne jiný druh, neznámý kód, zamčený přístroj a automatiku u ručního', () => {
    const s = placed();
    const set = (modelCode: string) => setPanelDeviceModel({ id: s.id, modelCode });
    expect(() => s.run(set('MW-HDR-100-24'))).toThrow(/neodpovídající/);
    expect(() => s.run(set('NENI'))).toThrow(/Neznámý/);
    expect(() => s.run(set('OEZ-41640'), s.auto)).toThrow(AutomationGuardError);
    s.run(updatePanelDevice({ id: s.id, locked: true } as never));
    expect(() => s.run(set('OEZ-41640'))).toThrow(/zamčený/);
  });
});

describe('příslušenství rozvaděče', () => {
  const comb = 'OEZ-37379';
  it('počty jdou zadat, změnit i odebrat', () => {
    const f = setup();
    const panelId = f.panel('RP', 0);
    f.run(setPanelAccessory({ panelId, code: comb, qty: 2 }));
    f.run(setPanelAccessory({ panelId, code: 'WAGO-216-244', qty: 100 }));
    f.run(setPanelAccessory({ panelId, code: comb, qty: 3 }));
    expect(f.p.panels[panelId]!.accessories).toEqual({ [comb]: 3, 'WAGO-216-244': 100 });
    f.run(setPanelAccessory({ panelId, code: comb, qty: null }));
    f.run(setPanelAccessory({ panelId, code: 'WAGO-216-244', qty: null }));
    expect(f.p.panels[panelId]).not.toHaveProperty('accessories');
  });

  it('odmítne neznámý výrobek, neplatný počet a zamčený rozvaděč', () => {
    const f = setup();
    const panelId = f.panel('RP', 0);
    const set = (code: string, qty: number | null) => () =>
      f.run(setPanelAccessory({ panelId, code, qty }));
    expect(set('NENI', 1)).toThrow('Neznámé příslušenství');
    expect(set('toString', 1)).toThrow('Neznámé příslušenství');
    expect(set(comb, 0)).toThrow();
    expect(set(comb, 1.5)).toThrow();
    const locked = {
      ...f.p,
      panels: { ...f.p.panels, [panelId]: { ...f.p.panels[panelId]!, locked: true } },
    };
    expect(() =>
      execute(locked, setPanelAccessory({ panelId, code: comb, qty: 1 }), f.user),
    ).toThrow('zamčený');
    expect(() => execute(locked, updateEnclosure({ panelId, maxLossW: 40 }), f.user)).toThrow(
      'zamčený',
    );
  });
});
