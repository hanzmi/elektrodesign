import {
  type BackupReason,
  backupDue,
  backupsToDrop,
  loadEdc,
  packEdc,
  saveEdc,
  unpackEdc,
  usedAssets,
} from '@ed/io';
import { type BackupMeta, type DocumentData, openDb } from './db';

/**
 * Verzované zálohy projektu v IndexedDB. Záloha je samostatná kopie: vzniká v jiné transakci než
 * automatické uložení, takže její chyba neohrozí uložení a chyba uložení neohrozí ji.
 */

/** Záloha má jiný obsah, než s jakým byla uložená. */
export class DamagedBackup extends Error {}

/** Stejný obsah má dát stejný otisk, proto je čas v manifestu pevný. Skutečný je v přehledu. */
const FIXED_TIME = '2026-01-01T00:00:00.000Z';

async function digest(bytes: Uint8Array): Promise<string> {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
  return Array.from(sum, (n) => n.toString(16).padStart(2, '0')).join('');
}

// Podklady se v paměti nemění, jen nahrazují. PDF se tak nehashuje při každé záloze.
const hashes = new WeakMap<Uint8Array, string>();
async function assetHash(bytes: Uint8Array): Promise<string> {
  const known = hashes.get(bytes);
  if (known) return known;
  const hash = await digest(bytes);
  hashes.set(bytes, hash);
  return hash;
}

export interface PreparedBackup {
  meta: BackupMeta;
  data: Uint8Array;
  files: Map<string, Uint8Array>;
}

async function prepare(
  fields: Pick<BackupMeta, 'key' | 'projectId' | 'name' | 'savedAt' | 'reason' | 'counts'>,
  data: Uint8Array,
  assets: Readonly<Record<string, Uint8Array>>,
): Promise<PreparedBackup> {
  const files = new Map<string, Uint8Array>();
  const names: Record<string, string> = {};
  for (const [name, bytes] of Object.entries(assets)) {
    const hash = await assetHash(bytes);
    names[name] = hash;
    files.set(hash, bytes);
  }
  return { meta: { ...fields, hash: await digest(data), assets: names }, data, files };
}

/** Nečitelná data tak, jak jsou. Klíč podle obsahu, takže opakovaný start nepřidá kopii. */
export async function prepareUnreadable(row: {
  project: unknown;
  assets?: Record<string, Uint8Array>;
  savedAt?: string;
}): Promise<PreparedBackup> {
  const raw = row.project as { id?: unknown; name?: unknown } | null | undefined;
  const count = (key: string) => {
    const value = (raw as Record<string, unknown> | null | undefined)?.[key];
    return value && typeof value === 'object' ? Object.keys(value).length : 0;
  };
  const prepared = await prepare(
    {
      key: '',
      projectId: typeof raw?.id === 'string' ? raw.id : '',
      name: typeof raw?.name === 'string' ? raw.name : '',
      savedAt: row.savedAt ?? new Date().toISOString(),
      reason: 'unreadable',
      counts: { floors: count('floors'), walls: count('walls'), devices: count('devices') },
    },
    packEdc(row.project, { savedAt: FIXED_TIME }),
    row.assets ?? {},
  );
  prepared.meta.key = 'unreadable:' + prepared.meta.hash;
  return prepared;
}

/** Tabulky, které musí být v transakci kolem `putBackup`. */
export function backupTables() {
  const db = openDb();
  return [db.backups, db.backupData, db.backupAssets];
}

/** Zápis připravené zálohy uvnitř transakce volajícího. */
export async function putBackup({ meta, data, files }: PreparedBackup): Promise<void> {
  const db = openDb();
  const stored = new Set(await db.backupAssets.toCollection().primaryKeys());
  for (const [hash, bytes] of files) if (!stored.has(hash)) await db.backupAssets.put(bytes, hash);
  await db.backupData.put(data, meta.key);
  await db.backups.put(meta);
}

async function drop(keys: string[]): Promise<void> {
  if (!keys.length) return;
  const db = openDb();
  await db.backups.bulkDelete(keys);
  await db.backupData.bulkDelete(keys);
  const used = new Set((await db.backups.toArray()).flatMap((m) => Object.values(m.assets)));
  const stored = await db.backupAssets.toCollection().primaryKeys();
  await db.backupAssets.bulkDelete(stored.filter((hash) => !used.has(hash)));
}

/** Přehled od nejnovější. */
export async function listBackups(projectId?: string): Promise<BackupMeta[]> {
  const rows = await openDb().backups.toArray();
  return rows
    .filter((r) => projectId === undefined || r.projectId === projectId)
    .sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : 0));
}

/**
 * Uloží zálohu platného projektu a uklidí přebytečné. Neplatný projekt vyhodí chybu, takže se
 * mezi zálohy nedostane. Je-li poslední záloha shodná, vrátí ji a novou nezaloží.
 */
