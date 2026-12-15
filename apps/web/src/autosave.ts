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

export type DocumentData = Pick<AutosaveRow, 'project' | 'assets'>;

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
    name: project.name,
    floors: project.floorOrder.length,
    devices: Object.keys(project.devices).length,
    lines,
  };
}
export type ProjectCard = ReturnType<typeof projectCard>;

class EdDb extends Dexie {
  documents!: Table<DocumentData, string>;
  cards!: Table<ProjectCard, string>;
  revisions!: Table<string, string>;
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
    this.version(4).stores({ documents: '', cards: 'key,savedAt', revisions: '' });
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
    const db = getDb();
    if (!db) return null;
    row = await db.transaction('r', db.autosave, db.revisions, async () => {
      revision = await db.revisions.get('current');
      return db.autosave.get('current');
    });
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

// Revize brání přepsání projektu v souběžně otevřené kartě.
let revision: string | undefined;
export class StaleProject extends Error {}
export async function listProjects() {
  const db = getDb();
  if (!db) throw Error();
  return db.cards.orderBy('savedAt').reverse().toArray();
}

// Historie změn drží původní PDF v paměti pro krok zpět. Na disk ukládáme pouze používané faktury.
function storedAssets({ project, assets }: DocumentData) {
  const used = new Set(project.invoices?.map((i) => i.attachment?.assetId));
  for (const entry of project.diary ?? []) for (const photo of entry.photos) used.add(photo);
  return Object.fromEntries(
    Object.entries(assets).filter(
      ([key]) => (!key.startsWith('invoices/') && !key.startsWith('diary/')) || used.has(key),
    ),
  );
}

// Serializace zápisů i při doběhu automatického ukládání během přepnutí.
let pending = Promise.resolve();
export function saveDocument(
  current: DocumentData,
  next?: DocumentData | string,
  keepCurrent = true,
) {
  const task = pending.then(async () => {
    const db = getDb();
    if (!db) throw Error();
    const version = crypto.randomUUID();
    const result = await db.transaction(
      'rw',
      [db.autosave, db.documents, db.cards, db.revisions],
      async () => {
        if ((await db.revisions.get('current')) !== revision) throw new StaleProject();
        let active = current;
        const savedAt = new Date().toISOString();
        if (next) {
          if (typeof next === 'string') {
            const doc = await db.documents.get(next);
            if (!doc) throw Error();
            active = {
              project: parseProject(
                migrateProject(doc.project as unknown as Record<string, unknown>),
              ),
              assets: doc.assets,
            };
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
    return result;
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
