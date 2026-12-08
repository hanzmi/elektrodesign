import type { ImportProfile, Project } from '@ed/core';
import { importProfileSchema, migrateProject, parseProject } from '@ed/io';
import { type CatalogItem, catalogItemSchema } from '@ed/catalog';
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
  /** Knihovna importních profilů prohlížeče (M1b Q3). */
  importProfiles!: Table<ImportProfile, string>;
  /** Knihovna vlastních katalogových položek prohlížeče (M2 Q4). */
  catalogItems!: Table<CatalogItem, string>;
  constructor() {
    super('elektrodesign');
    this.version(1).stores({ autosave: 'key' });
    this.version(2).stores({ autosave: 'key', importProfiles: 'id' });
    this.version(3).stores({ autosave: 'key', importProfiles: 'id', catalogItems: 'code' });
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

export interface SetAsideProject {
  project: Project;
  assets: Record<string, Uint8Array>;
  savedAt: string;
}

/**
 * Odložený projekt (dříve nečitelný), pokud ho aktuální verze aplikace už umí načíst,
 * např. po doplnění migrace. Uživatel ho pak může obnovit jedním klikem.
 */
export async function loadSetAside(): Promise<SetAsideProject | null> {
  try {
    const row = await getDb()?.autosave.get('unreadable');
    if (!row) return null;
    const raw = row.project as unknown as Record<string, unknown>;
    return { project: parseProject(migrateProject(raw)), assets: row.assets, savedAt: row.savedAt };
  } catch {
    return null;
  }
}

/**
 * Po obnovení odloženého projektu: dosavadní projekt se odloží na jeho místo, aby se nic
 * neztratilo (prázdný projekt se neodkládá); bez `previous` se odložený projekt zahodí.
 */
export async function settleSetAside(previous?: {
  project: Project;
  assets: Record<string, Uint8Array>;
}): Promise<void> {
  try {
    const db = getDb();
    if (!db) return;
    const p = previous?.project;
    const hasContent =
      !!p &&
      (Object.keys(p.wallNodes).length > 0 ||
        Object.keys(p.rooms).length > 0 ||
        p.floorOrder.length > 1);
    if (previous && hasContent) {
      await db.autosave.put({
        key: 'unreadable',
        project: previous.project,
        assets: previous.assets,
        savedAt: new Date().toISOString(),
      });
    } else {
      await db.autosave.delete('unreadable');
    }
  } catch {
    // nedostupné úložiště: odložený projekt prostě zůstane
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

/** Profily z knihovny prohlížeče; neplatné záznamy se přeskočí. */
export async function loadProfileLibrary(): Promise<ImportProfile[]> {
  try {
    const rows = (await getDb()?.importProfiles.toArray()) ?? [];
    return rows.flatMap((r) => {
      const parsed = importProfileSchema.safeParse(r);
      return parsed.success ? [parsed.data as ImportProfile] : [];
    });
  } catch {
    return [];
  }
}

export async function saveProfileToLibrary(profile: ImportProfile): Promise<void> {
  try {
    await getDb()?.importProfiles.put(structuredClone(profile));
  } catch {
    // knihovna je jen pohodlí; kopie profilu zůstává v projektu
  }
}

/** Vlastní katalogové položky z knihovny prohlížeče; neplatné se přeskočí. */
export async function loadCatalogLibrary(): Promise<CatalogItem[]> {
  try {
    const rows = (await getDb()?.catalogItems.toArray()) ?? [];
    return rows.flatMap((r) => {
      const parsed = catalogItemSchema.safeParse(r);
      return parsed.success ? [parsed.data] : [];
    });
  } catch {
    return [];
  }
}

export async function saveCatalogLibrary(items: readonly CatalogItem[]): Promise<void> {
  try {
    await getDb()?.catalogItems.bulkPut(items.map((i) => structuredClone(i)));
  } catch {
    // knihovna je pohodlí navíc; položky zůstávají i v projektu
  }
}
