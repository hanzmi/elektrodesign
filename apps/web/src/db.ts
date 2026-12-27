import type { ImportProfile, Project } from '@ed/core';
import type { CatalogItem } from '@ed/catalog';
import type { BackupInfo } from '@ed/io';
import Dexie, { type Table } from 'dexie';
import type { ProjectCard } from './autosave';

/** Automatické ukládání do IndexedDB (SPEC: obnovení po pádu prohlížeče). Nic neodchází mimo prohlížeč. */
export interface AutosaveRow {
  /** current = poslední stav; unreadable = odložený projekt, který se nepodařilo načíst. */
  key: 'current' | 'unreadable';
  project: Project;
  assets: Record<string, Uint8Array>;
  savedAt: string;
}

export type DocumentData = Pick<AutosaveRow, 'project' | 'assets'>;

/** Přehled zálohy; data a podklady jsou vedle, aby šel seznam načíst bez nich. */
export interface BackupMeta extends BackupInfo {
  name: string;
  /** SHA-256 dat, podle kterého se pozná poškozená i shodná záloha. */
  hash: string;
  /** Název podkladu → SHA-256 obsahu. Stejný podklad je uložený jednou pro všechny zálohy. */
  assets: Record<string, string>;
  counts: { floors: number; walls: number; devices: number };
}

class EdDb extends Dexie {
  documents!: Table<DocumentData, string>;
  cards!: Table<ProjectCard, string>;
  revisions!: Table<string, string>;
  autosave!: Table<AutosaveRow, string>;
  /** Knihovna importních profilů prohlížeče (M1b Q3). */
  importProfiles!: Table<ImportProfile, string>;
  /** Knihovna vlastních katalogových položek prohlížeče (M2 Q4). */
  catalogItems!: Table<CatalogItem, string>;
  backups!: Table<BackupMeta, string>;
  /** Projekt zálohy jako .edc bez podkladů. */
  backupData!: Table<Uint8Array, string>;
  backupAssets!: Table<Uint8Array, string>;
  constructor() {
    super('elektrodesign');
    this.version(1).stores({ autosave: 'key' });
    this.version(2).stores({ autosave: 'key', importProfiles: 'id' });
    this.version(3).stores({ autosave: 'key', importProfiles: 'id', catalogItems: 'code' });
    this.version(4).stores({ documents: '', cards: 'key,savedAt', revisions: '' });
    this.version(5).stores({ backups: 'key', backupData: '', backupAssets: '' });
  }
}

let db: EdDb | null = null;
export function getDb(): EdDb | null {
  try {
    db ??= new EdDb();
    return db;
  } catch {
    return null;
  }
}

/** Databáze, nebo chyba pro volající, kteří výpadek musí ohlásit. */
export function openDb(): EdDb {
  const db = getDb();
  if (!db) throw Error('Úložiště prohlížeče není dostupné.');
  return db;
}