export async function createBackup(
  { project, assets }: DocumentData,
  reason: Exclude<BackupReason, 'unreadable'>,
  now = new Date(),
): Promise<BackupMeta> {
  const next = await prepare(
    {
      key: crypto.randomUUID(),
      projectId: project.id,
      name: project.name,
      savedAt: now.toISOString(),
      reason,
      counts: {
        floors: project.floorOrder.length,
        walls: Object.keys(project.walls).length,
        devices: Object.keys(project.devices).length,
      },
    },
    saveEdc(project, { savedAt: FIXED_TIME }),
    usedAssets(project, assets),
  );
  const db = openDb();
  return db.transaction('rw', backupTables(), async () => {
    const [latest] = (await listBackups(project.id)).filter((r) => r.reason !== 'unreadable');
    if (
      latest?.hash === next.meta.hash &&
      JSON.stringify(latest.assets) === JSON.stringify(next.meta.assets)
    ) {
      // ruční záloha nesmí později vypadnout jako průběžná
      if (reason !== 'manual' || latest.reason === 'manual') return latest;
      const kept = { ...latest, reason };
      await db.backups.put(kept);
      return kept;
    }
    await putBackup(next);
    await drop(backupsToDrop(await db.backups.toArray()).map((r) => r.key));
    return next.meta;
  });
}

/** Průběžná záloha po uložení projektu, nejvýš jednou za `BACKUP_INTERVAL_MS`. */
export async function autoBackup(doc: DocumentData, now = new Date()): Promise<BackupMeta | null> {
  const rows = await listBackups(doc.project.id);
  return backupDue(rows, doc.project.id, now) ? createBackup(doc, 'auto', now) : null;
}

/** Plné úložiště: uvolní starší průběžné zálohy, poslední nechá. Vrací počet uvolněných. */
export async function freeBackups(): Promise<number> {
  const db = openDb();
  return db.transaction('rw', backupTables(), async () => {
    const keys = backupsToDrop(await db.backups.toArray(), true).map((r) => r.key);
    await drop(keys);
    return keys.length;
  });
}

export async function deleteBackup(key: string): Promise<void> {
  await openDb().transaction('rw', backupTables(), () => drop([key]));
}

async function readStored(key: string) {
  const db = openDb();
  const { meta, data, stored } = await db.transaction('r', backupTables(), async () => {
    const meta = await db.backups.get(key);
    if (!meta) throw Error('Záloha nenalezena.');
    const stored = await db.backupAssets.bulkGet(Object.values(meta.assets));
    return { meta, data: await db.backupData.get(key), stored };
  });
  const assets: Record<string, Uint8Array> = {};
  const missing: string[] = [];
  for (const [i, [name, hash]] of Object.entries(meta.assets).entries()) {
    const bytes = stored[i];
    if (bytes && (await digest(bytes)) === hash) assets[name] = bytes;
    else missing.push(name);
  }
  return { meta, data, assets, missing };
}

export interface LoadedBackup extends DocumentData {
  meta: BackupMeta;
  /** Podklady, které v záloze chybí nebo jsou poškozené. Projekt jde obnovit i bez nich. */
  missing: string[];
}

/** Načte a ověří zálohu. Nic nemění; starší schéma se převede jako u souboru .edc. */
export async function readBackup(key: string): Promise<LoadedBackup> {
  const { meta, data, assets, missing } = await readStored(key);
  if (!data || (await digest(data)) !== meta.hash)
    throw new DamagedBackup('Záloha je poškozená. Vyberte jinou.');
  return { meta, project: loadEdc(data).project, assets, missing };
}

/** Nejnovější záloha, kterou jde opravdu načíst; bez ID projektu ze všech. */
export async function latestUsableBackup(projectId?: string): Promise<BackupMeta | null> {
  for (const meta of await listBackups(projectId || undefined)) {
    if (meta.reason === 'unreadable') continue;
    try {
      await readBackup(meta.key);
      return meta;
    } catch {
      // poškozená záloha, zkusíme starší
    }
  }
  return null;
}

/** Záloha jako soubor .edc s podklady; nečitelná data beze změny pro pozdější verzi aplikace. */
export async function exportBackup(key: string): Promise<{ meta: BackupMeta; bytes: Uint8Array }> {
  const { meta, data, assets } = await readStored(key);
  if (!data) throw new DamagedBackup('Záloha je poškozená. Vyberte jinou.');
  return { meta, bytes: packEdc(unpackEdc(data).raw, { savedAt: meta.savedAt, assets }) };
}

/** Akce otevřeného editoru pro schválené návrhy MCP; nastavuje je App. */
export const backupActions: {
  create: (() => Promise<void>) | null;
  restore: ((key: string) => Promise<void>) | null;
} = { create: null, restore: null };
