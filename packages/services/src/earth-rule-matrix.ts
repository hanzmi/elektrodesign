import {
  EARTH_RULE_JOINTS,
  EARTH_RULE_ORIGINS,
  EARTH_RULE_PLACES,
  type EarthRuleJoint,
  type EarthRuleOrigin,
  type EarthRulePlace,
  type Id,
  type Project,
} from '@ed/core';
import { earthRuleGaps } from './earth-rules';
import { earthingNetwork } from './earthing-network';

export interface EarthRuleCell {
  place: EarthRulePlace;
  /** Kolik takových spojů je v projektu. */
  joints: number;
  /** Doložené požadavky na počet svorek podle původu; null = žádný použitelný. */
  counts: Record<EarthRuleOrigin, { ruleId: Id; value: number; lps: boolean | null }[]>;
  /** Zapsaná pravidla, kterým něco chybí. */
  open: Id[];
}
export interface EarthRuleRow {
  joint: EarthRuleJoint;
  /** Na tomto místě spoj ze svorek nevzniká. */
  plain: boolean;
  cells: EarthRuleCell[];
}
/** Přehled zdrojů podle druhu spoje a prostředí. Prázdné místo znamená neověřeno, ne „bez požadavku“. */
export function earthRuleMatrix(p: Project): EarthRuleRow[] {
  const net = earthingNetwork(p);
  const rules = (p.earthwork?.rules ?? []).filter((r) => r.on);
  return EARTH_RULE_JOINTS.map((joint) => ({
    joint,
    plain: joint === 'bend' || joint === 'test' || joint === 'welded',
    cells: EARTH_RULE_PLACES.map((place): EarthRuleCell => {
      const own = rules.filter(
        (r) => r.joints.includes(joint) && (!r.places.length || r.places.includes(place)),
      );
      const ready = own.filter((r) => r.param === 'count' && !earthRuleGaps(r).length);
      return {
        place,
        joints: net.joints.filter(
          ({ rules: { case: c } }) => c.joints.includes(joint) && c.places.includes(place),
        ).length,
        counts: Object.fromEntries(
          EARTH_RULE_ORIGINS.map((origin) => [
            origin,
            ready
              .filter((r) => r.origin === origin)
              .map((r) => ({ ruleId: r.id, value: r.value!, lps: r.lps })),
          ]),
        ) as EarthRuleCell['counts'],
        open: own.filter((r) => earthRuleGaps(r).length).map((r) => r.id),
      };
    }),
  }));
}
