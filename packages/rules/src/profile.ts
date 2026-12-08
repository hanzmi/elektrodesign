import { type RulesProfile, profileSchema } from './schema';

export function parseProfile(raw: unknown): RulesProfile {
  return profileSchema.parse(raw);
}

export interface MissingValue {
  ruleId: string;
  /** Např. `params.maxSocketRating_A` nebo `source.clause`. */
  field: string;
}

/**
 * Seznam hodnot, které v profilu zatím chybí (null). Zobrazí se uživateli jako „nevyplněno“,
 * nikdy se nedoplňují odhadem.
 */
export function listMissingValues(profile: RulesProfile): MissingValue[] {
  const out: MissingValue[] = [];
  for (const rule of profile.rules) {
    if (rule.source.clause === null) out.push({ ruleId: rule.id, field: 'source.clause' });
    for (const [key, value] of Object.entries(rule.params)) {
      if (value === null) out.push({ ruleId: rule.id, field: `params.${key}` });
    }
  }
  return out;
}

/** Pravidlo je použitelné, jen když je zapnuté a nemá nevyplněné parametry. */
export function isRuleReady(rule: RulesProfile['rules'][number]): boolean {
  return rule.enabled && Object.values(rule.params).every((v) => v !== null);
}
