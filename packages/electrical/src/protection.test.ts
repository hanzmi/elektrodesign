import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import {
  type Command,
  type DeviceProtectionPatch,
  type Id,
  type NetworkType,
  type Project,
  addFloor,
  createProject,
  createSeededIdGenerator,
  execute,
  updateProjectSettings,
} from '@ed/core';
import { placeDevice } from '@ed/geometry';
import { loadBuiltinProfile } from '@ed/rules';
import { describe, expect, it } from 'vitest';
import { setCableType } from './cable-commands';
import {
  addPanelDevice,
  connectDevice,
  createPanel,
  duplicatePanelDevice,
  updatePanelDevice,
} from './connection-commands';
import { collectFindings } from './findings';
import { setPanelFeed } from './panel/commands';
import {
  RESISTIVITY,
  cableLoopOhm,
  protectionReport,
  setDeviceProtection,
  setProtection,
} from './protection';
import { cableTable } from './routing';

const base = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
const itemOf = (code: string) => base.get(code) ?? null;
const profile = loadBuiltinProfile('CZ-2026-12');

function setup(network: NetworkType = 'TN-C-S') {
  const ids = createSeededIdGenerator(96);
  let p: Project = createProject({ name: 'O', network }, ids);
  const run = (c: Command, actor: 'user' | 'automation' = 'user') =>
    (p = execute(p, c, { ids, actor }).state);
  run(addFloor({ name: '1.NP', clearHeightMm: 2600 }));
  let x = 0;
  const lengths: Record<Id, number | null> = {};
  const place = (catalogCode: string) => {
    const id = ids.next();
    const placement = { kind: 'free' as const, x: (x += 1000), y: 0, rotationDeg: 0 };
    const floorId = p.floorOrder[0]!;
    run(placeDevice({ id, floorId, catalogCode, placement, mounting: 'wall', heightMm: 300 }));
    return id;
  };
  const panel = (label: string) => {
    const deviceId = place('GEN-RZV');
    const id = ids.next();
    run(createPanel({ id, deviceId, label }));
    return { id, deviceId };
  };
  const pd = (panelId: Id, label: string, extra: object = {}) => {
    const id = ids.next();
    const device = { kind: 'breaker' as const, characteristic: 'B', ratedCurrentA: 16, poles: 1 };
    run(addPanelDevice({ id, panelId, label, ...device, ...extra }));
    return id;
  };
  /** Zásuvka na vývodu nebo za jinou zásuvkou s kabelem dané délky v metrech. */
  const socket = (to: Id, m: number | null, type = 'CYKY-J 3×2,5') => {
    const deviceId = place('GEN-ZAS-1');
    run(
      connectDevice({
        deviceId,
        to: p.devices[to]
          ? { kind: 'device', deviceId: to }
          : { kind: 'panelDevice', panelDeviceId: to, channel: 1 },
      }),
    );
    run(setCableType({ deviceId, kind: 'power', cableType: type }));
    lengths[deviceId] = m;
    return deviceId;
  };
  const feed = (
    sub: { id: Id; deviceId: Id },
    feedDeviceId: Id,
    m: number | null,
    type: string,
  ) => {
    run(setPanelFeed({ panelId: sub.id, feedDeviceId }));
    run(setCableType({ deviceId: sub.deviceId, kind: 'power', cableType: type }));
    lengths[sub.deviceId] = m;
  };
  const cables = () =>
    cableTable(p, { itemOf, profile }).rows.map((r) => {
      const m = lengths[r.deviceId];
      return m === undefined ? r : { ...r, lengthMm: m === null ? null : m * 1000 };
    });
  const report = () => protectionReport(p, { itemOf, profile, cables: cables() });
  const supply = (ohm: number, ka: number, source: string | null = 'Distributor') =>
    run(
      setProtection({
        loopOhm: { value: ohm, basis: 'documented', source },
        shortCircuitKa: { value: ka, basis: 'documented', source },
      }),
    );
  return {
    get p() {
      return p;
    },
    ids,
    run,
    panel,
    pd,
    socket,
    feed,
    supply,
    doc: (panelDeviceId: Id, changes: DeviceProtectionPatch) =>
      run(setDeviceProtection({ panelDeviceId, changes })),
    breaker: (id: Id) => report().breakers.find((b) => b.panelDeviceId === id)!,
    spd: (id: Id) => report().spds.find((b) => b.panelDeviceId === id)!,
    findings: () =>
      collectFindings(p, { itemOf, profile, cables: cables() }).filter((f) =>
        f.ruleId.startsWith('PROTECTION.'),
      ),
  };
}

