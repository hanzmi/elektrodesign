import type { ImportProfile, Project } from '@ed/core';
import { importProfileSchema, migrateProject, parseProject, projectAssetIds } from '@ed/io';
import { type CatalogItem, catalogItemSchema } from '@ed/catalog';
import {
  type PreparedBackup,
  backupTables,
  createBackup,
  freeBackups,
  prepareUnreadable,
  putBackup,
} from './backups';
import { type AutosaveRow, type DocumentData, getDb, openDb } from './db';

export type { DocumentData } from './db';

export function projectCard(project: Project, key: string, savedAt: string) {
  const walls = Object.values(project.walls);
  const floor = project.floorOrder.find((id) => walls.some((w) => w.floorId === id));
  const lines = walls
    .filter((w) => w.floorId === floor)
    .map((w) => {
      const a = project.wallNodes[w.startNode]!,
        b = project.wallNodes[w.endNode]!;
      return [a.x, a.y, b.x, b.y] as const;
    });
  return {
    key,
    savedAt,
    projectId: project.id as string | undefined,
    name: project.name,
    floors: project.floorOrder.length,
    devices: Object.keys(project.devices).length,
    lines,
  };
}
export type ProjectCard = ReturnType<typeof projectCard>;

/** Uložený projekt nejde načíst (poškozený nebo z novější verze aplikace). */
export class UnreadableProject extends Error {}

function readProject(raw: unknown): Project {
  try {
    // projekt uložený starší verzí aplikace se převede na aktuální schéma a znovu ověří
    return parseProject(migrateProject(raw as Record<string, unknown>));
  } catch (cause) {
    throw new UnreadableProject('Projekt nejde načíst.', { cause });
  }
}

export type LoadedAutosave =
  | { status: 'ok'; doc: DocumentData }
  | { status: 'empty' }
  /** Data zůstala zachovaná stranou i mezi zálohami. */
  | { status: 'unreadable'; projectId: string; name: string }
  /** Úložiště nejde přečíst. Co v něm je, nevíme, a proto do něj nic nezapíšeme. */
  | { status: 'unavailable' };

const UNKNOWN_REVISION = 'unknown';
/** Nečitelná data, která musí být odložená dřív, než je cokoli přepíše. */
let aside: { row: AutosaveRow; backups: PreparedBackup[] } | null = null;
/** Poslední uložená verze, kterou jde znovu načíst. */
let lastGood: DocumentData | null = null;

async function storeAside() {
  if (!aside) return;
  for (const backup of aside.backups) await putBackup(backup);
  await openDb().autosave.put({ ...aside.row, key: 'unreadable' });
}

