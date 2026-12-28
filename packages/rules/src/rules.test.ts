import { describe, expect, it } from 'vitest';
import {
  availableProfiles,
  effectiveRule,
  isRuleReady,
  listMissingValues,
  loadBuiltinProfile,
  parseProfile,
  ruleParam,
} from './index';

describe('profil pravidel CZ-2026-12', () => {
  const profile = loadBuiltinProfile('CZ-2026-12');

  it('projde schématem', () => {
    expect(availableProfiles).toContain('CZ-2026-12');
    expect(profile.country).toBe('CZ');
    expect(profile.rules.map((r) => r.id)).toContain('RCD.SOCKETS');
  });

  it('nevyplněné hodnoty z normy jsou null a hlásí se jako chybějící', () => {
    expect(listMissingValues(profile)).toEqual([
      { ruleId: 'RCD.SOCKETS', field: 'source.clause' },
      { ruleId: 'RCD.SOCKETS', field: 'params.maxSocketRating_A' },
      { ruleId: 'CIRCUIT.MAX_OUTLETS_SOCKET', field: 'source.clause' },
      { ruleId: 'CIRCUIT.MAX_OUTLETS_SOCKET', field: 'params.maxOutlets' },
      { ruleId: 'CIRCUIT.MAX_OUTLETS_LIGHTING', field: 'source.clause' },
      { ruleId: 'CIRCUIT.MAX_OUTLETS_LIGHTING', field: 'params.maxOutlets' },
      { ruleId: 'CIRCUIT.OWN_BATHROOM', field: 'source.clause' },
      { ruleId: 'CIRCUIT.OWN_BATHROOM', field: 'params.required' },
      { ruleId: 'CIRCUIT.OWN_OUTDOOR', field: 'source.clause' },
      { ruleId: 'CIRCUIT.OWN_OUTDOOR', field: 'params.required' },
      { ruleId: 'KNX.TP1_SEGMENT', field: 'source.clause' },
      { ruleId: 'KNX.TP1_SUPPLY', field: 'source.clause' },
      { ruleId: 'ZONE.WALL', field: 'source.clause' },
      { ruleId: 'ZONE.WALL', field: 'params.topFromCeilingMm' },
      { ruleId: 'ZONE.WALL', field: 'params.topWidthMm' },
      { ruleId: 'ZONE.WALL', field: 'params.bottomFromFloorMm' },
      { ruleId: 'ZONE.WALL', field: 'params.bottomWidthMm' },
      { ruleId: 'ZONE.WALL', field: 'params.verticalFromEdgeMm' },
      { ruleId: 'ZONE.WALL', field: 'params.verticalWidthMm' },
      { ruleId: 'KNX.TP1_LENGTHS', field: 'source.clause' },
      { ruleId: 'PANEL.SPD', field: 'source.clause' },
      { ruleId: 'PANEL.PHASE_BALANCE', field: 'source.clause' },
      { ruleId: 'PANEL.PHASE_BALANCE', field: 'params.maxImbalancePct' },
      { ruleId: 'PROTECTION.BREAKING', field: 'source.clause' },
      { ruleId: 'PROTECTION.SELECTIVITY', field: 'source.clause' },
      { ruleId: 'PROTECTION.SPD', field: 'source.clause' },
      { ruleId: 'LV.PERMANENT_LINK_MAX', field: 'source.clause' },
      { ruleId: 'LV.PERMANENT_LINK_MAX', field: 'params.maxLength_m' },
      { ruleId: 'LV.SEPARATION_POWER', field: 'source.clause' },
      { ruleId: 'LV.SEPARATION_POWER', field: 'params.minSeparation_mm' },
      { ruleId: 'LV.POE_BUDGET', field: 'source.clause' },
      { ruleId: 'LV.POE_BUDGET', field: 'params.reservePct' },
      { ruleId: 'EZS.BACKUP', field: 'source.clause' },
      { ruleId: 'EZS.BACKUP', field: 'params.backup_h' },
      { ruleId: 'EZS.BACKUP', field: 'params.usablePct' },
    ]);
  });

  it('každé pravidlo s chybějící hodnotou má TODO poznámku', () => {
    const missing = new Set(listMissingValues(profile).map((m) => m.ruleId));
    for (const rule of profile.rules.filter((r) => missing.has(r.id))) {
      expect(rule.todo?.length ?? 0).toBeGreaterThan(0);
    }
  });

  it('pravidlo s nevyplněným parametrem není připravené k použití', () => {
    const rule = profile.rules[0]!;
    expect(isRuleReady(rule)).toBe(false);
    expect(isRuleReady({ ...rule, params: { a: 1 } })).toBe(true);
    expect(isRuleReady({ ...rule, params: { a: 1 }, enabled: false })).toBe(false);
  });

  it('odmítne neznámý profil, duplicitní a špatně pojmenované pravidlo', () => {
    expect(() => loadBuiltinProfile('XX-0000-00')).toThrow(/Neznámý/);
    const rule = profile.rules[0]!;
    expect(() => parseProfile({ ...profile, rules: [rule, rule] })).toThrow(/Duplicitní/);
    expect(() => parseProfile({ ...profile, rules: [{ ...rule, id: 'spatne' }] })).toThrow();
    expect(() => parseProfile({ ...profile, rules: [{ ...rule, title: { en: 'x' } }] })).toThrow();
  });

  it('přepis z projektu doplní nevyplněný parametr, null přepis nic nemění', () => {
    expect(ruleParam(profile, {}, 'CIRCUIT.MAX_OUTLETS_SOCKET', 'maxOutlets')).toBeNull();
    const o = { 'CIRCUIT.MAX_OUTLETS_SOCKET': { maxOutlets: 10, neznamy: 3 } };
    expect(ruleParam(profile, o, 'CIRCUIT.MAX_OUTLETS_SOCKET', 'maxOutlets')).toBe(10);
    expect(effectiveRule(profile, o, 'CIRCUIT.MAX_OUTLETS_SOCKET')!.params).toEqual({
      maxOutlets: 10,
    });
    expect(
      ruleParam(profile, { 'KNX.TP1_SEGMENT': { budget: null } }, 'KNX.TP1_SEGMENT', 'budget'),
    ).toBe(256);
    expect(ruleParam(profile, {}, 'NEEXISTUJE.X', 'a')).toBeNull();
  });
});
