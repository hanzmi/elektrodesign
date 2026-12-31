import { CommandError } from './command';
import type { Project } from './model';

/** Údaj změněný na obou zařízeních různě; platí jen jedna verze. */
export interface MergeConflict {
  field: keyof Project;
  /** Prvek seznamu nebo mapy; null = celý údaj. */
  id: string | null;
  kept: 'mine' | 'theirs';
}
export interface Merged {
  project: Project;
  conflicts: MergeConflict[];
}

type Dict = Record<string, unknown>;
const isDict = (x: unknown): x is Dict => typeof x === 'object' && x !== null && !Array.isArray(x);
const isList = (x: unknown): x is ({ id: string } & Dict)[] =>
  Array.isArray(x) && x.every((v) => isDict(v) && typeof v['id'] === 'string');

export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((v, i) => same(v, b[i]))
    );
  if (!isDict(a) || !isDict(b)) return false;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => same(a[k], b[k]));
}

/**
 * Sloučí dvě verze téže stavby, které vznikly z verze `base`. Prvek (stěna, zařízení, vada…) se
 * bere vždy celý, protože jeho údaje na sobě závisí. Upravený prvek má přednost před smazaným,
 * při dvou různých úpravách zůstane `mine` a střet se nahlásí. Odkazy mezi prvky neověřuje,
 * výsledek musí projít kontrolou schématu.
 */
export function mergeProjects(base: Project, mine: Project, theirs: Project): Merged {
  if (mine.id !== theirs.id || base.id !== mine.id)
    throw new CommandError('Sloučit jde jen verze téže stavby.');
  const conflicts: MergeConflict[] = [];

  function pick(field: keyof Project, id: string | null, b: unknown, m: unknown, t: unknown) {
    if (same(m, t) || same(t, b)) return m;
    if (same(m, b)) return t;
    const kept = m === undefined ? 'theirs' : 'mine';
    conflicts.push({ field, id, kept });
    return kept === 'mine' ? m : t;
  }
  function pickMap(field: keyof Project, b: Dict, m: Dict, t: Dict): Dict {
    const out: Dict = {};
    for (const k of new Set([...Object.keys(m), ...Object.keys(t)])) {
      const v = pick(field, k, b[k], m[k], t[k]);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }

  const [b, m, t] = [base, mine, theirs] as unknown as [Dict, Dict, Dict];
  const out: Dict = {};
  for (const key of new Set([...Object.keys(m), ...Object.keys(t)])) {
    const field = key as keyof Project;
    const [x, y, z] = [b[key], m[key], t[key]];
    let v: unknown;
    if (same(y, z) || same(z, x)) v = y;
    else if (same(y, x)) v = z;
    else if (isDict(y) && isDict(z)) v = pickMap(field, isDict(x) ? x : {}, y, z);
    else if (isList(y) && isList(z)) {
      const byId = (l: { id: string }[]) => Object.fromEntries(l.map((e) => [e.id, e]));
      v = Object.values(pickMap(field, byId(isList(x) ? x : []), byId(y), byId(z)));
    } else v = field === 'floorOrder' ? y : pick(field, null, x, y, z);
    if (v !== undefined) out[key] = v;
  }
  const project = out as unknown as Project;
  // pořadí podlaží musí odpovídat podlažím, která po sloučení zůstala
  const order = [...new Set([...mine.floorOrder, ...base.floorOrder, ...theirs.floorOrder])];
  project.floorOrder = same(mine.floorOrder, base.floorOrder)
    ? [...new Set([...theirs.floorOrder, ...order])]
    : order;
  project.floorOrder = project.floorOrder.filter((id) => project.floors[id]);
  return { project, conflicts };
}