export async function loadAutosave(): Promise<LoadedAutosave> {
  aside = null;
  lastGood = null;
  let row: AutosaveRow | undefined;
  let older: AutosaveRow | undefined;
  try {
    const db = openDb();
    [row, older] = await db.transaction('r', db.autosave, db.revisions, async () => {
      revision = await db.revisions.get('current');
      return [await db.autosave.get('current'), await db.autosave.get('unreadable')];
    });
  } catch {
    revision = UNKNOWN_REVISION;
    return { status: 'unavailable' };
  }
  if (!row) return { status: 'empty' };
  try {
    const doc = { project: readProject(row.project), assets: row.assets };
    lastGood = doc;
    return { status: 'ok', doc };
  } catch {
    // nečitelný projekt nesmí přepsat nový prázdný projekt: odložíme ho stranou
  }
  try {
    const backups = [await prepareUnreadable(row)];
    // odložené místo je jen jedno, dřívější obsah proto zůstane mezi zálohami
    if (older) backups.push(await prepareUnreadable(older));
    aside = { row, backups };
    const db = openDb();
    await db.transaction('rw', [db.autosave, ...backupTables()], storeAside);
    aside = null;
  } catch {
    // nepovedlo se odložit: zkusí to první uložení ve stejné transakci, nebo se neuloží nic
    if (!aside) revision = UNKNOWN_REVISION;
  }
  const raw = row.project as Partial<Project> | null | undefined;
  return {
    status: 'unreadable',
    projectId: typeof raw?.id === 'string' ? raw.id : '',
    name: typeof raw?.name === 'string' ? raw.name : '',
  };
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
    return { project: readProject(row.project), assets: row.assets, savedAt: row.savedAt };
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

// Revize brání přepsání projektu v souběžně otevřené kartě.
let revision: string | undefined;
export class StaleProject extends Error {}
export async function listProjects() {
  const db = getDb();
  if (!db) throw Error();
  return db.cards.orderBy('savedAt').reverse().toArray();
}

/** Uložená stavba jen pro čtení; otevřená se nemění. */
export const projectOf = async (key: string) => (await openDb().documents.get(key))?.project;

/** Další kopie stejné stavby v Moje stavby (z obnovené zálohy nebo souboru), nejnovější první. */
export async function copiesOf(projectId: string): Promise<string[]> {
  const keys: string[] = [];
  for (const card of await listProjects()) {
    // karty uložené starší verzí aplikace id stavby nemají
    const id = card.projectId ?? (await openDb().documents.get(card.key))?.project.id;
    if (id === projectId) keys.push(card.key);
  }
  return keys;
}

// Historie změn drží původní PDF v paměti pro krok zpět. Na disk ukládáme pouze používané přílohy.
function storedAssets({ project, assets }: DocumentData) {
  const used = new Set(projectAssetIds(project));
  return Object.fromEntries(
    Object.entries(assets).filter(
      ([key]) =>
        !/^(ifc|textures|models|invoices|diary|defects|offers|contracts)\//.test(key) ||
        used.has(key),
    ),
  );
}

const isFull = (error: unknown) =>
  [error, (error as { inner?: unknown } | null)?.inner].some(
    (e) => (e as { name?: string } | null | undefined)?.name === 'QuotaExceededError',
  );

function isReadable(project: Project) {
  try {
    parseProject(project);
    return true;
  } catch {
    return false;
  }
}

export interface SavedDocument extends DocumentData {
  /** false = uloženo, ale znovu načíst to nepůjde. Poslední funkční verze je mezi zálohami. */
  readable: boolean;
}

async function write(
  current: DocumentData,
  next: DocumentData | string | undefined,
  keepCurrent: boolean,
): Promise<DocumentData> {
  const db = openDb();
  const version = crypto.randomUUID();
  const result = await db.transaction(
    'rw',
    [db.autosave, db.documents, db.cards, db.revisions, ...backupTables()],
    async () => {
      if ((await db.revisions.get('current')) !== revision) throw new StaleProject();
      await storeAside();
      let active = current;
      const savedAt = new Date().toISOString();
      if (next) {
        if (typeof next === 'string') {
          const doc = await db.documents.get(next);
          if (!doc) throw Error();
          active = { project: readProject(doc.project), assets: doc.assets };
          await db.documents.delete(next);
          await db.cards.delete(next);
        } else active = next;
        if (keepCurrent) {
          // I dvě kopie stejného .edc se musí dát upravovat samostatně.
          const key = crypto.randomUUID();
          await db.documents.add({ ...current, assets: storedAssets(current) }, key);
          await db.cards.add(projectCard(current.project, key, savedAt));
        }
      }
      await db.autosave.put({
        key: 'current',
        project: active.project,
        assets: storedAssets(active),
        savedAt,
      });
      await db.revisions.put(version, 'current');
      return active;
    },
  );
  revision = version;
  aside = null;
  return result;
}

let asked = false;
/** Bez trvalého úložiště smí prohlížeč při nedostatku místa uložené stavby i fotky smazat. */
export async function keepStorage(): Promise<void> {
  // Firefox se ptá uživatele, proto nejvýš jednou za otevření aplikace
  if (asked) return;
  asked = true;
  try {
    if (!(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    /* Prohlížeč to neumí nebo zakazuje; ukládání funguje dál. */
  }
}

// Serializace zápisů i při doběhu automatického ukládání během přepnutí.
let pending = Promise.resolve();
export function saveDocument(
  current: DocumentData,
  next?: DocumentData | string,
  keepCurrent = true,
): Promise<SavedDocument> {
  const task = pending.then(async () => {
    if (lastGood && lastGood.project.id === current.project.id && !isReadable(current.project)) {
      // Rozbitou verzi uložíme, ať se práce neztratí, ale funkční nejdřív schováme.
      const good = lastGood;
      await createBackup(good, 'auto').then(
        () => (lastGood = null),
        () => undefined,
      );
    }
    let active: DocumentData;
    try {
      active = await write(current, next, keepCurrent);
    } catch (error) {
      // Plné úložiště: práce má přednost před staršími průběžnými zálohami.
      if (!isFull(error) || !(await freeBackups().catch(() => 0))) throw error;
      active = await write(current, next, keepCurrent);
    }
    const readable = isReadable(active.project);
    if (readable) lastGood = active;
    return { ...active, readable };
  });
  pending = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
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
