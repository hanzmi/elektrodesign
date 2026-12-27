import { type Project, SCHEMA_VERSION } from '@ed/core';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { ZodError } from 'zod';
import { EdcError } from './errors';
import { migrateProject } from './migrations';
import { type EdcManifest, manifestSchema, parseProject } from './schema';
import { stableStringify } from './stable-json';

/** Pevný čas položek v ZIPu, aby stejný projekt dal stejné bajty. */
const ZIP_MTIME = new Date('2026-01-01T00:00:00Z');

export interface SaveOptions {
  appVersion?: string;
  /** ISO čas uložení; v testech pevný. */
  savedAt?: string;
  /** Podklady (PDF, obrázky) – cesta v assets/ → bajty. */
  assets?: Readonly<Record<string, Uint8Array>>;
}

export interface LoadedProject {
  project: Project;
  manifest: EdcManifest;
  assets: Record<string, Uint8Array>;
  /** Verze schématu před migrací. */
  migratedFrom: number | null;
}

/** Uloží projekt do souboru .edc (ZIP: manifest.json, project.json, assets/…). */
export function saveEdc(project: Project, options: SaveOptions = {}): Uint8Array {
  return packEdc(parseProject(project), options);
}

/**
 * Zabalí data projektu bez ověření schématu. Slouží jen k zachování projektu, který tato verze
 * neumí načíst; platný projekt ukládá `saveEdc`.
 */
export function packEdc(raw: unknown, options: SaveOptions = {}): Uint8Array {
  const version = (raw as { schemaVersion?: unknown } | null | undefined)?.schemaVersion;
  const manifest: EdcManifest = {
    format: 'edc',
    formatVersion: 1,
    schemaVersion: Number.isInteger(version) && Number(version) >= 0 ? Number(version) : 0,
    appVersion: options.appVersion ?? '0.0.0',
    savedAt: options.savedAt ?? new Date().toISOString(),
  };
  const files: Record<string, Uint8Array> = {
    'manifest.json': strToU8(stableStringify(manifest)),
    'project.json': strToU8(stableStringify(raw ?? null)),
  };
  for (const [name, bytes] of Object.entries(options.assets ?? {})) {
    if (name.includes('..') || name.startsWith('/')) {
      throw new EdcError('invalid-project', `Neplatný název podkladu: ${name}`);
    }
    files[`assets/${name}`] = bytes;
  }
  return zipSync(files, { level: 6, mtime: ZIP_MTIME });
}

function readJson(
  files: Record<string, Uint8Array>,
  name: string,
  missing: 'missing-manifest' | 'missing-project',
): unknown {
  const bytes = files[name];
  if (!bytes) throw new EdcError(missing, `V souboru chybí ${name}.`);
  try {
    return JSON.parse(strFromU8(bytes));
  } catch (cause) {
    throw new EdcError('invalid-json', `${name} není platný JSON.`, { cause });
  }
}

/** Přečte obsah souboru .edc bez migrace a kontroly projektu. */
export function unpackEdc(bytes: Uint8Array): {
  raw: unknown;
  manifest: EdcManifest;
  assets: Record<string, Uint8Array>;
} {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch (cause) {
    throw new EdcError('not-zip', 'Soubor není platný projekt .edc (ZIP).', { cause });
  }
  const manifestResult = manifestSchema.safeParse(
    readJson(files, 'manifest.json', 'missing-manifest'),
  );
  if (!manifestResult.success) {
    throw new EdcError('invalid-manifest', 'Neplatný manifest projektu.', {
      cause: manifestResult.error,
    });
  }
  const raw = readJson(files, 'project.json', 'missing-project');
  const assets: Record<string, Uint8Array> = {};
  for (const [name, data] of Object.entries(files)) {
    if (name.startsWith('assets/') && !name.endsWith('/'))
      assets[name.slice('assets/'.length)] = data;
  }
  return { raw, manifest: manifestResult.data, assets };
}

/** Načte soubor .edc, ověří ho a převede na aktuální verzi schématu. */
export function loadEdc(bytes: Uint8Array): LoadedProject {
  const { raw, manifest, assets } = unpackEdc(bytes);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new EdcError('invalid-project', 'project.json musí být objekt.');
  }
  const before =
    (raw as Record<string, unknown>)['schemaVersion'] ??
    (raw as Record<string, unknown>)['version'];
  const migrated = migrateProject(raw as Record<string, unknown>);
  let project: Project;
  try {
    project = parseProject(migrated);
  } catch (cause) {
    const detail = cause instanceof ZodError ? `: ${cause.issues[0]?.message ?? ''}` : '';
    throw new EdcError('invalid-project', `Projekt neodpovídá schématu${detail}`, { cause });
  }
  return {
    project,
    manifest,
    assets,
    migratedFrom: before === SCHEMA_VERSION ? null : (before as number),
  };
}
