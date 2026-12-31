import {
  type AccessRights,
  type Id,
  type MergeConflict,
  type Project,
  SHARE_PARTS,
} from '@ed/core';
import { EdcError } from '@ed/io';
import { useEffect } from 'react';
import { create } from 'zustand';
import { setAccess } from './access';
import { copiesOf } from './autosave';
import { createBackup } from './backups';
import { type DocumentData, getDb, openDb } from './db';
import {
  type Invite,
  type News,
  type Person,
  type Share,
  ShareError,
  type ShareErrorCode,
  createShare,
  endShare,
  findNews,
  inviteFromHash,
  isInvite,
  joinShare,
  listPeople,
  removePerson,
  savePerson,
  syncShare,
} from './share';
import { useProjectStore } from './store';

type Problem = ShareErrorCode | 'version' | 'local' | 'other' | 'bad';
interface ShareState {
  /** Sdílení otevřené stavby; null = nesdílí se. */
  share: Share | null;
  people: Person[];
  busy: boolean;
  /** Co na serveru změnil někdo jiný a tady to ještě není. */
  news: News[];
  problem: Problem | null;
  conflicts: MergeConflict[];
  /** Pozvánka z odkazu, která čeká na potvrzení uživatelem. */
  invited: Invite | null;
  /** Právě vytvořený odkaz a pro koho je. */
  link: { url: string; name: string; me: boolean } | null;
}
const EMPTY = { share: null, people: [], news: [], problem: null, conflicts: [], link: null };
export const useShare = create<ShareState>(() => ({ ...EMPTY, busy: false, invited: null }));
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
function show(share: Share | null) {
  set({ share });
  setAccess(share && share.rights);
}
async function remember(share: Share) {
  await openDb().shares.put(share);
  if (useProjectStore.getState().project.id === share.projectId) show(share);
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
/** Práce se sdílením otevřené stavby. */
const shared = (run: (share: Share) => Promise<void>) =>
  task(async () => {
    const { share } = useShare.getState();
    if (share) await run(share);
  });

/** Podoba stavby po posledním přenosu; dokud platí, není co posílat. */
let sent: Project | null = null;
async function exchange(share: Share) {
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
    sent = useProjectStore.getState().project;
    set({ news: [], conflicts });
    return;
  }
}
/** Pošle změny a načte cizí. */
export const syncNow = () => shared(exchange);

export const startShare = (name: string) =>
  task(async () => {
    const share = await createShare(current().project.id, name);
    // uloží se hned, aby přerušené první odeslání šlo dokončit
    await remember(share);
    await exchange(share);
    set({ people: await listPeople(share) });
  });
export const loadPeople = () => shared(async (share) => set({ people: await listPeople(share) }));

export const invitePerson = (person: {
  id?: string;
  name: string;
  rights: AccessRights;
  me?: boolean;
}) =>
  shared(async (share) => {
    const { me = false, name, id, rights } = person;
    const edit = id ? { id, rights } : { name, rights };
    const url = await savePerson(share, { ...edit, invite: true }, location.origin);
    set({ link: { url: url!, name, me }, people: await listPeople(share) });
  });
/** Změní práva. S nově viditelnou částí vznikne i odkaz, jinak by k ní člověk neměl klíč. */
export const changeRights = (person: Person, rights: AccessRights) =>
  shared(async (share) => {
    const more = SHARE_PARTS.some((p) => person.rights[p] === 'none' && rights[p] !== 'none');
    const url = await savePerson(share, { id: person.id, rights, invite: more }, location.origin);
    set({
      ...(url && { link: { url, name: person.name, me: person.me } }),
      people: await listPeople(share),
    });
  });
export const dropPerson = (id: string) =>
  shared(async (share) => {
    await removePerson(share, id);
    set({ people: await listPeople(share), link: null });
  });

const ignoreGone = (e: unknown) => {
  if (!(e instanceof ShareError && (e.code === 'gone' || e.code === 'removed'))) throw e;
};
/** Smaže sdílenou stavbu ze serveru všem. */
export const stopShare = () =>
  shared(async (share) => {
    await endShare(share).catch(ignoreGone);
    await forgetShare();
  });
/** Odejde ze sdílení se všemi svými zařízeními. */
export const leaveShare = () =>
  shared(async (share) => {
    await removePerson(share, share.member).catch(ignoreGone);
    await forgetShare();
  });
