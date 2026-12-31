import { type CatalogItem, DEFAULT_CATALOG_CZ } from '@ed/catalog';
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
import { loadBuiltinProfile } from '@ed/rules';
import { describe, expect, it } from 'vitest';
import { addControlLink, addPanelDevice, connectDevice, createPanel } from './connection-commands';
import { collectFindings } from './findings';
import { setPanelFeed, updateEnclosure } from './panel/commands';
import { setCircuitPhase, setRuleOverride } from './wiring-commands';

const base = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
/** Testovací příkon zásuvky 200 W (ne hodnota z normy). */
const itemOf = (code: string): CatalogItem | null => {
  const i = base.get(code) ?? null;
  return code === 'GEN-ZAS-1' && i?.electrical
    ? { ...i, electrical: { ...i.electrical, powerW: 200 } }
    : i;
};
const profile = loadBuiltinProfile('CZ-2026-12');

function setup() {
  const ids = createSeededIdGenerator(33);
  const user: CommandContext = { ids, actor: 'user' };
  let p: Project = createProject({ name: 'F' }, ids);
  p = execute(p, addFloor({ name: '1.NP' }), user).state;
  const run = (cmd: Parameters<typeof execute>[1]) => {
    p = execute(p, cmd, user).state;
  };
  const place = (code: string, x: number) => {
    const id = ids.next();
    run(
      placeDevice({
        id,
        floorId: p.floorOrder[0]!,
        catalogCode: code,
        placement: { kind: 'free', x, y: 0, rotationDeg: 0 },
        mounting: 'wall',
        heightMm: 300,
      }),
    );
    return id;
  };
  const panel = (label: string, x: number) => {
    const id = ids.next();
    run(createPanel({ id, deviceId: place('GEN-RZV', x), label }));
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
  const connect = (deviceId: Id, panelDeviceId: Id) =>
    run(connectDevice({ deviceId, to: { kind: 'panelDevice', panelDeviceId, channel: 1 } }));
  const findings = () => collectFindings(p, { itemOf, profile });
  return {
    get p() {
      return p;
    },
    run,
    place,
    panel,
    pd,
    connect,
    findings,
  };
}

const codes = (f: ReturnType<ReturnType<typeof setup>['findings']>) =>
  f.map((x) => `${x.ruleId}:${x.code}`);

describe('nálezy kontrol (M5c R8)', () => {
  it('prázdný projekt nemá nálezy', () => {
    expect(setup().findings()).toEqual([]);
  });

  it('chybějící hodnoty z normy jsou nálezy „doplňte hodnotu“ k pravidlu, nic se nedosazuje', () => {
    const s = setup();
    s.panel('RH', 0);
    const f = s.findings().filter((x) => x.code === 'missingValue');
    expect(f).toContainEqual({
      ruleId: 'PANEL.PHASE_BALANCE',
      severity: 'info',
      code: 'missingValue',
      params: { param: 'maxImbalancePct' },
      entity: { kind: 'rule', ruleId: 'PANEL.PHASE_BALANCE' },
    });
    expect(codes(f)).toEqual(
      expect.arrayContaining([
        'CIRCUIT.MAX_OUTLETS_SOCKET:missingValue',
        'CIRCUIT.MAX_OUTLETS_LIGHTING:missingValue',
      ]),
    );
    // po doplnění hodnoty v projektu nález zmizí
    s.run(setRuleOverride({ ruleId: 'PANEL.PHASE_BALANCE', key: 'maxImbalancePct', value: 30 }));
    expect(codes(s.findings())).not.toContain('PANEL.PHASE_BALANCE:missingValue');
  });

  it('zásuvkový obvod bez chrániče, s chráničem nad 30 mA, a v pořádku', () => {
    const s = setup();
    const rh = s.panel('RH', 0);
    const fa1 = s.pd(rh, 'breaker', 'FA01', { ratedCurrentA: 16 });
    const fi = s.pd(rh, 'rcd', 'FI01', { residualMa: 100 });
    const fa2 = s.pd(rh, 'breaker', 'FA02', { ratedCurrentA: 16, rcdId: fi });
    const rcbo = s.pd(rh, 'rcbo', 'FA03', { ratedCurrentA: 16, residualMa: 30 });
    s.connect(s.place('GEN-ZAS-1', 1000), fa1);
    s.connect(s.place('GEN-ZAS-1', 2000), fa2);
    s.connect(s.place('GEN-ZAS-1', 3000), rcbo);
    const f = s.findings().filter((x) => x.ruleId === 'RCD.SOCKETS');
    expect(f).toEqual([
      {
        ruleId: 'RCD.SOCKETS',
        severity: 'error',
        code: 'socketNoRcd',
        params: { circuit: 'RH/FA01' },
        entity: { kind: 'circuit', panelDeviceId: fa1, channel: 1 },
      },
      {
        ruleId: 'RCD.SOCKETS',
        severity: 'error',
        code: 'socketRcdResidual',
        params: { circuit: 'RH/FA02', rcd: 'FI01', residualMa: 100, maxMa: 30 },
        entity: { kind: 'circuit', panelDeviceId: fa2, channel: 1 },
      },
    ]);
  });

  it('počet zásuvek na obvod podle hodnoty doplněné v projektu', () => {
    const s = setup();
    const rh = s.panel('RH', 0);
    const fa = s.pd(rh, 'rcbo', 'FA01', { ratedCurrentA: 16, residualMa: 30 });
    const z1 = s.place('GEN-ZAS-1', 1000);
    s.connect(z1, fa);
    s.run(
      connectDevice({ deviceId: s.place('GEN-ZAS-1', 2000), to: { kind: 'device', deviceId: z1 } }),
    );
    s.run(setRuleOverride({ ruleId: 'CIRCUIT.MAX_OUTLETS_SOCKET', key: 'maxOutlets', value: 1 }));
    expect(s.findings()).toContainEqual({
      ruleId: 'CIRCUIT.MAX_OUTLETS_SOCKET',
      severity: 'warning',
      code: 'tooManyOutlets',
      params: { circuit: 'RH/FA01', count: 2, max: 1 },
      entity: { kind: 'circuit', panelDeviceId: fa, channel: 1 },
    });
  });

  it('hlavní rozvaděč bez přepěťové ochrany; podružný se nekontroluje', () => {
    const s = setup();
    const rh = s.panel('RH', 0);
    const rp = s.panel('RP', 1000);
    const fa = s.pd(rh, 'breaker', 'FA30', { ratedCurrentA: 25, poles: 3 });
    s.run(setPanelFeed({ panelId: rp, feedDeviceId: fa }));
    s.pd(rp, 'breaker', 'FA01', { ratedCurrentA: 10 });
    const spd = s.findings().filter((x) => x.ruleId === 'PANEL.SPD');
    expect(spd).toEqual([
      {
        ruleId: 'PANEL.SPD',
        severity: 'warning',
        code: 'noSpd',
        params: { panel: 'RH' },
        entity: { kind: 'panel', id: rh },
      },
    ]);
    s.pd(rh, 'spd', 'FV1');
    expect(codes(s.findings())).not.toContain('PANEL.SPD:noSpd');
  });

  it('nerovnoměrné zatížení fází podle doplněného limitu', () => {
    const s = setup();
    const rh = s.panel('RH', 0);
    const a = s.pd(rh, 'rcbo', 'FA01', { ratedCurrentA: 16, residualMa: 30 });
    const b = s.pd(rh, 'rcbo', 'FA02', { ratedCurrentA: 16, residualMa: 30 });
    s.connect(s.place('GEN-ZAS-1', 1000), a);
    s.connect(s.place('GEN-ZAS-1', 2000), b);
    s.run(setCircuitPhase({ panelDeviceId: a, phase: 'L1' }));
    s.run(setCircuitPhase({ panelDeviceId: b, phase: 'L1' }));
    s.run(setRuleOverride({ ruleId: 'PANEL.PHASE_BALANCE', key: 'maxImbalancePct', value: 50 }));
    expect(s.findings()).toContainEqual({
      ruleId: 'PANEL.PHASE_BALANCE',
      severity: 'warning',
      code: 'phaseImbalance',
      params: { panel: 'RH', l1: 400, l2: 0, l3: 0, pct: 100, max: 50 },
      entity: { kind: 'panel', id: rh },
    });
    s.run(setCircuitPhase({ panelDeviceId: b, phase: 'L2' }));
    // L1 400, L2 400, L3 0 → stále 100 %
    expect(codes(s.findings())).toContain('PANEL.PHASE_BALANCE:phaseImbalance');
  });

  it('místo ve skříni a soudržnost rozvaděče: duplicitní označení, chybí fáze, jištění, napájení aktoru', () => {
    const s = setup();
    const rh = s.panel('RH', 0);
    s.run(updateEnclosure({ panelId: rh, rows: 1, modulesPerRow: 12 }));
    s.pd(rh, 'spd', 'FV1');
    s.pd(rh, 'mainSwitch', 'Q1', { poles: 3 });
    s.pd(rh, 'rcd', 'FI01', { poles: 4 });
    const fa = s.pd(rh, 'rcbo', 'FA01', { residualMa: 30 });
    const dup = s.pd(rh, 'rcbo', 'FA01', { residualMa: 30, ratedCurrentA: 10 });
    const ak = s.pd(rh, 'knxActuator', 'AK1');
    s.connect(s.place('GEN-ZAS-1', 1000), fa);
    const f = s.findings();
    expect(f).toContainEqual({
      ruleId: 'PANEL.SPACE',
      severity: 'error',
      code: 'noSpace',
      params: { panel: 'RH', missing: 8, rows: 2, perRow: 18 },
      entity: { kind: 'panel', id: rh },
    });
    expect(f).toContainEqual({
      ruleId: 'PANEL.CONSISTENCY',
      severity: 'error',
      code: 'duplicateLabel',
      params: { panel: 'RH', label: 'FA01' },
      entity: { kind: 'panelDevice', id: dup },
    });
    expect(f).toContainEqual({
      ruleId: 'PANEL.CONSISTENCY',
      severity: 'warning',
      code: 'noPhase',
      params: { circuit: 'RH/FA01' },
      entity: { kind: 'circuit', panelDeviceId: fa, channel: 1 },
    });
    expect(f).toContainEqual({
      ruleId: 'PANEL.CONSISTENCY',
      severity: 'warning',
      code: 'noRating',
      params: { label: 'FA01' },
      entity: { kind: 'panelDevice', id: fa },
    });
    expect(f).toContainEqual({
      ruleId: 'PANEL.CONSISTENCY',
      severity: 'warning',
      code: 'noSupply',
      params: { label: 'AK1' },
      entity: { kind: 'panelDevice', id: ak },
    });
    // závažnější první
    expect(f[0]!.severity).toBe('error');
  });

  it('žaluziový aktor: jistič kanálů nad spínací proud kontaktů je varování', () => {
    const s = setup();
    const rh = s.panel('RH', 0);
    const fa1 = s.pd(rh, 'rcbo', 'FA14', { ratedCurrentA: 6 });
    const fa2 = s.pd(rh, 'rcbo', 'FA15', { ratedCurrentA: 16 });
    s.pd(rh, 'knxActuator', 'AK1', {
      channelType: 'blind',
      channels: 8,
      supplyId: fa1,
      channelMaxA: 6,
      channelSupplies: [null, null, null, null, fa2, fa2, null, fa2],
    });
    const over = s.findings().filter((f) => f.code === 'blindChannelOver');
    expect(over.map((f) => f.params)).toEqual([
      {
        label: 'AK1',
        channels: 'RH/AK1.E–RH/AK1.F, RH/AK1.H',
        breaker: 'FA15',
        a: '16',
        maxA: '6',
      },
    ]);
  });

  it('fáze přístroje: obvod přebírá fázi jističe, jistič mimo fáze svého chrániče je chyba', () => {
    const s = setup();
    const rh = s.panel('RH', 0);
    const fi = s.pd(rh, 'rcd', 'FI01', { phases: ['L1', 'L2'] });
    const fa1 = s.pd(rh, 'breaker', 'FA01', { rcdId: fi, phases: ['L2'], ratedCurrentA: 16 });
    const fa2 = s.pd(rh, 'breaker', 'FA02', { rcdId: fi, phases: ['L3'], ratedCurrentA: 16 });
    s.connect(s.place('GEN-ZAS-1', 1000), fa1);
    s.connect(s.place('GEN-ZAS-1', 2000), fa2);
    const f = s.findings();
    expect(codes(f)).not.toContain('PANEL.CONSISTENCY:noPhase');
    expect(f).toContainEqual({
      ruleId: 'PANEL.CONSISTENCY',
      severity: 'error',
      code: 'phaseMismatch',
      params: { label: 'FA02', phases: 'L3', rcd: 'FI01', rcdPhases: 'L1, L2' },
      entity: { kind: 'panelDevice', id: fa2 },
    });
    expect(f.filter((x) => x.code === 'phaseMismatch')).toHaveLength(1);
  });
});

it('kontroluje jističe zdrojů, elektroniky a jednotlivých kanálů, vynechá rezervu', () => {
  const s = setup(),
    rh = s.panel('RP', 0);
  const a = s.pd(rh, 'breaker', 'FA06'),
    b = s.pd(rh, 'breaker', 'FA07'),
    c = s.pd(rh, 'breaker', 'FA09');
  s.pd(rh, 'breaker', 'FA10');
  s.pd(rh, 'dcSupply', 'ZD', { supplyId: b });
  s.pd(rh, 'knxActuator', 'AK1', {
    channelType: 'blind',
    channels: 2,
    supplyId: a,
    channelSupplies: [null, c],
  });
  expect(
    s
      .findings()
      .filter((f) => f.code === 'noRating')
      .map((f) => f.params['label'])
      .sort(),
  ).toEqual(['FA06', 'FA07', 'FA09']);
});
it('samostatný spotřebič varuje jen na sdíleném vývodu', () => {
  const s = setup(),
    rh = s.panel('RP', 0),
    fa = s.pd(rh, 'breaker', 'FA03');
  const own = (code: string) => {
    const item = itemOf(code);
    return code === 'GEN-ZAS-1' && item?.electrical
      ? { ...item, electrical: { ...item.electrical, ownCircuit: true } }
      : item;
  };
  const issues = () =>
    collectFindings(s.p, { itemOf: own, profile }).filter((f) => f.code === 'ownCircuit');
  s.connect(s.place('GEN-ZAS-1', 500), fa);
  expect(issues()).toHaveLength(0);
  s.connect(s.place('GEN-ZAS-1', 700), fa);
  expect(issues()).toHaveLength(2);
});
it('rozliší chybějící adresu KNX od chybějící funkce tlačítka', () => {
  const s = setup();
  s.place('GEN-KNX-TL6', 200);
  expect(s.findings().map((f) => f.code)).toEqual(
    expect.arrayContaining(['buttonUnlinked', 'knxMissingAddress']),
  );
});

describe('CCT pásek a klávesy', () => {
  it('upozorní, jen když barvy ovládají opravdu přiřazené klávesy', () => {
    const s = setup();
    const ak = s.pd(s.panel('RP', 0), 'knxActuator', 'AK1', { channelType: 'ledCv', channels: 4 });
    s.connect(s.place('GEN-LED24-CCT', 1000), ak);
    const link = (channel: number, key?: number) =>
      s.run(
        addControlLink({
          controllerId: s.place('GEN-KNX-TL2', 2000 + channel),
          target: { kind: 'channel', panelDeviceId: ak, channel },
          function: 'dim',
          ...(key ? { binding: { key, long: false, action: 'brighter' as const } } : {}),
        }),
      );
    const split = () => s.findings().filter((f) => f.code === 'cctSplitKeys');
    link(1);
    link(2);
    expect(split()).toEqual([]);
    link(1, 1);
    link(2, 2);
    expect(split().map((f) => f.params['keys'])).toEqual(['1 → A, 2 → B']);
  });
});
