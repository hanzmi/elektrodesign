/**
 * Nález kontroly (M5c): co je špatně nebo co chybí, s odkazem na entitu pro proklik. Text pro
 * uživatele skládá UI z `code` a `params` (i18n), proto tu nejsou české věty.
 */
export type FindingSeverity = 'error' | 'warning' | 'info';

export type FindingEntity =
  | { kind: 'room'; id: string }
  | { kind: 'panel'; id: string }
  | { kind: 'panelDevice'; id: string }
  | { kind: 'device'; id: string }
  | { kind: 'routeEdge'; id: string; floorId: string }
  | { kind: 'circuit'; panelDeviceId: string; channel: number }
  /** Popisek obvodu z výkresu (M7b). */
  | { kind: 'circuitLabel'; id: string }
  /** Nález k profilu pravidel (chybí hodnota z normy). */
  | { kind: 'rule'; ruleId: string };

export interface Finding {
  ruleId: string;
  severity: FindingSeverity;
  /** Druh nálezu – klíč i18n `findings.<code>`. */
  code: string;
  params: Record<string, string | number>;
  entity: FindingEntity;
}

const ORDER: Record<FindingSeverity, number> = { error: 0, warning: 1, info: 2 };

/** Stabilní pořadí: závažnost, pravidlo, kód, parametry. */
export function sortFindings(findings: Finding[]): Finding[] {
  const key = (f: Finding) =>
    `${f.ruleId}|${f.code}|${JSON.stringify(f.params)}|${JSON.stringify(f.entity)}`;
  return [...findings].sort(
    (a, b) =>
      ORDER[a.severity] - ORDER[b.severity] || (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0),
  );
}
