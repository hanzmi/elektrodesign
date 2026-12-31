import type {
  EarthDetail,
  EarthEnvironment,
  EarthJointKind,
  EarthRule,
  EarthRuleJoint,
  EarthRuleOrigin,
  EarthRuleParam,
  EarthRulePlace,
  Id,
} from '@ed/core';
import { earthMaterialKey } from '@ed/core';
import { type EarthClampCheck, conductorProfile } from './earth-clamps';

/** Čím se provedení spoje liší pro pravidla. */
export interface EarthRuleCase {
  /** U odbočky s neznámým profilem vývodu oba druhy. */
  joints: EarthRuleJoint[];
  places: EarthRulePlace[];
  lps: boolean;
}
export type EarthRuleGap =
  | 'value'
  | 'document'
  | 'edition'
  | 'changes'
  | 'article'
  | 'effective'
  | 'scope'
  | 'author'
  | 'verifiedOn'
  | 'places'
  | 'lps';
/** ok = splněno, under = méně, over = více (jen počet), unknown = není co porovnat. */
export type EarthRuleState = 'ok' | 'under' | 'over' | 'unknown';
export interface EarthRuleResult {
  ruleId: Id;
  name: string;
  origin: EarthRuleOrigin;
  param: EarthRuleParam;
  level: EarthRule['level'];
  want: number;
  have: number | null;
  state: EarthRuleState;
}
export interface EarthRuleCheck {
  case: EarthRuleCase;
  results: EarthRuleResult[];
  /** Pravidla pro tento spoj, která se nepoužijí, a proč. */
  idle: { ruleId: Id; name: string; origin: EarthRuleOrigin; gaps: EarthRuleGap[] }[];
  /** Doložená výjimka: provedení má vlastní podklad. */
  except: Id[];
  /** Různé požadované počty; aplikace mezi nimi nevybírá. */
  conflict: { ruleId: Id; origin: EarthRuleOrigin; value: number }[];
  /**
   * Normový požadavek na počet: unverified = chybí doložené pravidlo pro toto provedení, jinak jak je
   * splněný. Projekt ani výrobce ho nenahradí.
   */
  norm: 'unverified' | EarthRuleState;
}

const FULL = [
  'document',
  'edition',
  'changes',
  'article',
  'effective',
  'scope',
  'author',
  'verifiedOn',
] as const;
/** Co pravidlu chybí, aby se smělo použít. Norma musí být doložená celá, výrobce dokumentem. */
export function earthRuleGaps(r: EarthRule): EarthRuleGap[] {
  const need =
    r.origin === 'norm' ? FULL : r.origin === 'maker' ? (['document'] as const) : ([] as const);
  return [
    ...(r.value === null ? (['value'] as const) : []),
    ...need.filter((k) => !r.source[k]),
    ...(r.origin === 'norm' && !r.places.length ? (['places'] as const) : []),
    ...(r.origin === 'norm' && r.lps === null ? (['lps'] as const) : []),
  ];
}

/** Druh spoje pro pravidla; bez svorky podle provedení je to svařený nebo jiný neskládaný spoj. */
export function ruleJoints(
  kind: EarthJointKind,
  detail: EarthDetail | null,
  branch: string | null,
): EarthRuleJoint[] {
  if (detail && !detail.clamp) return ['welded'];
  if (kind !== 'tee') return [kind];
  const profile = conductorProfile(branch);
  if (!profile) return ['teeStrip', 'teeWire'];
  return [profile.shape === 'strip' ? 'teeStrip' : 'teeWire'];
}

export function checkEarthRules(
  rules: readonly EarthRule[],
  about: EarthRuleCase & {
    detail: EarthDetail | null;
    materials: readonly (string | null)[];
    clamps: EarthClampCheck;
  },
): EarthRuleCheck {
  const { detail, clamps, materials } = about;
  const code = detail?.clamp;
  const mine = rules.filter(
    (r) =>
      r.on &&
      r.joints.some((k) => about.joints.includes(k)) &&
      (!r.places.length || r.places.some((k) => about.places.includes(k))) &&
      (r.lps === null || r.lps === about.lps) &&
      (!r.materials.length ||
        materials.every(
          (m) => m && r.materials.some((x) => earthMaterialKey(x) === earthMaterialKey(m)),
        )) &&
      (!r.clamp ||
        [code?.name, code?.code].some(
          (x) => x && earthMaterialKey(x) === earthMaterialKey(r.clamp),
        )),
  );
  // výjimka platí, jen když má provedení vlastní podklad
  const except = mine.filter((r) => detail && detail.source && r.except.includes(detail.id));
  const used = mine.filter((r) => !except.includes(r));
  const smallest = (list: (number | null)[]) =>
    !list.length || list.some((v) => v === null) ? null : Math.min(...(list as number[]));
  const on = clamps.bodies.filter((x) => x.fitted);
  const have = (k: EarthRuleParam): number | null => {
    if (k === 'count') return clamps.fitted;
    if (k === 'lapMm') return clamps.layout === 'along' ? clamps.lapMm : null;
    if (k === 'gapMm') return on.length < 2 ? null : smallest(clamps.gaps.map((x) => x.freeMm));
    if (k === 'edgeMm') return smallest(on.flatMap((x) => [x.startMm, x.endMm]));
    return detail?.protection.kind === 'product' ? (detail.protection.overMm ?? null) : null;
  };
  const results = used
    .filter((r) => !earthRuleGaps(r).length)
    // mezeru mezi svorkami má jen spoj s více svorkami
    .filter((r) => r.param !== 'gapMm' || on.length > 1)
    .map((r): EarthRuleResult => {
      const [want, v] = [r.value!, have(r.param)];
      // dvě svorky, z nichž jedna nemá polohu, mezeru neurčí
      const known = r.param !== 'gapMm' || clamps.gaps.length === on.length - 1 ? v : null;
      const state =
        known === null
          ? 'unknown'
          : known < want - 1e-6
            ? 'under'
            : r.param === 'count' && known > want
              ? 'over'
              : 'ok';
      return {
        ...{ ruleId: r.id, name: r.name, origin: r.origin, param: r.param, level: r.level },
        ...{ want, have: known, state },
      };
    });
  const counts = results.filter((x) => x.param === 'count' && x.level !== 'info');
  const norm = results.filter((x) => x.origin === 'norm' && x.param === 'count');
  return {
    case: { joints: about.joints, places: about.places, lps: about.lps },
    results,
    idle: used.flatMap((r) => {
      const gaps = earthRuleGaps(r);
      return gaps.length ? [{ ruleId: r.id, name: r.name, origin: r.origin, gaps }] : [];
    }),
    except: except.map((r) => r.id),
    conflict:
      new Set(counts.map((x) => x.want)).size > 1
        ? counts.map((x) => ({ ruleId: x.ruleId, origin: x.origin, value: x.want }))
        : [],
    norm: norm.length ? (norm.find((x) => x.state !== 'ok')?.state ?? 'ok') : 'unverified',
  };
}

export const ruleEnvironment = (
  at: EarthEnvironment | null,
  others: readonly (EarthEnvironment | null)[],
): EarthRulePlace[] => [
  ...(at ? [at] : []),
  ...(at && others.some((x) => x && x !== at) ? (['change'] as const) : []),
];