it('odpor smyčky souhlasí s tabulkou F26 (Electrical Installation Guide, jističe B, m = 1)', () => {
  // tabulka počítá s ρ = 0,023 Ω·mm²/m a 80 % napětí v místě jističe
  const table: [sectionMm2: number, ratedA: number, maxM: number][] = [
    [1.5, 10, 120],
    [1.5, 16, 75],
    [2.5, 16, 125],
    [2.5, 20, 100],
    [4, 25, 128],
    [4, 32, 100],
  ];
  for (const [sectionMm2, ratedA, maxM] of table) {
    const perMetre = cableLoopOhm({ lengthM: 1, sectionMm2, resistivity: 0.023 });
    const lengthM = (0.8 * 230) / (5 * ratedA) / perMetre;
    expect(Math.abs(lengthM / maxM - 1), `${sectionMm2} mm², B${ratedA}`).toBeLessThan(0.01);
  }
});

describe('impedance smyčky a odpojení', () => {
  it('sečte síť, přívod i úseky obvodu a rozhodne nejhorší místo', () => {
    const s = setup();
    const rh = s.panel('RH');
    const rp = s.panel('RP');
    const fa = s.pd(rh.id, 'FA01', { ratedCurrentA: 40, poles: 3 });
    s.feed(rp, fa, 20, 'CYKY-J 5×10');
    const out = s.pd(rp.id, 'FA01');
    const near = s.socket(out, 15);
    const far = s.socket(near, 10);
    s.supply(0.4, 6);
    const { loop } = s.breaker(out);
    // 0,4 + 2·0,02221·20/10 + 2·0,02221·25/2,5
    expect(loop!.calculatedOhm).toBeCloseTo(0.4 + 0.08884 + 0.4442, 9);
    // 0,95 · 230 / (5 · 16)
    expect(loop!.maxOhm).toBeCloseTo(2.73125, 9);
    expect(loop!.ikMinA).toBeCloseTo(218.5 / 0.93304, 6);
    expect(loop).toMatchObject({
      status: 'ok',
      basis: 'calculated',
      deviceId: far,
      complete: true,
      tripA: 80,
      via: 'breaker',
      missing: [],
    });
    expect(s.breaker(fa).loop).toMatchObject({ status: 'ok', deviceId: rp.deviceId, tripA: 200 });
  });

  it('hraniční délka: právě na mezi vyhoví, o metr delší ne', () => {
    const at = (m: number) => {
      const s = setup();
      const fa = s.pd(s.panel('RH').id, 'FA01');
      s.socket(fa, m);
      s.supply(0.4, 6);
      return s;
    };
    const max = ((2.73125 - 0.4) * 2.5) / (2 * RESISTIVITY.Cu.hot.PVC);
    const [ok, over] = [at(max), at(max + 1)];
    expect(ok.findings().filter((f) => f.severity === 'error')).toEqual([]);
    expect(over.findings().filter((f) => f.severity === 'error')).toMatchObject([
      { ruleId: 'PROTECTION.DISCONNECT', code: 'loopOver', params: { max: '2,73' } },
    ]);
  });

  it('charakteristika C pod chráničem odpojí jen chráničem, zkrat L–N to uvede', () => {
    const s = setup();
    const rh = s.panel('RH');
    const fi = s.pd(rh.id, 'FI01', {
      kind: 'rcd',
      characteristic: null,
      ratedCurrentA: 40,
      residualMa: 30,
      poles: 4,
    });
    const alone = s.pd(rh.id, 'FA01', { characteristic: 'C' });
    const under = s.pd(rh.id, 'FA02', { characteristic: 'C', rcdId: fi });
    s.socket(alone, 80);
    s.socket(under, 80);
    s.supply(0.4, 6);
    // 0,4 + 2·0,02221·80/2,5 = 1,82 Ω, mez C16 je 1,37 Ω
    expect(s.breaker(alone).loop).toMatchObject({ status: 'over', via: null, tripA: 160 });
    expect(s.breaker(under).loop).toMatchObject({
      status: 'ok',
      via: 'rcd',
      tripA: 0.15,
      shortCircuitSlow: true,
    });
  });

  it('chybějící podklad je „nelze posoudit“, známá část nad mezí je i tak nesplnění', () => {
    const s = setup();
    const fa = s.pd(s.panel('RH').id, 'FA01');
    const first = s.socket(fa, 10);
    expect(s.breaker(fa).loop).toMatchObject({ status: 'unknown', missing: ['supplyLoop'] });
    s.supply(0.4, 6);
    expect(s.breaker(fa).loop!.status).toBe('ok');
    s.socket(first, null);
    expect(s.breaker(fa).loop).toMatchObject({ status: 'unknown', missing: ['length'] });
    s.socket(first, 200);
    expect(s.breaker(fa).loop).toMatchObject({ status: 'over', complete: false, ikMinA: null });
  });

  it('kabel bez ochranného vodiče, neznámá charakteristika a síť mimo TN', () => {
    const s = setup();
    const rh = s.panel('RH');
    const noPe = s.pd(rh.id, 'FA01');
    s.socket(noPe, 10, 'CYKY-O 3×2,5');
    const noCurve = s.pd(rh.id, 'FA02', { characteristic: null });
    s.socket(noCurve, 10);
    s.supply(0.4, 6);
    expect(s.breaker(noPe).loop!.missing).toEqual(['pe']);
    expect(s.breaker(noCurve).loop!.missing).toEqual(['characteristic']);
    const tt = setup('TT');
    const fa = tt.pd(tt.panel('RH').id, 'FA01');
    tt.socket(fa, 10);
    tt.supply(0.4, 6);
    expect(tt.breaker(fa).loop).toMatchObject({ status: 'unknown', missing: ['network'] });
  });

  it('přívod, který nesplní mžikovou spoušť, vyžaduje křivku výrobce', () => {
    const s = setup();
    const rh = s.panel('RH');
    const rp = s.panel('RP');
    const fa = s.pd(rh.id, 'FA01', { ratedCurrentA: 63, characteristic: 'C', poles: 3 });
    s.feed(rp, fa, 50, 'CYKY-J 5×10');
    s.supply(0.4, 6);
    expect(s.breaker(fa).loop).toMatchObject({ status: 'unknown', missing: ['tripCurve'] });
  });

  it('měření se porovná s 2/3 meze a odhad výsledek nedoloží', () => {
    const s = setup();
    const fa = s.pd(s.panel('RH').id, 'FA01');
    s.socket(fa, null);
    // 2/3 · 230 / 80 = 1,9167 Ω
    s.doc(fa, { measuredLoop: { ohm: 1.91, source: 'Revize 1' } });
    expect(s.breaker(fa).loop).toMatchObject({ status: 'ok', basis: 'measured' });
    s.doc(fa, { measuredLoop: { ohm: 1.92, source: 'Revize 1' } });
    expect(s.breaker(fa).loop).toMatchObject({ status: 'over', basis: 'measured' });
    expect(s.findings()[0]).toMatchObject({ code: 'measuredLoopOver', severity: 'error' });

    const e = setup();
    const fb = e.pd(e.panel('RH').id, 'FA01');
    e.socket(fb, 10);
    e.run(setProtection({ loopOhm: { value: 0.4, basis: 'estimate', source: 'odhad' } }));
    expect(e.breaker(fb).loop).toMatchObject({ status: 'unverified', missing: ['source'] });
    e.run(setProtection({ loopOhm: { value: 0.4, basis: 'measured', source: 'Revize 1' } }));
    // měření za studena se zvětší o stejnou rezervu 1,5
    expect(e.breaker(fb).loop!.calculatedOhm).toBeCloseTo(0.6 + 0.17768, 9);
  });
});

