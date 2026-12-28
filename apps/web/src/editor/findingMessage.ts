import type { Finding } from '@ed/rules';
import type { TFunction } from 'i18next';

/** Věta nálezu, stejná v Kontrolách i u vybraného objektu. */
export const findingMessage = (
  t: TFunction,
  f: Finding,
  ruleTitle: (ruleId: string) => string,
): string =>
  f.ruleId === 'CABLE'
    ? `${f.params['label']} · ${t(`cable.finding.${f.code}`)}`
    : f.code === 'missingValue'
      ? t('findings.missingValue', { rule: ruleTitle(f.ruleId), param: f.params['param'] })
      : t(`findings.${f.code}`, f.params);
