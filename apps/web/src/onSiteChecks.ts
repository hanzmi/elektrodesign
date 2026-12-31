import type { Id } from '@ed/core';
import { create } from 'zustand';

/** Otisk části v době kontroly podle klíče části. */
export type Checks = Record<string, string>;
const key = (projectId: Id) => `ed.onsite.checks.${projectId}`;
const read = (projectId: Id): Checks => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key(projectId)) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v).filter((x): x is [string, string] => typeof x[1] === 'string'),
        )
      : {};
  } catch {
    return {};
  }
};

/**
 * Osobní značky kontroly na stavbě. Patří k zařízení: do projektu, sdílení ani historie se
 * neukládají, návrh se jimi nemění.
 */
const useChecks = create<{ projectId: Id | null; list: Checks }>(() => ({
  projectId: null,
  list: {},
}));

export function useOnSiteChecks(projectId: Id): Checks {
  const s = useChecks();
  return s.projectId === projectId ? s.list : read(projectId);
}
export function setOnSiteCheck(projectId: Id, part: string, stamp: string | null) {
  const list = { ...read(projectId) };
  if (stamp === null) delete list[part];
  else list[part] = stamp;
  useChecks.setState({ projectId, list });
  try {
    localStorage.setItem(key(projectId), JSON.stringify(list));
  } catch {
    /* Značka platí pro tuto relaci. */
  }
}
/** changed = část se od kontroly změnila, značka už neplatí. */
export const checkState = (checks: Checks, part: string, stamp: string) =>
  !Object.hasOwn(checks, part) ? 'none' : checks[part] === stamp ? 'done' : 'changed';