describe('zkratový proud a vypínací schopnost', () => {
  const house = (m: number | null) => {
    const s = setup();
    const rh = s.panel('RH');
    const rp = s.panel('RP');
    const fa = s.pd(rh.id, 'FA01', { ratedCurrentA: 40, poles: 3, breakingKa: 10 });
    s.feed(rp, fa, m, 'CYKY-J 5×10');
    const out = s.pd(rp.id, 'FA01', { breakingKa: 6 });
    s.supply(0.2, 10);
    return { s, fa, out };
  };

  it('v podružném rozvaděči klesne o odpor přívodu za studena', () => {
    const { s, fa, out } = house(20);
    // síť 253/10000 = 0,0253 Ω kolmo na 0,01851·20/10 = 0,03702 Ω
    expect(s.breaker(out).breaking.ikMaxKa).toBeCloseTo(
      0.253 / Math.sqrt(0.0253 ** 2 + 0.03702 ** 2),
      9,
    );
    expect(s.breaker(out).breaking).toMatchObject({ status: 'unverified', exact: true });
    s.doc(out, { breaking: { ka: 6, source: 'Katalog' } });
    expect(s.breaker(out).breaking.status).toBe('ok');
    // na mezi: 10 kA proti 10 kA
    s.doc(fa, { breaking: { ka: 10, source: 'Katalog' } });
    expect(s.breaker(fa).breaking.status).toBe('ok');
    s.run(updatePanelDevice({ id: fa, breakingKa: 6 }));
    expect(s.breaker(fa).breaking.status).toBe('over');
    // doklad k 10 kA pro jinou hodnotu neplatí
    s.run(updatePanelDevice({ id: out, breakingKa: 15 }));
    expect(s.breaker(out).breaking.status).toBe('unverified');
  });

  it('bez délky přívodu je proud hlavního rozvaděče horní mez a nic neprokáže jako nesplněné', () => {
    const { s, out } = house(null);
    expect(s.breaker(out).breaking).toMatchObject({
      status: 'unknown',
      exact: false,
      ikMaxKa: 10,
      missing: ['length'],
    });
    s.run(updatePanelDevice({ id: out, breakingKa: 10 }));
    s.doc(out, { breaking: { ka: 10, source: 'Katalog' } });
    expect(s.breaker(out).breaking.status).toBe('ok');
  });

  it('záložní ochrana podle výrobce platí jen pro zadanou dvojici', () => {
    const { s, fa, out } = house(1);
    expect(s.breaker(out).breaking.status).toBe('over');
    const link = { id: fa, selectiveToKa: 4, backupKa: 10, source: 'Tabulka výrobce' };
    s.doc(out, { upstream: link });
    expect(s.breaker(out).breaking).toMatchObject({ status: 'ok', backupKa: 10 });
    s.run(updatePanelDevice({ id: fa, characteristic: 'C' }));
    expect(s.breaker(out).breaking.status).toBe('over');
    expect(s.breaker(out).selectivity).toMatchObject({ status: 'unknown', missing: ['stale'] });
  });
});

