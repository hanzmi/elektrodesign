import { describe, expect, it } from 'vitest';
import { loadBuiltinProfile } from '../profiles/index';
import { normBase, normsOverview, publicInfoFor, rulesForNorm, searchNorms } from './index';

const profile = loadBuiltinProfile('CZ-2026-12');

describe('přehled norem (nápověda)', () => {
  it('skupiny s normami, priority a odkazy na ověření v katalogu ČAS', () => {
    expect(normsOverview.groups.length).toBeGreaterThanOrEqual(10);
    expect(normsOverview.groups.every((g) => g.norms.length > 0)).toBe(true);
    expect(normsOverview.priority.filter((p) => p.priority === 1)).toHaveLength(8);
    expect(normsOverview.verifyAt.map((v) => v.url)).toContain(
      'https://csnonline.agentura-cas.cz/',
    );
    // každá norma z priorit je v některé skupině (aspoň jako soubor)
    const codes = normsOverview.groups.flatMap((g) => g.norms.map((n) => normBase(n.code)));
    for (const p of normsOverview.priority)
      expect(
        codes.some((c) => c === normBase(p.code) || c.startsWith(`${normBase(p.code)}-`)),
      ).toBe(true);
  });

  it('základ označení bez edice', () => {
    expect(normBase('ČSN 33 2130 ed. 4')).toBe('ČSN 33 2130');
    expect(normBase('ČSN EN IEC 61439-1')).toBe('ČSN EN IEC 61439-1');
  });

  it('pravidla kontrol, která z normy vycházejí (shoda bez edice, soubor zahrne části)', () => {
    expect(rulesForNorm('ČSN 33 2000-4-41', profile).map((r) => r.id)).toContain('RCD.SOCKETS');
    expect(rulesForNorm('ČSN 33 2000-4-41 ed. 3', profile).map((r) => r.id)).toContain(
      'RCD.SOCKETS',
    );
    expect(rulesForNorm('ČSN 33 2000-4-4', profile)).toEqual([]);
    expect(rulesForNorm('ČSN EN 50575', profile)).toEqual([]);
  });

  it('hledání bez ohledu na diakritiku a velikost písmen, i v praxi a poznámkách skupiny', () => {
    const r = searchNorms(normsOverview, 'koupelny');
    expect(r.flatMap((g) => g.norms.map((n) => n.code))).toContain('ČSN 33 2000-7-701');
    expect(searchNorms(normsOverview, 'KOUPELNY')).toEqual(r);
    const knx = searchNorms(normsOverview, 'souběh knx');
    expect(knx.map((g) => g.id)).toContain('knx');
    expect(searchNorms(normsOverview, '50173-4')[0]!.norms.map((n) => n.code)).toEqual([
      'ČSN EN 50173-4',
    ]);
    expect(searchNorms(normsOverview, '')).toHaveLength(normsOverview.groups.length);
    expect(searchNorms(normsOverview, 'zzzz')).toEqual([]);
  });

  it('veřejné údaje: podle označení bez edice, vždy se zdrojem a datem dohledání', () => {
    const i = publicInfoFor(normsOverview, 'ČSN 33 2130 ed. 4');
    expect(i).toMatchObject({ edition: 'ed. 4', effective: '2025-01-01' });
    expect(publicInfoFor(normsOverview, 'ČSN EN 50575')).toBeNull();
    for (const info of Object.values(normsOverview.publicInfo)) {
      expect(info.sources.length).toBeGreaterThan(0);
      expect(info.sources.every((x) => x.url.startsWith('http'))).toBe(true);
      expect(info.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(info.summary.length).toBeGreaterThan(0);
    }
  });
});
