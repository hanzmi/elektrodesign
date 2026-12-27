import { type IdGenerator, createProject, createSeededIdGenerator } from '@ed/core';
import { type Finding, loadBuiltinProfile } from '@ed/rules';
import { describe, expect, it } from 'vitest';
import { complianceMatrix } from './compliance';

const profile = loadBuiltinProfile('CZ-2026-12');
const ids: IdGenerator = createSeededIdGenerator(5);
const base = createProject({ name: 'C' }, ids);
/** Samotná existence rozvaděče není důkaz, že proběhly všechny kontroly. */
const withPanel = { ...base, panels: { p1: {} as never } };

const row = (m: ReturnType<typeof complianceMatrix>, code: string) =>
  m.rows.find((r) => r.code === code)!;
const rule = (m: ReturnType<typeof complianceMatrix>, code: string, id: string) =>
  row(m, code).rules.find((r) => r.id === id)!;

describe('soulad s normami (matice norma → kontroly → stav projektu)', () => {
  it('nedoložený soulad, nález, chybějící hodnota a norma bez kontroly', () => {
    const findings: Finding[] = [
      {
        ruleId: 'RCD.SOCKETS',
        severity: 'error',
        code: 'socketNoRcd',
        params: {},
        entity: { kind: 'circuit', panelDeviceId: 'x', channel: 1 },
      },
      {
        ruleId: 'PANEL.PHASE_BALANCE',
        severity: 'info',
        code: 'missingValue',
        params: { param: 'maxImbalancePct' },
        entity: { kind: 'rule', ruleId: 'PANEL.PHASE_BALANCE' },
      },
    ];
    const m = complianceMatrix(withPanel, profile, findings);
    expect(rule(m, 'ČSN 33 2000-4-41 ed. 3', 'RCD.SOCKETS')).toMatchObject({
      status: 'violated',
      findings: 1,
    });
    expect(row(m, 'ČSN 33 2000-4-41 ed. 3').status).toBe('violated');
    expect(rule(m, 'ČSN 33 2130 ed. 4', 'PANEL.PHASE_BALANCE').status).toBe('missingValue');
    expect(row(m, 'ČSN 33 2130 ed. 4').status).toBe('incomplete');
    expect(rule(m, 'ČSN 33 2000-4-443', 'PANEL.SPD').status).toBe('unverified');
    expect(row(m, 'ČSN 33 2000-4-443').status).toBe('unverified');
    // Nevyplněný parametr se při návrhu nepoužije.
    expect(rule(m, 'ČSN 33 2000-7-701', 'CIRCUIT.OWN_BATHROOM').status).toBe('missingValue');
    expect(row(m, 'ČSN 33 2000-7-701').status).toBe('incomplete');
    // norma bez kontroly v aplikaci
    expect(row(m, 'ČSN EN 50575')).toMatchObject({ status: 'notChecked', rules: [] });
    // veřejné údaje u normy
    expect(row(m, 'ČSN 33 2130 ed. 4').publicInfo?.effective).toBe('2025-01-01');
    // každá norma jen jednou, i když je ve více oblastech
    expect(m.rows.filter((r) => r.code.startsWith('ČSN 33 2000-5-52'))).toHaveLength(1);
  });

  it('zdroje pravidel mimo přehled norem (KNX Association) jako další řádky; neimplementované pravidlo', () => {
    const m = complianceMatrix(withPanel, profile, []);
    const knx = m.rows.find((r) => r.code === 'KNX Association – specifikace TP1')!;
    expect(knx.rules.find((r) => r.id === 'KNX.TP1_SUPPLY')!.status).toBe('notImplemented');
    expect(knx.rules.find((r) => r.id === 'KNX.TP1_LENGTHS')!.status).toBe('applied');
  });

  it('bez rozvaděče kontroly neproběhly; vypnuté pravidlo; souhrn', () => {
    const m = complianceMatrix(base, profile, []);
    expect(rule(m, 'ČSN 33 2000-4-41 ed. 3', 'RCD.SOCKETS').status).toBe('noData');
    const off = {
      ...profile,
      rules: profile.rules.map((r) => (r.id === 'PANEL.SPD' ? { ...r, enabled: false } : r)),
    };
    expect(
      rule(complianceMatrix(withPanel, off, []), 'ČSN 33 2000-4-443', 'PANEL.SPD').status,
    ).toBe('disabled');
    const s = complianceMatrix(withPanel, profile, []).summary;
    expect(s.notChecked).toBeGreaterThan(50);
    expect(s.unverified + s.violated + s.incomplete + s.applied + s.notChecked + s.other).toBe(
      complianceMatrix(withPanel, profile, []).rows.length,
    );
  });
});

it('neoznačuje nevyplněné zóny za použité', () => {
  expect(rule(complianceMatrix(base, profile, []), 'ČSN 33 2130 ed. 4', 'ZONE.WALL').status).toBe(
    'missingValue',
  );
});

it('nepotvrdí ochranu chráničem, pokud chybí vybavovací proud', () => {
  const unknown: Finding = {
    ruleId: 'RCD.SOCKETS',
    severity: 'info',
    code: 'rcdResidualUnknown',
    params: {},
    entity: { kind: 'panelDevice', id: 'x' },
  };
  const m = complianceMatrix(withPanel, profile, [unknown]);
  expect(rule(m, 'ČSN 33 2000-4-41 ed. 3', 'RCD.SOCKETS')).toMatchObject({
    status: 'noData',
    source: { standard: 'ČSN 33 2000-4-41 ed. 3', clause: null },
    hasProjectOverrides: false,
  });
});

it('vlastní hodnota není doklad normy, chybějící podklady dimenzování se přiznají', () => {
  const p = {
    ...withPanel,
    rulesOverrides: {
      'CABLE.VOLTAGE_DROP': { maxDropPct: 1 },
      'CIRCUIT.OWN_BATHROOM': { required: true },
    },
  };
  const m = complianceMatrix(p, profile, []);
  expect(rule(m, 'ČSN 33 2130 ed. 4', 'CABLE.VOLTAGE_DROP')).toMatchObject({
    status: 'unverified',
    hasProjectOverrides: true,
  });
  const unknown: Finding = {
    ruleId: 'CABLE.VOLTAGE_DROP',
    severity: 'info',
    code: 'sizingUnknown',
    params: { count: 1, total: 1 },
    entity: { kind: 'rule', ruleId: 'CABLE.VOLTAGE_DROP' },
  };
  expect(
    rule(complianceMatrix(p, profile, [unknown]), 'ČSN 33 2130 ed. 4', 'CABLE.VOLTAGE_DROP').status,
  ).toBe('noData');
  expect(rule(m, 'ČSN 33 2000-7-701', 'CIRCUIT.OWN_BATHROOM')).toMatchObject({
    status: 'applied',
    hasProjectOverrides: true,
    source: { standard: 'ČSN 33 2000-7-701 ed. 3', clause: null },
  });
});
