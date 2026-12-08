import { describe, expect, it } from 'vitest';
import {
  availableProfiles,
  isRuleReady,
  listMissingValues,
  loadBuiltinProfile,
  parseProfile,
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
});
