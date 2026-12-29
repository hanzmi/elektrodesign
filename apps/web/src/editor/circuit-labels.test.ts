import { readFileSync } from 'node:fs';
import { DEFAULT_CATALOG_CZ } from '@ed/catalog';
import { circuitLabels, projectCatalogItems } from '@ed/electrical';
import { loadEdc } from '@ed/io';
import { expect, it } from 'vitest';
import { labelsFor } from './circuit-labels';

it('štítky se pro stejný projekt a katalog spočítají jednou, po změně znovu', () => {
  const file = new URL('../../../../fixtures/m4/reference.edc', import.meta.url);
  const { project } = loadEdc(new Uint8Array(readFileSync(file)));
  const byCode = projectCatalogItems(project, DEFAULT_CATALOG_CZ);
  const first = labelsFor(project, byCode);
  expect(first.size).toBeGreaterThan(0);
  expect(first).toEqual(
    circuitLabels(project, (id) => byCode.get(project.devices[id]!.catalogCode)?.category ?? null),
  );
  expect(labelsFor(project, byCode)).toBe(first);

  const next = labelsFor({ ...project, connections: {} }, byCode);
  expect(next).not.toEqual(first);
  expect(labelsFor(project, new Map(byCode))).not.toBe(first);
});