describe('selektivita', () => {
  it('bez údajů výrobce se neposoudí, stejný jistič není selektivní', () => {
    const s = setup();
    const rh = s.panel('RH');
    const fa = s.pd(rh.id, 'FA01');
    expect(s.breaker(fa).selectivity).toMatchObject({ status: 'unknown', missing: ['upstream'] });
    s.run(updateProjectSettings({ mainBreakerA: 25 }));
    expect(s.breaker(fa).selectivity).toMatchObject({ upstreamId: 'main', missing: ['maker'] });
    s.run(updateProjectSettings({ mainBreakerA: 16 }));
    expect(s.breaker(fa).selectivity).toMatchObject({ status: 'over' });
  });

  it('částečná selektivita se porovná se zkratovým proudem, úplná ne', () => {
    const s = setup();
    const fa = s.pd(s.panel('RH').id, 'FA01');
    s.run(updateProjectSettings({ mainBreakerA: 25 }));
    const link = { id: 'main' as const, backupKa: null, source: 'Tabulka výrobce' };
    s.doc(fa, { upstream: { ...link, selectiveToKa: null } });
    expect(s.breaker(fa).selectivity.status).toBe('ok');
    s.doc(fa, { upstream: { ...link, selectiveToKa: 1.2 } });
    expect(s.breaker(fa).selectivity).toMatchObject({
      status: 'unknown',
      missing: ['supplyShort'],
    });
    s.supply(0.4, 1.2);
    expect(s.breaker(fa).selectivity.status).toBe('ok');
    s.supply(0.4, 1.3);
    expect(s.breaker(fa).selectivity).toMatchObject({ status: 'over', limitKa: 1.2 });
  });
});

