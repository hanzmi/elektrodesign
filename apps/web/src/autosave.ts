import type { Project } from '@ed/core';
import { migrateProject, parseProject } from '@ed/io';
import Dexie, { type Table } from 'dexie';

/** Automatické ukládání do IndexedDB (SPEC: obnovení po pádu prohlížeče). Nic neodchází mimo prohlížeč. */
interface AutosaveRow {
  /** current = poslední stav; unreadable = odložený projekt, který se nepodařilo načíst. */
  key: 'current' | 'unreadable';
  project: Project;
  assets: Record<string, Uint8Array>;
  savedAt: string;
}

class EdDb extends Dexie {
  autosave!: Table<AutosaveRow, string>;
  constructor() {
    super('elektrodesign');
    this.version(1).stores({ autosave: 'key' });
  }
}

let db: EdDb | null = null;
function getDb(): EdDb | null {
  try {
    db ??= new EdDb();
    return db;
  } catch {
    return null;
  }
}

export async function loadAutosave(): Promise<{
  project: Project;
  assets: Record<string, Uint8Array>;
} | null> {
  let row: AutosaveRow | undefined;
  try {
    row = await getDb()?.autosave.get('current');
    if (!row) return null;
    // projekt uložený starší verzí aplikace se převede na aktuální schéma a znovu ověří
    const raw = row.project as unknown as Record<string, unknown>;
    return { project: parseProject(migrateProject(raw)), assets: row.assets };
  } catch {
    // nečitelný projekt nesmí přepsat nový prázdný projekt: odložíme ho stranou
    if (row)
      await getDb()
        ?.autosave.put({ ...row, key: 'unreadable' })
        .catch(() => undefined);
    return null;
  }
}

export async function writeAutosave(
  project: Project,
  assets: Record<string, Uint8Array>,
): Promise<void> {
  try {
    await getDb()?.autosave.put({
      key: 'current',
      project,
      assets,
      savedAt: new Date().toISOString(),
    });
  } catch {
    // úložiště může být nedostupné (anonymní okno); aplikace funguje dál bez autosave
  }
}

export function debounce<A extends unknown[]>(
  fn: (...args: A) => void,
  ms: number,
): (...args: A) => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  return (...args: A) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}
