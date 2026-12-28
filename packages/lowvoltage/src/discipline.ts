import type { CatalogCategory } from '@ed/catalog';
import type { DisciplineModule } from '@ed/core';

/**
 * Profese slaboproud (v2): kategorie prvků, typy vedení a rozdělovačů. Jádro ji neimportuje;
 * aplikace ji registruje do `DisciplineRegistry` spolu s elektro.
 */
export type DisciplineId = 'electrical' | 'lowVoltage';

/** Kategorie katalogu, které patří slaboproudu (v2 S1); ostatní jsou elektro. */
export const LOW_VOLTAGE_CATEGORIES = [
  'dataOutlet',
  'tvOutlet',
  'wifiAp',
  'camera',
  'ezsDetector',
  'ezsContact',
  'ezsKeypad',
  'ezsSiren',
  'alarmPanel',
  'rack',
  'access',
] as const satisfies readonly CatalogCategory[];

const LV = new Set<string>(LOW_VOLTAGE_CATEGORIES);

/** Profese kategorie prvku. */
export function disciplineOf(category: CatalogCategory): DisciplineId {
  return LV.has(category) ? 'lowVoltage' : 'electrical';
}

export const LOW_VOLTAGE_DISCIPLINE: DisciplineModule = {
  id: 'lowVoltage',
  titleKey: 'discipline.lowVoltage',
  deviceKinds: LOW_VOLTAGE_CATEGORIES,
  lineKinds: ['data', 'coax', 'alarm'],
  distributorKinds: ['rack', 'alarmPanel'],
};
