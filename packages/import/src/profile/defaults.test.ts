import { describe, expect, it } from 'vitest';
import { ALLPLAN_PROJEKCE_A, forkProfile, isBuiltInProfile, knownProfiles } from './defaults';

describe('výchozí profily', () => {
  it('úprava výchozího profilu vytvoří kopii s novým id a názvem', () => {
    expect(isBuiltInProfile(ALLPLAN_PROJEKCE_A.id)).toBe(true);
    const fork = forkProfile(ALLPLAN_PROJEKCE_A, { id: 'n1', name: 'Allplan (upraveno)' });
    expect(fork).toMatchObject({ id: 'n1', name: 'Allplan (upraveno)', generator: 'ALLPLAN' });
    expect(fork.styleRules).toEqual(ALLPLAN_PROJEKCE_A.styleRules);
    expect(fork.styleRules).not.toBe(ALLPLAN_PROJEKCE_A.styleRules);
    // vlastní profil se nekopíruje
    expect(forkProfile(fork, { id: 'x', name: 'y' })).toBe(fork);
  });

  it('výchozí profil vždy v původní podobě, i když ho knihovna nebo projekt přepsaly', () => {
    const overwritten = { ...ALLPLAN_PROJEKCE_A, styleRules: [] };
    const own = { id: 'o', name: 'Vlastní', styleRules: [], wallThicknessesMm: [] };
    const all = knownProfiles([overwritten, own], [own, overwritten]);
    expect(all.map((p) => p.id)).toEqual(['o', ALLPLAN_PROJEKCE_A.id]);
    expect(all[1]).toBe(ALLPLAN_PROJEKCE_A);
  });
});