/** Zapomene přístup v tomto zařízení; na serveru a jinde nic nemění. */
export async function forgetShare() {
  const { share } = useShare.getState();
  if (share) await openDb().shares.delete(share.projectId);
  set(EMPTY);
  setAccess(null);
}

/** Otevře stavbu z pozvánky. `open` ji uloží jako novou stavbu tohoto zařízení. */
export const acceptInvite = (open: (doc: DocumentData | string) => Promise<boolean>) =>
  task(async () => {
    const { invited } = useShare.getState();
    if (!invited) return;
    const known = await openDb()
      .shares.filter((s) => s.room === invited.room)
      .first();
    const joined = await joinShare(invited);
    if (known) {
      if (known.member !== joined.member) {
        // odkaz pro někoho jiného: vlastní přístup se jím nesmí přepsat
        const mine = await listPeople(known).then(
          () => true,
          (e: unknown) => {
            ignoreGone(e);
            return false;
          },
        );
        if (mine) {
          set({ problem: 'other' });
          return;
        }
      }
      // stavba už tu je, stačí ji otevřít a dorovnat
      const here = useProjectStore.getState().project.id === known.projectId;
      const [kept] = here ? [] : await copiesOf(known.projectId);
      if (here || kept) {
        const share = { ...joined, projectId: known.projectId, parts: known.parts };
        if (kept && !(await open(kept))) return;
        await remember(share);
        set({ invited: null, news: [] });
        if (here) await exchange(share);
        return;
      }
    }
    const r = await syncShare(joined, null);
    if (r.kind !== 'received' || !(await open(r.doc))) return;
    await remember(r.share);
    set({ invited: null });
  });

/** Po této době bez úprav se změny odešlou samy. */
const QUIET_MS = 15_000;
/** Jak často se aplikace ptá na změny ostatních, když se v ní nic neděje. */
const LOOK_MS = 60_000;
/** Hlídá otevřenou stavbu: načte její sdílení, po uložení odešle změny a ohlásí cizí. */
export function useShareWatch(ready: boolean, saved: boolean, project: Project) {
  const id: Id = project.id;
  useEffect(() => {
    const read = () => {
      if (!isInvite(location.hash)) return;
      void inviteFromHash(location.hash).then((invited) =>
        set(invited ? { invited, problem: null } : { problem: 'bad' }),
      );
      // klíče nemají zůstat v adrese ani v historii
      history.replaceState(null, '', location.pathname + location.search);
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  useEffect(() => {
    const { problem } = useShare.getState();
    set({ ...EMPTY, problem: problem === 'bad' ? problem : null });
    setAccess(null);
    if (!ready) return;
    let on = true;
    void getDb()
      ?.shares.get(id)
      .then(
        (share) => on && share && show(share),
        () => undefined,
      );
    return () => {
      on = false;
    };
  }, [ready, id]);
  const active = useShare((s) => !!s.share) && ready;
  useEffect(() => {
    if (!active) return;
    const look = async () => {
      const s = useShare.getState();
      if (document.hidden || s.busy || !s.share) return;
      try {
        // s druhou kopií v prohlížeči není jasné, která platí: přenáší jen uživatel
        if ((await copiesOf(s.share.projectId)).length) return;
        const { news, rights } = await findNews(s.share);
        const now = useShare.getState().share;
        if (now !== s.share) return;
        const changed =
          rights.admin !== now.rights.admin || SHARE_PARTS.some((p) => rights[p] !== now.rights[p]);
        if (changed) await remember({ ...now, rights });
        if (news.length) {
          // cizí změny se nenačtou samy, výměna stavby pod rukama by vadila
          set({ news });
          set({ people: await listPeople(now) });
        } else if (saved && (changed || useProjectStore.getState().project !== sent))
          await syncNow();
      } catch (e) {
        const problem = problemOf(e);
        if (problem !== 'offline') set({ problem });
      }
    };
    const timer = setTimeout(() => void look(), QUIET_MS);
    const again = setInterval(() => void look(), LOOK_MS);
    const now = () => void look();
    window.addEventListener('online', now);
    document.addEventListener('visibilitychange', now);
    return () => {
      clearTimeout(timer);
      clearInterval(again);
      window.removeEventListener('online', now);
      document.removeEventListener('visibilitychange', now);
    };
  }, [active, saved, project]);
}
