import type { ImportProfile, Project } from '@ed/core';
import type { CatalogItem } from '@ed/catalog';
import type { BackupInfo } from '@ed/io';
import Dexie, { type Table } from 'dexie';
import type { BomTrade } from '@ed/electrical';
import type { ProjectCard } from './autosave';
import type { Comparison } from './mcpCompare';
import type { Share } from './share';
import type { DiaryDraft } from './editor/diaryDraft';
import type { OwnModel } from './modelStore';

/** Automatické ukládání do IndexedDB (SPEC: obnovení po pádu prohlížeče). Mimo prohlížeč jde jen sdílená stavba, a to zašifrovaná (share.ts). */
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

/** Návrh přijatý přes MCP a jak dopadl. */
export interface ProposalRecord {
  proposalId: string;
  projectId: string;
  /** Kdy návrh přišel a kdy se naposledy změnil jeho stav. */
  at: string;
  decidedAt?: string;
  tool: string;
  status: string;
  undoOf?: string;
  trades: BomTrade[];
  lines: string[];
  moreLines: number;
  /** Deník, faktury nebo ovládání obrazovky: popis se neukládá. */
  private: boolean;
  comparison?: Comparison;
}

class EdDb extends Dexie {
  proposals!: Table<ProposalRecord, string>;
  diaryDrafts!: Table<DiaryDraft, string>;
  /** Přístup ke sdíleným stavbám včetně klíčů; bez nich nejde stavba na serveru přečíst. */
  shares!: Table<Share, string>;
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
  /** Osobní knihovna 3D modelů. */
  models!: Table<OwnModel, string>;
  constructor() {
    super('elektrodesign');
    this.version(1).stores({ autosave: 'key' });
    this.version(2).stores({ autosave: 'key', importProfiles: 'id' });
    this.version(3).stores({ autosave: 'key', importProfiles: 'id', catalogItems: 'code' });
    this.version(4).stores({ documents: '', cards: 'key,savedAt', revisions: '' });
    this.version(5).stores({ backups: 'key', backupData: '', backupAssets: '' });
    this.version(6).stores({ proposals: 'proposalId,projectId' });
    this.version(7).stores({ diaryDrafts: 'projectId' });
    this.version(8).stores({ shares: 'projectId' });
    this.version(9).stores({ models: 'assetId,savedAt' });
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
