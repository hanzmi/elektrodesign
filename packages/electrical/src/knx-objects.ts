import type { CatalogItem } from '@ed/catalog';
import type { GaRole, Project } from '@ed/core';
import { type KnxElement, knxIndex } from './knx-elements';
import { roleDpt } from './knx-export';
import { knxSchemeOf } from './knx-plan';

/**
 * Porovnání komunikačních objektů skutečného výrobku s rolemi, které od přístroje chce návrh.
 * Porovnává datový typ, velikost a směr objektu. Neví, co ukážou parametry aplikace.
 */

/** Co porovnání z výrobku potřebuje (`readKnxprod` z `@ed/io` dává nadmnožinu). */
export interface ProductObject {
  number: number;
  name: string;
  bits: number | null;
  dpts: string[];
  flags: { communication: boolean; read: boolean; write: boolean; transmit: boolean };
  module: string | null;
}

/** Velikost dat hlavního datového typu v bitech (KNX, Datapoint Types 03_07_02). */
const DPT_BITS: Record<string, number> = {
  1: 1,
  2: 2,
  3: 4,
  4: 8,
  5: 8,
  6: 8,
  7: 16,
  8: 16,
  9: 16,
  10: 24,
  11: 24,
  12: 32,
  13: 32,
  14: 32,
  16: 112,
  17: 8,
  18: 8,
  19: 64,
  20: 8,
  232: 24,
  251: 48,
};

export const dptBits = (dpt: string): number | null => DPT_BITS[dpt.split('.')[0]!] ?? null;

export type DptMatch =
  /** Stejný podtyp. */
  | 'exact'
  /** Stejný hlavní typ, jiný nebo neuvedený podtyp: data mají stejný tvar, význam ověřit. */
  | 'main'
  /** Objekt typ neuvádí, sedí jen velikost. */
  | 'size'
  | 'no';

export function matchDpt(dpt: string, object: Pick<ProductObject, 'bits' | 'dpts'>): DptMatch {
  if (object.dpts.includes(dpt)) return 'exact';
  const main = dpt.split('.')[0]!;
  if (object.dpts.some((d) => d.split('.')[0] === main)) return 'main';
  return object.dpts.length === 0 && object.bits !== null && object.bits === dptBits(dpt)
    ? 'size'
    : 'no';
}

/** Role, ve které přístroj hodnotu hlásí; v ostatních povel přijímá. */
const reports = (role: GaRole): boolean =>
  /Status$/.test(role) || role === 'contact.state' || role === 'motion.state';

const directionFits = (role: GaRole, { flags }: ProductObject): boolean =>
  flags.communication && (reports(role) ? flags.transmit || flags.read : flags.write);

export interface RoleCoverage {
  role: GaRole;
  dpt: string;
  /** Kolik funkcí na přístroji roli používá. */
  needed: number;
  match: DptMatch;
  /** Objekty s nejlepší shodou. */
  objects: ProductObject[];
  /** Různých objektů je méně než funkcí; u opakovaných modulů se počet nezná. */
  tooFew: boolean;
}

/** Přístroje, které v návrhu plní funkce KNX (aktory, vstupy, čidla), a role na nich. */
export function knxRoleTargets(
  p: Project,
  itemOf: (code: string) => CatalogItem | null,
): { key: string; target: KnxElement['target']; roles: Map<GaRole, number> }[] {
  const out = new Map<
    string,
    { key: string; target: KnxElement['target']; roles: Map<GaRole, number> }
  >();
  for (const e of knxIndex(p, itemOf).elements) {
    const key = e.target.kind === 'device' ? e.target.deviceId : e.target.panelDeviceId;
    const entry = out.get(key) ?? { key, target: e.target, roles: new Map<GaRole, number>() };
    for (const { role } of e.roles) entry.roles.set(role, (entry.roles.get(role) ?? 0) + 1);
    out.set(key, entry);
  }
  return [...out.values()];
}

const RANK: DptMatch[] = ['exact', 'main', 'size'];

export function coverRoles(
  p: Pick<Project, 'knxScheme'>,
  roles: ReadonlyMap<GaRole, number>,
  objects: readonly ProductObject[],
): RoleCoverage[] {
  const scheme = knxSchemeOf(p);
  return [...roles].map(([role, needed]) => {
    const dpt = roleDpt(scheme, role);
    const usable = objects.filter((o) => directionFits(role, o));
    for (const match of RANK) {
      const hits = usable.filter((o) => matchDpt(dpt, o) === match);
      if (hits.length === 0) continue;
      const numbers = new Set(
        usable.filter((o) => matchDpt(dpt, o) !== 'no').map((o) => `${o.module}#${o.number}`),
      );
      const repeats = hits.some((o) => o.module !== null);
      return { role, dpt, needed, match, objects: hits, tooFew: !repeats && numbers.size < needed };
    }
    return { role, dpt, needed, match: 'no', objects: [], tooFew: false };
  });
}
