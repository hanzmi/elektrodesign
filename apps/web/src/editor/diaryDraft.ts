import type { DiaryInput } from '@ed/core';
import { getDb } from '../db';

/** Rozepsaný zápis přežije zavření karty i vybitý telefon. Nic neodchází mimo prohlížeč. */
export interface DiaryDraft {
  projectId: string;
  entry: DiaryInput;
  /** Fotky, které ještě nejsou v projektu. */
  photos: Record<string, Uint8Array>;
  savedAt: string;
}
/** Zápisy jdou po sobě, aby pozdější smazání nepředběhlo dřívější uložení. */
let queue: Promise<unknown> = Promise.resolve();
const run = <T>(work: () => Promise<T> | undefined): Promise<T | null> => {
  const next = queue.then(async () => {
    try {
      return (await work()) ?? null;
    } catch {
      // bez úložiště se jen neobnoví rozepsaný text; uložení zápisu to nebrání
      return null;
    }
  });
  queue = next;
  return next;
};
/**
 * Rozepsaný zápis projektu. Nový prázdný projekt se do první změny neukládá a po obnovení stránky má
 * jiné ID; s `blank` se proto převezme i zápis, jehož projekt už nikde uložený není.
 */
export const loadDraft = (projectId: string, blank: boolean) =>
  run(async () => {
    const db = getDb();
    const own = await db?.diaryDrafts.get(projectId);
    if (!db || own || !blank) return own;
    const known = new Set<string | undefined>([
      ...(await db.documents.toCollection().primaryKeys()),
      (await db.autosave.get('current'))?.project.id,
    ]);
    const lost = (await db.diaryDrafts.toArray())
      .filter((d) => !known.has(d.projectId))
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0];
    if (!lost) return undefined;
    const next = { ...lost, projectId };
    await db.transaction('rw', db.diaryDrafts, async () => {
      await db.diaryDrafts.delete(lost.projectId);
      await db.diaryDrafts.put(next);
    });
    return next;
  });
export const storeDraft = (draft: DiaryDraft) => run(() => getDb()?.diaryDrafts.put(draft));
export const clearDraft = (projectId: string) => run(() => getDb()?.diaryDrafts.delete(projectId));
