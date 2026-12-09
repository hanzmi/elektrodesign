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

/** Hodnota parametru pravidla. */
export type ParamValue = number | string | boolean | null;

/**
 * Hodnoty parametrů zadané uživatelem v projektu (pravidlo → parametr → hodnota). Mají přednost
 * před profilem; tak jde počítat, i když balíček profilu hodnotu z normy zatím nemá.
 */
export type RulesOverrides = Record<string, Record<string, ParamValue>>;

/** Pravidlo s uplatněnými přepisy z projektu. */
export function effectiveRule(
  profile: RulesProfile,
  overrides: RulesOverrides,
  ruleId: string,
): RulesProfile['rules'][number] | null {
  const rule = profile.rules.find((r) => r.id === ruleId);
  if (!rule) return null;
  const own = overrides[ruleId];
  if (!own) return rule;
  const params = { ...rule.params };
  for (const [k, v] of Object.entries(own)) if (k in params && v !== null) params[k] = v;
  return { ...rule, params };
}

/**
 * Parametr pravidla po přepisu; null = nevyplněno nebo pravidlo vypnuté (nepoužije se, nic se
 * nedosazuje).
 */
export function ruleParam(
  profile: RulesProfile,
  overrides: RulesOverrides,
  ruleId: string,
  key: string,
): ParamValue {
  const rule = effectiveRule(profile, overrides, ruleId);
  if (!rule || !rule.enabled) return null;
  return rule.params[key] ?? null;
}
