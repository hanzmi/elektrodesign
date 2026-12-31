import type { Id, MergeConflict, Project } from '@ed/core';
import { EdcError } from '@ed/io';
import { useEffect } from 'react';
import { create } from 'zustand';
import { copiesOf } from './autosave';
import { createBackup } from './backups';
import { type DocumentData, getDb, openDb } from './db';
import {
  type Share,
  ShareError,
  type ShareErrorCode,
  endShare,
  hasNews,
  joinShare,
  keyFromHash,
  newShareKey,
  syncShare,
} from './share';
import { useProjectStore } from './store';

type Problem = ShareErrorCode | 'version' | 'local';
interface ShareState {
  /** Sdílení otevřené stavby; null = nesdílí se. */
  share: Share | null;
  busy: boolean;
  /** Na druhém zařízení jsou změny, které tu ještě nejsou. */
  news: boolean;
  problem: Problem | null;
  conflicts: MergeConflict[];
  /** Klíč z odkazu, který čeká na potvrzení uživatelem. */
  invited: string | null;
}
export const useShare = create<ShareState>(() => ({
  share: null,
  busy: false,
  news: false,
  problem: null,
  conflicts: [],
  invited: null,
}));
const set = useShare.setState;

const current = (): DocumentData => {
  const { project, assets } = useProjectStore.getState();
  return { project, assets };
};
const problemOf = (e: unknown): Problem =>
  e instanceof ShareError
    ? e.code
    : e instanceof EdcError
      ? e.code === 'unsupported-version'
        ? 'version'
        : 'damaged'
      : 'local';

/** Nahradí otevřenou stavbu spojenou verzí; dosavadní zůstane v zálohách a uživatel na svém místě. */
async function apply(doc: DocumentData) {
  await createBackup(current(), 'restore');
  const { mainView, floorId, home, replace } = useProjectStore.getState();
  replace(doc.project, doc.assets);
  const keep = floorId && doc.project.floors[floorId] ? floorId : doc.project.floorOrder[0];
  useProjectStore.setState({ mainView, home, floorId: keep ?? null });
}
async function remember(share: Share) {
  await openDb().shares.put(share);
  if (useProjectStore.getState().project.id === share.projectId) set({ share });
}

async function task(run: () => Promise<void>) {
  if (useShare.getState().busy) return;
  set({ busy: true, problem: null });
  try {
    await run();
  } catch (e) {
    set({ problem: problemOf(e) });
  } finally {
    set({ busy: false });
  }
}

/** Pošle změny a načte ty z druhého zařízení. */
export const syncNow = () =>
  task(async () => {
    const { share } = useShare.getState();
    if (!share) return;
    const conflicts: MergeConflict[] = [];
    for (;;) {
      const doc = current();
      const r = await syncShare(share, doc);
      const now = useProjectStore.getState().project;
      if (now.id !== share.projectId) return;
      // stavba se během přenosu změnila: přijaté změny se spojí s novější podobou
      if (r.kind === 'received' && now !== doc.project) continue;
      if (r.kind === 'received') {
        await apply(r.doc);
        conflicts.push(...r.conflicts);
      }
      await remember(r.share);
      set({ news: false, conflicts });
      return;
    }
  });

export const startShare = () =>
  task(async () => {
    const doc = current();
    const r = await syncShare(
      { projectId: doc.project.id, key: newShareKey(), version: null, base: null, syncedAt: null },
      doc,
    );
    await remember(r.share);
  });

export const stopShare = () =>
  task(async () => {
    const { share } = useShare.getState();
    if (!share) return;
    await endShare(share).catch((e: unknown) => {
      // na serveru už nic není
      if (!(e instanceof ShareError && e.code === 'gone')) throw e;
    });
    await forgetShare();
  });
/** Zapomene odkaz v tomto zařízení; na serveru a jinde nic nemění. */
export async function forgetShare() {
  const { share } = useShare.getState();
  if (share) await openDb().shares.delete(share.projectId);
  set({ share: null, news: false, problem: null, conflicts: [] });
}

/** Otevře stavbu z odkazu. `open` ji uloží jako novou stavbu tohoto zařízení. */
export const acceptInvite = (open: (doc: DocumentData | string) => Promise<boolean>) =>
  task(async () => {
    const { invited } = useShare.getState();
    if (!invited) return;
    // stejný odkaz podruhé: stavba už tu je, stačí ji otevřít a dorovnat
    const known = await openDb()
      .shares.filter((s) => s.key === invited)
      .first();
    if (known) {
      const here = useProjectStore.getState().project.id === known.projectId;
      const [kept] = here ? [] : await copiesOf(known.projectId);
      if (here || (kept && (await open(kept)))) {
        set({ invited: null, share: known, news: true });
        return;
      }
      if (kept) return;
    }
    const r = await joinShare(invited);
    if (r.kind !== 'received') return;
    if (!(await open(r.doc))) return;
    await remember(r.share);
    set({ invited: null });
  });

/** Po této době bez úprav se změny odešlou samy. */
const QUIET_MS = 15_000;
/** Hlídá otevřenou stavbu: načte její sdílení, po uložení odešle změny a ohlásí cizí. */
export function useShareWatch(ready: boolean, saved: boolean, project: Project) {
  const id: Id = project.id;
  useEffect(() => {
    const read = () => {
      const key = keyFromHash(location.hash);
      if (!key) return;
      set({ invited: key });
      // klíč nemá zůstat v adrese ani v historii
      history.replaceState(null, '', location.pathname + location.search);
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  useEffect(() => {
    set({ share: null, news: false, problem: null, conflicts: [] });
    if (!ready) return;
    let on = true;
    void getDb()
      ?.shares.get(id)
      .then(
        (share) => on && share && set({ share }),
        () => undefined,
      );
    return () => {
      on = false;
    };
  }, [ready, id]);
  const share = useShare((s) => s.share);
  const active = !!share && ready;
  useEffect(() => {
    if (!active) return;
    const look = async () => {
      const s = useShare.getState();
      if (document.hidden || s.busy || s.news || !s.share) return;
      try {
        // s druhou kopií v prohlížeči není jasné, která platí: přenáší jen uživatel
        if ((await copiesOf(s.share.projectId)).length) return;
        // cizí změny se nenačtou samy, výměna stavby pod rukama by vadila
        if (await hasNews(s.share)) set({ news: true });
        else if (saved) await syncNow();
      } catch (e) {
        const problem = problemOf(e);
        if (problem !== 'offline') set({ problem });
      }
    };
    const timer = setTimeout(() => void look(), QUIET_MS);
    const now = () => void look();
    window.addEventListener('online', now);
    document.addEventListener('visibilitychange', now);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', now);
      document.removeEventListener('visibilitychange', now);
    };
  }, [active, saved, project]);
}
