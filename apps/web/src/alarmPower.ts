import type { CatalogItem } from '@ed/catalog';
import type { Project } from '@ed/core';
import { alarmPower } from '@ed/lowvoltage';
import { type RulesProfile, ruleParam } from '@ed/rules';

/** Bilance zdrojů EZS s dobou zálohy a využitím baterie z pravidla EZS.BACKUP. */
export function alarmPowerFor(
  p: Project,
  profile: RulesProfile,
  itemOf: (code: string) => CatalogItem | null,
) {
  const param = alarmParameters(p, profile);
  return {
    param,
    supplies: alarmPower(p, {
      itemOf,
      backupHours: param('backup_h'),
      usablePct: param('usablePct'),
    }),
  };
}

export function alarmParameters(p: Project, profile: RulesProfile) {
  return (key: 'backup_h' | 'usablePct') => {
    const v = ruleParam(profile, p.rulesOverrides, 'EZS.BACKUP', key);
    return typeof v === 'number' ? v : null;
  };
}
