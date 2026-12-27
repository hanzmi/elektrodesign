import { it, expect } from 'vitest';
import { createProject, createSeededIdGenerator } from '@ed/core';
import { editorCatalog } from '../catalog';
import { routingOptionsFor, routedFor, tableFor } from './routing';
import { cableTable } from '@ed/electrical';
it('shares the editor snapshot and invalidates on settings, project or catalog changes', () => {
  const p = createProject({ name: 'Test' }, createSeededIdGenerator(1));
  const library: never[] = [];
  const catalog = editorCatalog(library, p.catalogItems);
  const opts = routingOptionsFor(catalog.byCode, p.rulesProfile, 10, 6);
  const cables = routedFor(p, opts);
  const table = tableFor(p, opts);
  expect(table).toEqual(cableTable(p, opts));
  expect(editorCatalog(library, p.catalogItems)).toBe(catalog);
  expect(routingOptionsFor(catalog.byCode, p.rulesProfile, 10, 6)).toBe(opts);
  expect(routedFor(p, opts)).toBe(cables);
  expect(tableFor(p, opts)).toBe(table);
  expect(routedFor({ ...p }, opts)).not.toBe(cables);
  expect(tableFor({ ...p }, opts)).not.toBe(table);
  const changed = routingOptionsFor(catalog.byCode, p.rulesProfile, 15, 6);
  expect(changed).not.toBe(opts);
  expect(changed.profile).toBe(opts.profile);
  const updated = editorCatalog(library, [
    { code: 'NEW', category: 'socket', name: 'Z', mounting: 'wall' },
  ]);
  expect(updated.byCode.has('NEW')).toBe(true);
  expect(catalog.byCode.has('NEW')).toBe(false);
  expect(routingOptionsFor(updated.byCode, p.rulesProfile, 15, 6).itemOf('NEW')).toBeTruthy();
});
