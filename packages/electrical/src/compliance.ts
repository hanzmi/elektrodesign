import type { Project } from '@ed/core';
import {
  type Finding,
  type NormPublicInfo,
  type NormsOverview,
  type RulesProfile,
  effectiveRule,
  normBase,
  normsOverview,
  publicInfoFor,
  rulesForNorm,
} from '@ed/rules';
import { zoneParams } from './routing/zones';
import { PROFILE_RULES } from './findings';

/**
 * Pravidla, která se neověřují v Kontrolách, ale uplatní se při automatickém návrhu (obvody,
 * KNX linie) nebo při vedení tras (instalační zóny, délky KNX).
 */
const APPLIED_IN_DESIGN = new Set([
  'CIRCUIT.OWN_BATHROOM',
  'CIRCUIT.OWN_OUTDOOR',
  'KNX.TP1_SEGMENT',
  'KNX.TP1_LENGTHS',
  'ZONE.WALL',
]);

export type RuleComplianceStatus =
  /** Ze seznamu nálezů nelze doložit, že kontrola skutečně proběhla a pokryla celý rozsah. */
  | 'unverified'
  /** Kontrola našla chybu nebo varování. */
  | 'violated'
  /** V profilu chybí hodnota z normy – kontrola neproběhla. */
  | 'missingValue'
  /** Uplatní se při návrhu / vedení tras, projekt se zpětně nekontroluje. */
  | 'applied'
  /** Pravidlo je v profilu vypnuté. */
  | 'disabled'
  /** Chybí podklady: rozvaděč nebo údaj potřebný k vyhodnocení. */
  | 'noData'
  /** Pravidlo je v profilu, ale aplikace ho zatím nevyhodnocuje. */
  | 'notImplemented';

export type NormComplianceStatus =
  | 'unverified'
  | 'violated'
  | 'incomplete'
  | 'applied'
  /** Aplikace normu nekontroluje – ověření je na projektantovi. */
  | 'notChecked'
  /** Kontroly vypnuté, bez dat nebo neimplementované. */
  | 'other';

export interface RuleCompliance {
  id: string;
  title: string;
  status: RuleComplianceStatus;
  findings: number;
  source: RulesProfile['rules'][number]['source'];
  hasProjectOverrides: boolean;
}

export interface NormCompliance {
  code: string;
  area: string;
  groupIds: string[];
  rules: RuleCompliance[];
  status: NormComplianceStatus;
  publicInfo: NormPublicInfo | null;
}

export interface ComplianceMatrix {
  rows: NormCompliance[];
  summary: Record<NormComplianceStatus, number>;
}

function ruleStatus(
  p: Project,
  profile: RulesProfile,
  ruleId: string,
  own: Finding[],
): RuleComplianceStatus {
  const rule = effectiveRule(profile, p.rulesOverrides, ruleId);
  if (!rule || !rule.enabled) return 'disabled';
  if (own.some((f) => f.severity !== 'info')) return 'violated';
  if (ruleId === 'ZONE.WALL' && !zoneParams(profile, p.rulesOverrides)) return 'missingValue';
  if (APPLIED_IN_DESIGN.has(ruleId)) {
    if (Object.values(rule.params).some((value) => value === null)) return 'missingValue';
    return 'applied';
  }
  if (!Object.hasOwn(PROFILE_RULES, ruleId)) return 'notImplemented';
  if (own.some((f) => f.code === 'missingValue')) return 'missingValue';
  // Sběr nálezů čte parametr, ale zatím nepočítá úbytek napětí.
  if (ruleId === 'CABLE.VOLTAGE_DROP') return 'notImplemented';
  if (!Object.keys(p.panels).length || own.some((f) => f.code === 'rcdResidualUnknown'))
    return 'noData';
  return 'unverified';
}

function normStatus(rules: RuleCompliance[]): NormComplianceStatus {
  if (!rules.length) return 'notChecked';
  const has = (s: RuleComplianceStatus) => rules.some((r) => r.status === s);
  if (has('violated')) return 'violated';
  if (has('missingValue')) return 'incomplete';
  if (has('unverified')) return 'unverified';
  if (has('applied')) return 'applied';
  return 'other';
}

/**
 * Matice souladu: každá norma z přehledu (jednou, i když je ve více oblastech) → kontroly
 * z profilu, které z ní vycházejí → jejich stav v projektu podle nálezů. Zdroje pravidel mimo
 * přehled (např. specifikace KNX) jsou další řádky. Veřejné údaje o normě jen ze zdrojů v datech.
 */
export function complianceMatrix(
  p: Project,
  profile: RulesProfile,
  findings: Finding[],
  overview: NormsOverview = normsOverview,
): ComplianceMatrix {
  const toRule = (r: RulesProfile['rules'][number]): RuleCompliance => {
    const own = findings.filter((f) => f.ruleId === r.id);
    return {
      id: r.id,
      title: r.title.cs,
      status: ruleStatus(p, profile, r.id, own),
      findings: own.filter((f) => f.code !== 'missingValue').length,
      source: r.source,
      hasProjectOverrides: Object.entries(p.rulesOverrides[r.id] ?? {}).some(
        ([key, value]) => Object.hasOwn(r.params, key) && value !== null,
      ),
    };
  };
  const rows: NormCompliance[] = [];
  const byBase = new Map<string, NormCompliance>();
  const covered = new Set<string>();
  for (const g of overview.groups)
    for (const n of g.norms) {
      const base = normBase(n.code);
      const seen = byBase.get(base);
      if (seen) {
        if (!seen.groupIds.includes(g.id)) seen.groupIds.push(g.id);
        continue;
      }
      const matched = rulesForNorm(n.code, profile);
      matched.forEach((r) => covered.add(r.id));
      const rules = matched.map(toRule);
      const row: NormCompliance = {
        code: n.code,
        area: n.area,
        groupIds: [g.id],
        rules,
        status: normStatus(rules),
        publicInfo: publicInfoFor(overview, n.code),
      };
      byBase.set(base, row);
      rows.push(row);
    }
  const extra = new Map<string, RulesProfile['rules']>();
  for (const r of profile.rules) {
    if (covered.has(r.id)) continue;
    const std = r.source.standard ?? '—';
    extra.set(std, [...(extra.get(std) ?? []), r]);
  }
  for (const [std, list] of extra) {
    const rules = list.map(toRule);
    rows.push({
      code: std,
      area: '',
      groupIds: [],
      rules,
      status: normStatus(rules),
      publicInfo: null,
    });
  }
  const summary: Record<NormComplianceStatus, number> = {
    unverified: 0,
    violated: 0,
    incomplete: 0,
    applied: 0,
    notChecked: 0,
    other: 0,
  };
  for (const r of rows) summary[r.status]++;
  return { rows, summary };
}
