import { readFileSync } from 'node:fs';
import type { Project } from '@ed/core';
import { describe, expect, it } from 'vitest';
import {
  BACKUP_INTERVAL_MS,
  type BackupInfo,
  backupDue,
  backupsToDrop,
  compareProjects,
  projectAssetIds,
  usedAssets,
} from './backup';
import { loadEdc, packEdc, unpackEdc } from './edc';

const reference = () =>
  loadEdc(readFileSync(new URL('../../../fixtures/m4/reference.edc', import.meta.url))).project;
const at = (iso: string, reason: BackupInfo['reason'] = 'auto', projectId = 'p'): BackupInfo => ({
  key: projectId + reason + iso,
  projectId,
  savedAt: iso,
  reason,
});

describe('kdy zálohovat', () => {
  const now = new Date('2026-05-01T12:00:00Z');
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  it('bez zálohy hned, pak až po uplynutí intervalu', () => {
    expect(backupDue([], 'p', now)).toBe(true);
    expect(backupDue([at(ago(BACKUP_INTERVAL_MS - 1))], 'p', now)).toBe(false);
    expect(backupDue([at(ago(BACKUP_INTERVAL_MS))], 'p', now)).toBe(true);
  });
  it('nepočítá jiné projekty, nečitelná data ani záznam z budoucnosti', () => {
    expect(
      backupDue([at(ago(0), 'auto', 'jiny'), at(ago(0), 'unreadable'), at(ago(-5000))], 'p', now),
    ).toBe(true);
  });
});

describe('co smí vypadnout', () => {
  const minutes = Array.from({ length: 15 }, (_, i) =>
    at(`2026-05-20T10:${String(i).padStart(2, '0')}:00Z`),
  );
  const days = Array.from({ length: 20 }, (_, i) =>
    at(`2026-04-${String(i + 1).padStart(2, '0')}T10:00:00Z`),
  );
  it('nechá 10 posledních a jednu denně ze 14 dnů práce', () => {
    const kept = [...minutes, ...days].filter(
      (r) => !backupsToDrop([...days, ...minutes]).includes(r),
    );
    // 10 z posledního dne + 13 starších dnů
    expect(kept).toEqual([...minutes.slice(5), ...days.slice(7)]);
  });
  it('ruční a nečitelné nevypadnou ani při plném úložišti, průběžná zůstane poslední', () => {
    const fixed = [at('2020-01-01T00:00:00Z', 'manual'), at('2020-01-01T00:00:00Z', 'unreadable')];
    const other = at('2021-01-01T00:00:00Z', 'auto', 'jiny');
    const drop = backupsToDrop([...fixed, other, ...minutes], true);
    expect(drop).toHaveLength(14);
    expect(drop).not.toContain(minutes[14]);
    expect(drop).not.toContain(other);
    expect(drop.every((r) => r.reason === 'auto')).toBe(true);
  });
  it('stavů před obnovou zůstane 5', () => {
    const rows = minutes.map((r) => ({ ...r, reason: 'restore' as const }));
    expect(backupsToDrop(rows)).toHaveLength(10);
  });
});

describe('porovnání projektů', () => {
  it('shodný projekt nemá rozdíl', () => {
    expect(compareProjects(reference(), reference())).toEqual([]);
  });
  it('pozná ztracenou vazbu, změněný prvek, přidanou položku i nastavení', () => {
    const before = reference();
    const after = structuredClone(before) as Project;
    const [link] = Object.keys(after.connections);
    delete (after.connections as Record<string, unknown>)[link!];
    Object.values(after.devices)[0]!.label = 'Změna';
    after.catalogItems = [{ code: 'X' } as Project['catalogItems'][number]];
    after.voltageV = 231;
    expect(compareProjects(before, after)).toEqual([
      { group: 'devices', added: 0, removed: 0, changed: 1 },
      { group: 'links', added: 0, removed: 1, changed: 0 },
      { group: 'catalog', added: 1, removed: 0, changed: 0 },
      { group: 'settings', added: 0, removed: 0, changed: 1 },
    ]);
  });
});

it('použité podklady: výkres podlaží, faktura a fotky deníku bez duplicit', () => {
  const p = reference() as Project;
  const floor = Object.values(p.floors)[0]!;
  const project = {
    ...p,
    floors: { ...p.floors, [floor.id]: { ...floor, underlay: { assetId: 'a.pdf' } } },
    invoices: [{ attachment: { assetId: 'invoices/f.pdf' } }, {}],
    diary: [{ photos: ['diary/1.jpg', 'a.pdf'] }],
  } as unknown as Project;
  expect(projectAssetIds(project)).toEqual(['a.pdf', 'invoices/f.pdf', 'diary/1.jpg']);
  const one = new Uint8Array([1]);
  expect(usedAssets(project, { 'a.pdf': one, 'stary.pdf': one })).toEqual({ 'a.pdf': one });
});

it('nečitelný projekt jde zabalit a rozbalit beze změny, načíst ne', () => {
  const raw = { schemaVersion: 9999, name: 'Z budoucna', extra: [1, { a: null }] };
  const bytes = packEdc(raw, { assets: { 'a.pdf': new Uint8Array([7]) } });
  expect(unpackEdc(bytes)).toMatchObject({ raw, assets: { 'a.pdf': new Uint8Array([7]) } });
  expect(() => loadEdc(bytes)).toThrow();
  expect(unpackEdc(packEdc(undefined)).raw).toBeNull();
});
