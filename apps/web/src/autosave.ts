import type { Project } from '@ed/core';
import { parseProject } from '@ed/io';
import Dexie, { type Table } from 'dexie';

/** Automatické ukládání do IndexedDB (SPEC: obnovení po pádu prohlížeče). Nic neodchází mimo prohlížeč. */
interface AutosaveRow {
  key: 'current';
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
  try {
    const row = await getDb()?.autosave.get('current');
    if (!row) return null;
    // projekt uložený starší verzí aplikace se znovu ověří; při chybě se ignoruje
    return { project: parseProject(row.project), assets: row.assets };
  } catch {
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