describe('přepěťové ochrany', () => {
  const data = { type: 'T1+T2' as const, maxFuseA: 160, isccrKa: 25, fuseA: null, source: 'List' };

  it('předjištění a zkratová odolnost podle výrobce', () => {
    const s = setup();
    const fv = s.pd(s.panel('RH').id, 'FV01', { kind: 'spd' });
    s.run(updateProjectSettings({ mainBreakerA: 25 }));
    s.supply(0.4, 6);
    expect(s.spd(fv)).toMatchObject({ status: 'unknown', missing: ['spdData'] });
    s.doc(fv, { spd: data });
    expect(s.spd(fv)).toMatchObject({ status: 'ok', fuseA: 25, upstreamId: null });
    s.doc(fv, { spd: { ...data, source: null } });
    expect(s.spd(fv).status).toBe('unverified');
    s.doc(fv, { spd: { ...data, fuseA: 200, isccrKa: 5 } });
    expect(s.spd(fv)).toMatchObject({ status: 'over', failed: ['fuse', 'isccr'] });
    expect(s.findings().map((f) => f.code)).toEqual(
      expect.arrayContaining(['spdFuse', 'spdIsccr']),
    );
  });

  it('koordinace s SPD v nadřazeném rozvaděči jen s dokladem k téže dvojici', () => {
    const s = setup();
    const rh = s.panel('RH');
    const rp = s.panel('RP');
    const fa = s.pd(rh.id, 'FA01', { ratedCurrentA: 40, poles: 3 });
    s.feed(rp, fa, 20, 'CYKY-J 5×10');
    const first = s.pd(rh.id, 'FV01', { kind: 'spd' });
    const second = s.pd(rp.id, 'FV01', { kind: 'spd' });
    s.supply(0.4, 6);
    s.doc(first, { spd: data });
    s.doc(second, { spd: { ...data, type: 'T2' } });
    expect(s.spd(second)).toMatchObject({ upstreamId: first, missing: ['spdCoordination'] });
    s.doc(second, { spdUpstream: { id: first, coordinated: true, source: 'List' } });
    expect(s.spd(second).status).toBe('ok');
    s.doc(first, { spd: { ...data, type: 'T1' } });
    expect(s.spd(second)).toMatchObject({ status: 'unknown', missing: ['stale'] });
  });
});

describe('příkazy', () => {
  it('měření a doklady jen od uživatele, zamčený přístroj a cizí druh odmítne', () => {
    const s = setup();
    const rh = s.panel('RH');
    const fa = s.pd(rh.id, 'FA01');
    const fv = s.pd(rh.id, 'FV01', { kind: 'spd' });
    const measured = { measuredLoop: { ohm: 1, source: 'Revize' } };
    const command = setDeviceProtection({ panelDeviceId: fa, changes: measured });
    expect(() => s.run(command, 'automation')).toThrow(/uživatel/);
    expect(() => s.run(setProtection({ loopOhm: null }), 'automation')).toThrow(/uživatel/);
    expect(() => s.doc(fv, measured)).toThrow(/není jistič/);
    const self = { id: fa, selectiveToKa: null, backupKa: null, source: 'x' };
    expect(() => s.doc(fa, { upstream: self })).toThrow(/neexistuje/);
    const pd = s.p.panelDevices[fa]!;
    const locked = { ...s.p, panelDevices: { ...s.p.panelDevices, [fa]: { ...pd, locked: true } } };
    expect(() => execute(locked, command, { ids: s.ids, actor: 'user' })).toThrow(/zamčený/);
  });

  it('kopie přístroje nepřevezme měření, prázdné údaje se neukládají', () => {
    const s = setup();
    const fa = s.pd(s.panel('RH').id, 'FA01', { breakingKa: 6 });
    s.doc(fa, {
      measuredLoop: { ohm: 1, source: 'Revize' },
      breaking: { ka: 6, source: 'Katalog' },
    });
    const newId = s.ids.next();
    s.run(duplicatePanelDevice({ id: fa, newId }));
    expect(s.p.panelDevices[newId]!.protection).toEqual({ breaking: { ka: 6, source: 'Katalog' } });
    s.doc(fa, { measuredLoop: null, breaking: null });
    expect(s.p.panelDevices[fa]).not.toHaveProperty('protection');
    s.supply(0.4, 6);
    s.run(setProtection({ loopOhm: null, shortCircuitKa: null }));
    expect(s.p).not.toHaveProperty('protection');
  });
});
