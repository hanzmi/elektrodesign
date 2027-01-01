import { readFileSync } from 'node:fs';
import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import { expect, it } from 'vitest';

it('odhad značek z DXF nabízí jen prvky z katalogu, které jdou do půdorysu', () => {
  const source = readFileSync(
    new URL('../../../../packages/import/src/dxf/devices.ts', import.meta.url),
    'utf8',
  );
  const items = new Map(DEFAULT_CATALOG_CZ.items.map((i) => [i.code, i]));
  const codes = [...source.matchAll(/'(GEN-[A-Z0-9-]+)'/g)].map((m) => m[1]!);
  codes.push(...['1', '2', '3', '5', '6', '7'].map((n) => `GEN-SP-${n}`));
  codes.push(...['1', '5', '6'].map((n) => `GEN-SP-${n}-IP44`));
  expect(codes.length).toBeGreaterThan(50);
  expect(codes.filter((c) => (items.get(c)?.mounting ?? 'din') === 'din')).toEqual([]);
});
