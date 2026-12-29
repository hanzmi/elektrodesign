import { readFileSync } from 'node:fs';
import { DEFAULT_CATALOG_CZ, dinProducts } from '@ed/catalog';
import type { Project } from '@ed/core';
import { cableTable, modelEffect, projectBom, setPanelDeviceModel } from '@ed/electrical';
import { createSeededIdGenerator, execute } from '@ed/core';
import { loadEdc } from '@ed/io';
import { loadBuiltinProfile } from '@ed/rules';
import { describe, expect, it } from 'vitest';
import { editorCatalog } from './catalog';
import cs from './locales/cs.json';
import { NO_QUERY, isFiltered, pickRows, pickerRows, productFacts } from './productPicker';
import { productRows } from './productRows';

const house: Project = loadEdc(
  new Uint8Array(readFileSync(new URL('../../../fixtures/m4/reference.edc', import.meta.url))),
).project;
const own = {
  catalog: 'din',
  kind: 'breaker',
  name: 'Zkušební jistič',
  manufacturer: 'Test',
  code: 'DIN-TEST',
  priceCzk: 240,
  parameters: { ratedCurrentA: 16, characteristic: 'B' },
};
const p = { ...house, catalogItems: [own] } as unknown as Project;
const text = (key: string) =>
  key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], cs);
const rows = pickerRows(p, editorCatalog([], p.catalogItems).catalog.items, [], (g) =>
  String(text(g)),
);
const none = { favorites: [] as string[], recent: [] as string[] };

describe('výběr výrobku', () => {
  it('každá položka má jeden řádek, kategorii a české názvy údajů', () => {
    expect(new Set(rows.map((r) => r.code)).size).toBe(rows.length);
    expect(rows.length).toBeGreaterThan(200);
    for (const r of rows) {
      expect(text(r.group), r.group).toEqual(expect.any(String));
      for (const f of productFacts(r)) {
        expect(text(`picker.fact.${f.key}`), f.key).toEqual(expect.any(String));
        expect(f.value).not.toBeNull();
      }
    }
  });
  it('odliší obecný typ, výrobek a vlastní položku', () => {
    const of = (code: string) => rows.find((r) => r.code === code)!.nature;
    expect(of('GEN-ZAS-1')).toBe('generic');
    expect(of('OEZ-41640')).toBe('product');
    expect(of('DIN-TEST')).toBe('own');
  });
  it('hledá s diakritikou i bez ní a podle kódu, filtry jdou zrušit', () => {
    const codes = (q: object, prefs = none) =>
      pickRows(rows, { ...NO_QUERY, ...q }, prefs).map((r) => r.code);
    expect(codes({ search: 'zkušební jistič' })).toEqual(['DIN-TEST']);
    expect(codes({ search: 'JISTIC zkusebni' })).toEqual(['DIN-TEST']);
    expect(codes({ search: 'din-test' })).toEqual(['DIN-TEST']);
    expect(codes({ search: 'jistic oez 41640' })).toContain('OEZ-41640');
    expect(codes({ nature: 'own' })).toEqual(['DIN-TEST']);
    expect(codes({ manufacturer: 'Test', group: 'panelDevice.kind.rcd' })).toEqual([]);
    const prefs = { favorites: ['GEN-ZAS-1'], recent: ['OEZ-41640', 'GEN-ZAS-1'] };
    expect(codes({ only: 'star' }, prefs)).toEqual(['GEN-ZAS-1']);
    expect(codes({ only: 'recent' }, prefs)).toEqual(['OEZ-41640', 'GEN-ZAS-1']);
    expect(isFiltered(NO_QUERY)).toBe(false);
    expect(isFiltered({ ...NO_QUERY, only: 'star' })).toBe(true);
    expect(codes(NO_QUERY)).toHaveLength(rows.length);
  });
  it('MCP a výběr mají stejné údaje i cenu', () => {
    for (const r of productRows(p, DEFAULT_CATALOG_CZ.items)) {
      if (r.catalog === 'series') continue;
      const mine = rows.find((x) => x.code === r.code)!;
      expect([mine.priceCzk, mine.unit, mine.orderCode]).toEqual([r.priceCzk, r.unit, r.orderCode]);
    }
  });
});

it('výrobek na přístroji: ohlášené změny se provedou, ostatní hodnoty zůstanou a cena sedí s výkazem', () => {
  const pd = Object.values(p.panelDevices).find((x) => x.kind === 'breaker')!;
  const model = dinProducts(p).find((m) => m.code === 'DIN-TEST')!;
  const start: Project = {
    ...p,
    panelDevices: { ...p.panelDevices, [pd.id]: { ...pd, breakingKa: 10 } },
  };
  const effect = modelEffect(start.panelDevices[pd.id]!, model);
  expect(effect.changed).toContainEqual({ key: 'ratedCurrentA', from: null, to: 16 });
  expect(effect.kept).toContainEqual({ key: 'breakingKa', value: 10 });
  const next = execute(start, setPanelDeviceModel({ id: pd.id, modelCode: model.code }), {
    ids: createSeededIdGenerator(1),
    actor: 'user',
  }).state;
  const after = next.panelDevices[pd.id]!;
  for (const c of effect.changed) expect(after[c.key]).toBe(c.to);
  for (const k of effect.kept) expect(after[k.key]).toBe(k.value);
  const opts = {
    itemOf: (c: string) => DEFAULT_CATALOG_CZ.items.find((i) => i.code === c) ?? null,
    profile: loadBuiltinProfile('CZ-2026-12'),
  };
  const line = projectBom(next, DEFAULT_CATALOG_CZ, cableTable(next, opts)).lines.find((l) =>
    JSON.stringify(l).includes('DIN-TEST'),
  );
  expect(JSON.stringify(line)).toMatch(/240|24000/);
});
